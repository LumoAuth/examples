package main

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/sha512"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"hash"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// FAPIClient performs the FAPI 2.0 Advanced OAuth flows for the Brightpay BFF:
//   - Signed request objects (JAR, RFC 9101) with ES256
//   - Pushed Authorization Requests (PAR, RFC 9126) with private_key_jwt + DPoP
//   - Signed authorization response verification (JARM + RFC 9207 iss validation)
//   - Authorization code exchange with private_key_jwt + DPoP (with use_dpop_nonce retry)
//   - Token introspection (RFC 7662) and revocation (RFC 7009)
type FAPIClient struct {
	issuer        string
	clientID      string
	keyID         string
	redirectURI   string
	resourceURI   string
	ecKey         *ecdsa.PrivateKey
	assertionSign *lumoauth.ClientAssertionSigner
	issuerKeys    *lumoauth.AccessTokenKeyCache
	httpClient    *http.Client
	traces        *TraceStore
}

func NewFAPIClient(issuer, clientID, keyID, pemData, redirectURI, resourceURI string, traces *TraceStore) (*FAPIClient, error) {
	if clientID == "" || pemData == "" {
		return nil, fmt.Errorf("FAPI_CLIENT_ID and FAPI_CLIENT_KEY_FILE/FAPI_CLIENT_PRIVATE_KEY are required")
	}
	ecKey, err := parseECPrivateKeyPEM(pemData)
	if err != nil {
		return nil, fmt.Errorf("parse FAPI signing key: %w", err)
	}
	assertionSign, err := lumoauth.LoadClientAssertionSigner(pemData, lumoauth.ClientAssertionOptions{
		KeyID:     keyID,
		Algorithm: "ES256",
		Lifetime:  60 * time.Second,
	})
	if err != nil {
		return nil, fmt.Errorf("load client assertion signer: %w", err)
	}

	httpClient := &http.Client{Timeout: 15 * time.Second}
	return &FAPIClient{
		issuer:        strings.TrimRight(issuer, "/"),
		clientID:      clientID,
		keyID:         keyID,
		redirectURI:   redirectURI,
		resourceURI:   resourceURI,
		ecKey:         ecKey,
		assertionSign: assertionSign,
		issuerKeys:    lumoauth.NewAccessTokenKeyCache(issuer, time.Hour, httpClient),
		httpClient:    httpClient,
		traces:        traces,
	}, nil
}

// loadKeyPEM reads the PEM private key from either an inline env var or a file path.
func loadKeyPEM(inlinePEM, keyFile string) (string, error) {
	if trimmed := strings.TrimSpace(inlinePEM); trimmed != "" {
		return strings.ReplaceAll(trimmed, `\n`, "\n"), nil
	}
	if strings.TrimSpace(keyFile) == "" {
		return "", fmt.Errorf("neither FAPI_CLIENT_PRIVATE_KEY nor FAPI_CLIENT_KEY_FILE is set")
	}
	raw, err := os.ReadFile(keyFile)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

// PARStartResult holds the pushed request reference and PKCE state for one sign-in.
type PARStartResult struct {
	AuthorizeURL  string `json:"authorizeUrl"`
	RequestURI    string `json:"requestUri"`
	ExpiresIn     int    `json:"expiresIn"`
	State         string `json:"-"`
	CodeVerifier  string `json:"-"`
	RequestObject string `json:"-"`
}

// StartPAR builds an ES256-signed JAR request object, pushes it to /oauth/par
// using private_key_jwt and a DPoP proof (RFC 9449 §10.1), and returns the
// minimal browser redirect URL containing only client_id and request_uri.
func (f *FAPIClient) StartPAR(ctx context.Context, dpop *lumoauth.DPoPSigner, acrValues string, maxAge int) (*PARStartResult, error) {
	codeVerifier := randomBase64URL(32)
	challengeSum := sha256.Sum256([]byte(codeVerifier))
	codeChallenge := base64.RawURLEncoding.EncodeToString(challengeSum[:])
	state := randomBase64URL(24)
	nonce := randomBase64URL(16)
	now := time.Now().Unix()

	claims := map[string]any{
		"iss":                   f.clientID,
		"aud":                   f.issuer,
		"iat":                   now,
		"nbf":                   now,
		"exp":                   now + 300,
		"jti":                   randomBase64URL(18),
		"client_id":             f.clientID,
		"response_type":         "code",
		"response_mode":         "jwt",
		"redirect_uri":          f.redirectURI,
		"scope":                 "openid profile email offline_access payments:read payments:write",
		"state":                 state,
		"nonce":                 nonce,
		"code_challenge":        codeChallenge,
		"code_challenge_method": "S256",
		"resource":              f.resourceURI,
	}
	if acrValues != "" {
		claims["acr_values"] = acrValues
	}
	if maxAge > 0 {
		claims["max_age"] = maxAge
	}

	header := map[string]any{
		"alg": "ES256",
		"typ": "oauth-authz-req+jwt",
	}
	if f.keyID != "" {
		header["kid"] = f.keyID
	}
	requestObject, err := signES256Compact(f.ecKey, header, claims)
	if err != nil {
		return nil, fmt.Errorf("sign JAR request object: %w", err)
	}

	parURL := f.issuer + "/oauth/par"
	var parResp struct {
		RequestURI string `json:"request_uri"`
		ExpiresIn  int    `json:"expires_in"`
	}
	status, err := f.postWithAssertionAndDPoP(ctx, parURL, dpop, func() url.Values {
		return url.Values{"request": {requestObject}}
	}, &parResp)
	if err != nil {
		f.traces.Record(ctx, FlowStep{
			Title:    "Pushed authorization request (PAR) failed",
			State:    "failed",
			Request:  &FlowRequest{Method: http.MethodPost, URL: parURL},
			Status:   status,
			Error:    err.Error(),
			Token:    requestObject,
			DocsHref: "https://docs.lumoauth.dev/oauth/par",
		})
		return nil, err
	}

	q := url.Values{
		"client_id":   {f.clientID},
		"request_uri": {parResp.RequestURI},
	}
	authorizeURL := f.issuer + "/oauth/authorize?" + q.Encode()

	note := fmt.Sprintf("Signed JAR request object (ES256) pushed with private_key_jwt and DPoP key %s. Browser carries only request_uri.", dpop.Thumbprint())
	if acrValues != "" {
		note = fmt.Sprintf("Step-up PAR pushed with acr_values=%s and max_age=%d. Browser carries only request_uri.", acrValues, maxAge)
	}
	f.traces.Record(ctx, FlowStep{
		Title:    "Pushed signed authorization request (PAR + JAR + private_key_jwt)",
		State:    "done",
		Request:  &FlowRequest{Method: http.MethodPost, URL: parURL},
		Status:   status,
		Note:     note,
		Token:    requestObject,
		Details:  map[string]any{"request_uri": parResp.RequestURI, "expires_in": parResp.ExpiresIn, "dpop_jkt": dpop.Thumbprint()},
		DocsHref: "https://docs.lumoauth.dev/oauth/par",
	})

	return &PARStartResult{
		AuthorizeURL:  authorizeURL,
		RequestURI:    parResp.RequestURI,
		ExpiresIn:     parResp.ExpiresIn,
		State:         state,
		CodeVerifier:  codeVerifier,
		RequestObject: requestObject,
	}, nil
}

// JARMResult contains the verified parameters extracted from a JARM response JWT.
type JARMResult struct {
	Code             string
	State            string
	Issuer           string
	Error            string
	ErrorDescription string
}

// VerifyJARM verifies the signed JARM `response` JWT returned to /auth/callback:
// JWS signature against the organization's JWKS, iss == issuer (RFC 9207),
// aud == clientID, exp, and state == expectedState.
func (f *FAPIClient) VerifyJARM(ctx context.Context, responseJWT, expectedState string) (*JARMResult, error) {
	header, payload, err := decodeJWTParts(responseJWT)
	if err != nil {
		return nil, fmt.Errorf("invalid JARM response JWT: %w", err)
	}
	alg, _ := header["alg"].(string)
	kid, _ := header["kid"].(string)
	if alg == "" || strings.EqualFold(alg, "none") || strings.HasPrefix(alg, "HS") {
		return nil, fmt.Errorf("unsupported JARM signing algorithm %q", alg)
	}

	jwks, err := f.issuerKeys.Get(ctx)
	if err != nil {
		return nil, fmt.Errorf("fetch issuer JWKS for JARM verification: %w", err)
	}
	key, found := jwks.Find(kid)
	if !found {
		f.issuerKeys.Invalidate()
		if refreshed, rErr := f.issuerKeys.Get(ctx); rErr == nil {
			key, found = refreshed.Find(kid)
		}
	}
	if !found && len(jwks.Keys) == 1 && kid == "" {
		key = &jwks.Keys[0]
		found = true
	}
	if !found {
		return nil, fmt.Errorf("issuer JWKS does not contain signing key %q", kid)
	}

	if err := verifyCompactJWSSignature(responseJWT, alg, key); err != nil {
		return nil, fmt.Errorf("JARM signature verification failed: %w", err)
	}

	iss, _ := payload["iss"].(string)
	if strings.TrimRight(iss, "/") != f.issuer {
		return nil, fmt.Errorf("JARM iss mismatch: got %q, expected %q (RFC 9207)", iss, f.issuer)
	}
	if !audienceMatches(payload["aud"], f.clientID) {
		return nil, fmt.Errorf("JARM aud does not match client_id %q", f.clientID)
	}
	exp := claimInt64(payload["exp"])
	if exp == 0 || time.Now().Add(-60*time.Second).Unix() >= exp {
		return nil, fmt.Errorf("JARM authorization response has expired")
	}

	res := &JARMResult{
		Code:             stringClaim(payload["code"]),
		State:            stringClaim(payload["state"]),
		Issuer:           iss,
		Error:            stringClaim(payload["error"]),
		ErrorDescription: stringClaim(payload["error_description"]),
	}
	if expectedState != "" && res.State != expectedState {
		return nil, fmt.Errorf("JARM state mismatch")
	}

	f.traces.Record(ctx, FlowStep{
		Title:    "Verified signed authorization response (JARM + RFC 9207)",
		State:    "done",
		Request:  &FlowRequest{Method: http.MethodGet, URL: "/auth/callback"},
		Status:   http.StatusOK,
		Note:     fmt.Sprintf("Verified %s signature against issuer JWKS, confirmed iss matches organization issuer, and matched state.", alg),
		Token:    responseJWT,
		DocsHref: "https://docs.lumoauth.dev/oauth/fapi",
	})
	return res, nil
}

// TokenBundle represents the tokens returned from the FAPI 2.0 token endpoint.
type TokenBundle struct {
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type"`
	ExpiresIn    int    `json:"expires_in"`
	RefreshToken string `json:"refresh_token"`
	IDToken      string `json:"id_token"`
	Scope        string `json:"scope"`
}

// ExchangeCode redeems the authorization code using a fresh single-use
// private_key_jwt assertion and a DPoP proof (retrying automatically on use_dpop_nonce).
func (f *FAPIClient) ExchangeCode(ctx context.Context, dpop *lumoauth.DPoPSigner, code, codeVerifier string) (*TokenBundle, error) {
	tokenURL := f.issuer + "/oauth/token"
	var bundle TokenBundle
	status, err := f.postWithAssertionAndDPoP(ctx, tokenURL, dpop, func() url.Values {
		return url.Values{
			"grant_type":    {"authorization_code"},
			"code":          {code},
			"redirect_uri":  {f.redirectURI},
			"code_verifier": {codeVerifier},
			"resource":      {f.resourceURI},
		}
	}, &bundle)
	if err != nil {
		f.traces.Record(ctx, FlowStep{
			Title:    "Token exchange with private_key_jwt + DPoP failed",
			State:    "failed",
			Request:  &FlowRequest{Method: http.MethodPost, URL: tokenURL},
			Status:   status,
			Error:    err.Error(),
			DocsHref: "https://docs.lumoauth.dev/oauth/fapi",
		})
		return nil, err
	}

	// Confirm the issued access token carries cnf.jkt bound to this session's DPoP key.
	jkt := extractCnfJKT(bundle.AccessToken)
	bound := jkt != "" && jkt == dpop.Thumbprint()
	f.traces.Record(ctx, FlowStep{
		Title:    "Exchanged code for DPoP-bound access token",
		State:    "done",
		Request:  &FlowRequest{Method: http.MethodPost, URL: tokenURL},
		Status:   status,
		Note:     fmt.Sprintf("Authenticated with a fresh private_key_jwt assertion (no client secret). Token type %s, cnf.jkt matches DPoP key: %v.", bundle.TokenType, bound),
		Token:    bundle.AccessToken,
		Details:  map[string]any{"token_type": bundle.TokenType, "cnf_jkt": jkt, "bound": bound, "scope": bundle.Scope},
		DocsHref: "https://docs.lumoauth.dev/oauth/security",
	})
	return &bundle, nil
}

// Refresh trades the refresh token for new tokens. The refresh token belongs to
// the same DPoP key as the first tokens, so a stolen copy is of no use.
func (f *FAPIClient) Refresh(ctx context.Context, dpop *lumoauth.DPoPSigner, refreshToken string) (*TokenBundle, error) {
	tokenURL := f.issuer + "/oauth/token"
	var bundle TokenBundle
	status, err := f.postWithAssertionAndDPoP(ctx, tokenURL, dpop, func() url.Values {
		return url.Values{
			"grant_type":    {"refresh_token"},
			"refresh_token": {refreshToken},
			"resource":      {f.resourceURI},
		}
	}, &bundle)
	step := FlowStep{
		Title:    "Refreshed the access token with private_key_jwt + DPoP",
		State:    "done",
		Request:  &FlowRequest{Method: http.MethodPost, URL: tokenURL},
		Status:   status,
		Note:     "The refresh token works only with the DPoP key of this session.",
		Token:    bundle.AccessToken,
		DocsHref: "https://docs.lumoauth.dev/oauth/token-management",
	}
	if err != nil {
		step.State, step.Note, step.Error = "failed", "", err.Error()
	}
	f.traces.Record(ctx, step)
	if err != nil {
		return nil, err
	}
	return &bundle, nil
}

// EndSessionURL builds the OpenID Connect logout address. LumoAuth ends its own
// session there and returns the browser to postLogoutURI.
func (f *FAPIClient) EndSessionURL(idToken, postLogoutURI, state string) string {
	q := url.Values{
		"client_id":                {f.clientID},
		"post_logout_redirect_uri": {postLogoutURI},
	}
	if idToken != "" {
		q.Set("id_token_hint", idToken)
	}
	if state != "" {
		q.Set("state", state)
	}
	return f.issuer + "/oauth/logout?" + q.Encode()
}

// Introspect calls RFC 7662 /oauth/introspect with a fresh private_key_jwt assertion.
func (f *FAPIClient) Introspect(ctx context.Context, token string) (map[string]any, int, error) {
	introspectURL := f.issuer + "/oauth/introspect"
	var result map[string]any
	status, err := f.postWithAssertionAndDPoP(ctx, introspectURL, nil, func() url.Values {
		return url.Values{
			"token":           {token},
			"token_type_hint": {"access_token"},
		}
	}, &result)
	state := "done"
	errMsg := ""
	note := fmt.Sprintf("RFC 7662 introspection returned active=%v.", result["active"])
	if err != nil {
		state = "failed"
		errMsg = err.Error()
		note = ""
	}
	f.traces.Record(ctx, FlowStep{
		Title:    "Introspected token at LumoAuth (RFC 7662)",
		State:    state,
		Request:  &FlowRequest{Method: http.MethodPost, URL: introspectURL},
		Status:   status,
		Note:     note,
		Error:    errMsg,
		Details:  result,
		DocsHref: "https://docs.lumoauth.dev/oauth/introspect",
	})
	return result, status, err
}

// Revoke calls RFC 7009 /oauth/revoke with a fresh private_key_jwt assertion.
func (f *FAPIClient) Revoke(ctx context.Context, token, hint string) error {
	if token == "" {
		return nil
	}
	revokeURL := f.issuer + "/oauth/revoke"
	status, err := f.postWithAssertionAndDPoP(ctx, revokeURL, nil, func() url.Values {
		v := url.Values{"token": {token}}
		if hint != "" {
			v.Set("token_type_hint", hint)
		}
		return v
	}, nil)
	state := "done"
	errMsg := ""
	if err != nil {
		state = "failed"
		errMsg = err.Error()
	}
	f.traces.Record(ctx, FlowStep{
		Title:    fmt.Sprintf("Revoked %s via RFC 7009", hint),
		State:    state,
		Request:  &FlowRequest{Method: http.MethodPost, URL: revokeURL},
		Status:   status,
		Note:     "Authenticated revocation with a single-use private_key_jwt assertion.",
		Error:    errMsg,
		DocsHref: "https://docs.lumoauth.dev/oauth/introspect",
	})
	return err
}

// postWithAssertionAndDPoP posts a form with a fresh single-use private_key_jwt
// assertion and optional DPoP proof. If LumoAuth answers 400/401 use_dpop_nonce
// with a DPoP-Nonce header, it remembers the nonce and retries once with a brand
// new client assertion and DPoP proof.
func (f *FAPIClient) postWithAssertionAndDPoP(
	ctx context.Context,
	endpoint string,
	dpop *lumoauth.DPoPSigner,
	buildForm func() url.Values,
	out any,
) (int, error) {
	for attempt := 0; attempt < 2; attempt++ {
		assertion, err := f.assertionSign.Assertion(f.clientID, f.issuer)
		if err != nil {
			return 0, fmt.Errorf("sign client assertion: %w", err)
		}
		form := buildForm()
		form.Set("client_id", f.clientID)
		form.Set("client_assertion_type", lumoauth.ClientAssertionType)
		form.Set("client_assertion", assertion)

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
		if err != nil {
			return 0, err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")

		if dpop != nil {
			proof, err := dpop.Proof(http.MethodPost, endpoint)
			if err != nil {
				return 0, fmt.Errorf("sign DPoP proof: %w", err)
			}
			req.Header.Set(lumoauth.DPoPHeader, proof)
		}

		resp, err := f.httpClient.Do(req)
		if err != nil {
			return 0, err
		}
		rawBody, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			if out != nil && len(rawBody) > 0 {
				if err := json.Unmarshal(rawBody, out); err != nil {
					return resp.StatusCode, fmt.Errorf("decode response from %s: %w", endpoint, err)
				}
			}
			return resp.StatusCode, nil
		}

		var oauthErr struct {
			Error       string `json:"error"`
			Description string `json:"error_description"`
		}
		_ = json.Unmarshal(rawBody, &oauthErr)

		if attempt == 0 && dpop != nil && oauthErr.Error == "use_dpop_nonce" && dpop.RememberNonce(resp) {
			f.traces.Record(ctx, FlowStep{
				Title:    "Retried with LumoAuth DPoP-Nonce",
				State:    "done",
				Request:  &FlowRequest{Method: http.MethodPost, URL: endpoint},
				Status:   resp.StatusCode,
				Note:     "LumoAuth enforced DPoP nonce binding. Stored DPoP-Nonce and retried with a fresh private_key_jwt assertion and DPoP proof.",
				DocsHref: "https://docs.lumoauth.dev/oauth/security",
			})
			continue
		}

		msg := oauthErr.Error
		if oauthErr.Description != "" {
			msg = fmt.Sprintf("%s: %s", oauthErr.Error, oauthErr.Description)
		}
		if msg == "" {
			msg = strings.TrimSpace(string(rawBody))
		}
		return resp.StatusCode, fmt.Errorf("%s answered HTTP %d (%s)", endpoint, resp.StatusCode, msg)
	}
	return 0, errors.New("unexpected retry exhaustion")
}

// ── Cryptographic helpers (ES256 JAR signing + JARM verification) ─────────

func parseECPrivateKeyPEM(pemData string) (*ecdsa.PrivateKey, error) {
	block, _ := pem.Decode([]byte(pemData))
	if block == nil {
		return nil, errors.New("no PEM block found")
	}
	var parsed any
	var err error
	if block.Type == "EC PRIVATE KEY" {
		parsed, err = x509.ParseECPrivateKey(block.Bytes)
	} else {
		parsed, err = x509.ParsePKCS8PrivateKey(block.Bytes)
	}
	if err != nil {
		return nil, err
	}
	ecKey, ok := parsed.(*ecdsa.PrivateKey)
	if !ok || ecKey.Curve != elliptic.P256() {
		return nil, errors.New("FAPI signing key must be an EC P-256 private key")
	}
	return ecKey, nil
}

// signES256Compact signs a compact JWS using ECDSA P-256 with RFC 7518 fixed-width r||s output.
func signES256Compact(key *ecdsa.PrivateKey, header, claims map[string]any) (string, error) {
	hJSON, err := json.Marshal(header)
	if err != nil {
		return "", err
	}
	cJSON, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	input := base64.RawURLEncoding.EncodeToString(hJSON) + "." + base64.RawURLEncoding.EncodeToString(cJSON)
	digest := sha256.Sum256([]byte(input))
	r, s, err := ecdsa.Sign(rand.Reader, key, digest[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return input + "." + base64.RawURLEncoding.EncodeToString(sig), nil
}

func verifyCompactJWSSignature(compact, alg string, jwk *lumoauth.JWK) error {
	parts := strings.Split(compact, ".")
	if len(parts) != 3 {
		return errors.New("malformed JWS")
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return fmt.Errorf("decode signature: %w", err)
	}
	signingInput := []byte(parts[0] + "." + parts[1])

	var h hash.Hash
	var hashID crypto.Hash
	switch alg {
	case "RS256", "PS256", "ES256":
		h = sha256.New()
		hashID = crypto.SHA256
	case "RS384", "PS384", "ES384":
		h = sha512.New384()
		hashID = crypto.SHA384
	case "RS512", "PS512", "ES512":
		h = sha512.New()
		hashID = crypto.SHA512
	default:
		return fmt.Errorf("unsupported JWS algorithm %q", alg)
	}
	_, _ = h.Write(signingInput)
	digest := h.Sum(nil)

	switch jwk.Kty {
	case "RSA":
		pub, err := rsaPublicKeyFromJWK(jwk)
		if err != nil {
			return err
		}
		if strings.HasPrefix(alg, "PS") {
			return rsa.VerifyPSS(pub, hashID, digest, sig, &rsa.PSSOptions{SaltLength: rsa.PSSSaltLengthEqualsHash})
		}
		if strings.HasPrefix(alg, "RS") {
			return rsa.VerifyPKCS1v15(pub, hashID, digest, sig)
		}
		return fmt.Errorf("RSA key cannot verify %s", alg)
	case "EC":
		pub, coordLen, err := ecPublicKeyFromJWK(jwk)
		if err != nil {
			return err
		}
		if len(sig) != coordLen*2 {
			return errors.New("invalid ECDSA signature length")
		}
		r := new(big.Int).SetBytes(sig[:coordLen])
		s := new(big.Int).SetBytes(sig[coordLen:])
		if !ecdsa.Verify(pub, digest, r, s) {
			return errors.New("ECDSA signature mismatch")
		}
		return nil
	default:
		return fmt.Errorf("unsupported JWK key type %q", jwk.Kty)
	}
}

func rsaPublicKeyFromJWK(jwk *lumoauth.JWK) (*rsa.PublicKey, error) {
	nBytes, err := base64.RawURLEncoding.DecodeString(jwk.N)
	if err != nil {
		return nil, fmt.Errorf("decode RSA modulus: %w", err)
	}
	eBytes, err := base64.RawURLEncoding.DecodeString(jwk.E)
	if err != nil {
		return nil, fmt.Errorf("decode RSA exponent: %w", err)
	}
	e := 0
	for _, b := range eBytes {
		e = (e << 8) | int(b)
	}
	if e <= 0 {
		return nil, errors.New("invalid RSA exponent")
	}
	return &rsa.PublicKey{N: new(big.Int).SetBytes(nBytes), E: e}, nil
}

func ecPublicKeyFromJWK(jwk *lumoauth.JWK) (*ecdsa.PublicKey, int, error) {
	var curve elliptic.Curve
	var coordLen int
	switch jwk.Crv {
	case "P-256":
		curve = elliptic.P256()
		coordLen = 32
	case "P-384":
		curve = elliptic.P384()
		coordLen = 48
	case "P-521":
		curve = elliptic.P521()
		coordLen = 66
	default:
		return nil, 0, fmt.Errorf("unsupported EC curve %q", jwk.Crv)
	}
	xBytes, err := base64.RawURLEncoding.DecodeString(jwk.X)
	if err != nil {
		return nil, 0, err
	}
	yBytes, err := base64.RawURLEncoding.DecodeString(jwk.Y)
	if err != nil {
		return nil, 0, err
	}
	return &ecdsa.PublicKey{
		Curve: curve,
		X:     new(big.Int).SetBytes(xBytes),
		Y:     new(big.Int).SetBytes(yBytes),
	}, coordLen, nil
}

func audienceMatches(raw any, expected string) bool {
	switch v := raw.(type) {
	case string:
		return v == expected
	case []any:
		for _, item := range v {
			if s, ok := item.(string); ok && s == expected {
				return true
			}
		}
	}
	return false
}

func stringClaim(v any) string {
	s, _ := v.(string)
	return s
}

func extractCnfJKT(token string) string {
	_, payload, err := decodeJWTParts(token)
	if err != nil {
		return ""
	}
	cnf, _ := payload["cnf"].(map[string]any)
	if cnf == nil {
		return ""
	}
	jkt, _ := cnf["jkt"].(string)
	return jkt
}
