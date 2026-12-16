package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// strongStepUpACRs are the LumoAuth authentication context classes accepted for
// high-value payments (tier 3 authenticator app / push or stronger).
var strongStepUpACRs = map[string]bool{
	"urn:lumoauth:acr:mfa":        true,
	"urn:lumoauth:acr:mfa:strong": true,
	"urn:lumoauth:acr:mfa:phr":    true,
}

// DPoPNonceManager rotates resource-server DPoP nonces (RFC 9449 §9) while
// accepting the previous nonce during one grace window so in-flight retries succeed.
type DPoPNonceManager struct {
	mu       sync.Mutex
	current  string
	previous string
	rotated  time.Time
	ttl      time.Duration
}

func NewDPoPNonceManager(ttl time.Duration) *DPoPNonceManager {
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}
	return &DPoPNonceManager{
		current: randomBase64URL(18),
		rotated: time.Now(),
		ttl:     ttl,
	}
}

func (m *DPoPNonceManager) Current() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if time.Since(m.rotated) >= m.ttl {
		m.previous = m.current
		m.current = randomBase64URL(18)
		m.rotated = time.Now()
	}
	return m.current
}

func (m *DPoPNonceManager) Valid(candidate string) bool {
	if candidate == "" {
		return false
	}
	cur := m.Current()
	m.mu.Lock()
	defer m.mu.Unlock()
	return candidate == cur || (m.previous != "" && candidate == m.previous)
}

func randomBase64URL(numBytes int) string {
	b := make([]byte, numBytes)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// DPoPGuard wraps lumoauth.RequireAccessToken with strict RFC 9449 DPoP proof
// verification, rotating server nonces, replay detection, and live trace logging.
type DPoPGuard struct {
	issuer      string
	resource    string
	keyCache    *lumoauth.AccessTokenKeyCache
	replayCache *lumoauth.MemoryReplayCache
	nonces      *DPoPNonceManager
	traces      *TraceStore
}

func NewDPoPGuard(issuer, resource string, traces *TraceStore) *DPoPGuard {
	return &DPoPGuard{
		issuer:      issuer,
		resource:    resource,
		keyCache:    lumoauth.NewAccessTokenKeyCache(issuer, time.Hour, nil),
		replayCache: lumoauth.NewMemoryReplayCache(),
		nonces:      NewDPoPNonceManager(5 * time.Minute),
		traces:      traces,
	}
}

type statusCaptureWriter struct {
	http.ResponseWriter
	status int
	body   strings.Builder
}

func (w *statusCaptureWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusCaptureWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	if w.status >= 400 && w.body.Len() < 1024 {
		w.body.Write(p)
	}
	return w.ResponseWriter.Write(p)
}

// Middleware verifies every incoming request to the Payments API resource endpoints.
// It layers RFC 9449 §9 rotating server nonces and live trace capture on top of
// lumoauth.RequireAccessToken (with RequireDPoP: true and a shared ReplayCache).
func (g *DPoPGuard) Middleware(next http.Handler) http.Handler {
	requireToken := lumoauth.RequireAccessToken(lumoauth.AccessTokenVerifyOptions{
		Issuer:      g.issuer,
		Resource:    g.resource,
		KeyCache:    g.keyCache,
		RequireDPoP: true,
		ReplayCache: g.replayCache,
	})
	protected := requireToken(next)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := withVisitor(r.Context(), r.Header.Get(traceHeader))
		r = r.WithContext(ctx)
		scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		token = strings.TrimSpace(token)
		proof := strings.TrimSpace(r.Header.Get(lumoauth.DPoPHeader))

		// 1. Reject plain Bearer requests or missing tokens immediately with a DPoP challenge.
		if token == "" || !strings.EqualFold(scheme, lumoauth.DPoPTokenType) {
			reason := "An access token bound with the DPoP authorization scheme is required."
			if strings.EqualFold(scheme, "Bearer") {
				reason = "Plain Bearer scheme refused: Brightpay requires DPoP sender-constrained tokens (RFC 9449)."
			}
			g.traces.Record(ctx, FlowStep{
				Title:    "Payments API refused token without DPoP scheme",
				State:    "failed",
				Request:  &FlowRequest{Method: r.Method, URL: r.URL.Path},
				Status:   http.StatusUnauthorized,
				Error:    reason,
				DocsHref: "https://docs.lumoauth.dev/oauth/security",
			})
			writeDPoPError(w, http.StatusUnauthorized, "invalid_token", reason, "")
			return
		}

		// 2. Enforce presence of the DPoP proof header.
		if proof == "" {
			reason := "Missing DPoP proof header."
			g.traces.Record(ctx, FlowStep{
				Title:    "Payments API refused request without DPoP proof",
				State:    "failed",
				Request:  &FlowRequest{Method: r.Method, URL: r.URL.Path},
				Status:   http.StatusUnauthorized,
				Error:    reason,
				DocsHref: "https://docs.lumoauth.dev/oauth/security",
			})
			writeDPoPError(w, http.StatusUnauthorized, "invalid_dpop_proof", reason, "")
			return
		}

		// 3. Enforce RFC 9449 §9 DPoP server nonce before accepting the proof.
		// A proof without the active server nonce get a fresh DPoP-Nonce header.
		proofNonce := extractJWTStringClaim(proof, "nonce")
		if !g.nonces.Valid(proofNonce) {
			fresh := g.nonces.Current()
			g.traces.Record(ctx, FlowStep{
				Title:    "Payments API requested a fresh DPoP nonce",
				State:    "done",
				Request:  &FlowRequest{Method: r.Method, URL: r.URL.Path},
				Status:   http.StatusUnauthorized,
				Note:     "The DPoP proof did not carry the current server nonce. Returned DPoP-Nonce so the client signs a fresh proof.",
				Token:    proof,
				DocsHref: "https://docs.lumoauth.dev/oauth/security",
			})
			writeDPoPError(w, http.StatusUnauthorized, "use_dpop_nonce", "Send a new DPoP proof with the server nonce.", fresh)
			return
		}

		// 4. Delegate signature, issuer, audience, expiry, cnf.jkt binding, htm/htu/ath,
		// and jti replay verification directly to lumoauth.RequireAccessToken.
		rec := &statusCaptureWriter{ResponseWriter: w}
		protected.ServeHTTP(rec, r)
		if rec.status == http.StatusUnauthorized {
			var errBody struct {
				Error       string `json:"error"`
				Description string `json:"error_description"`
			}
			_ = json.Unmarshal([]byte(rec.body.String()), &errBody)
			if errBody.Error != "insufficient_user_authentication" {
				title := "Payments API rejected DPoP proof or access token"
				desc := errBody.Description
				if strings.Contains(strings.ToLower(desc), "replay") || strings.Contains(strings.ToLower(desc), "already") {
					title = "Payments API blocked replayed DPoP proof"
				} else if strings.Contains(strings.ToLower(desc), "thumbprint") || strings.Contains(strings.ToLower(desc), "bound") || strings.Contains(strings.ToLower(desc), "jkt") {
					title = "Payments API rejected mismatched DPoP key (cnf.jkt)"
				}
				g.traces.Record(ctx, FlowStep{
					Title:    title,
					State:    "failed",
					Request:  &FlowRequest{Method: r.Method, URL: r.URL.Path},
					Status:   http.StatusUnauthorized,
					Error:    desc,
					Token:    proof,
					DocsHref: "https://docs.lumoauth.dev/oauth/security",
				})
			}
		}
	})
}

// requireGrant checks what a verified token may be used for: it must belong to
// the expected application and carry the scope. Both Brightpay applications get
// tokens for the same audience, so the audience alone does not tell them apart.
func requireGrant(clientID, scope string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		claims, ok := lumoauth.AccessTokenFromContext(r.Context())
		if !ok || clientID == "" || claims.ClientID != clientID {
			writeDPoPError(w, http.StatusForbidden, "access_denied", "This application may not use this endpoint.", "")
			return
		}
		if !claims.HasScope(scope) {
			writeDPoPError(w, http.StatusForbidden, "insufficient_scope", "The access token needs the scope "+scope+".", "")
			return
		}
		next(w, r)
	}
}

// checkStepUp verifies RFC 9470 authentication strength (acr) and freshness (auth_time)
// for payments strictly above thresholdCents. Returns false and writes the RFC 9470
// 401 challenge when step-up authentication is required.
func checkStepUp(w http.ResponseWriter, r *http.Request, claims *lumoauth.AccessTokenClaims, amountCents, thresholdCents, maxAgeSec int64, traces *TraceStore) bool {
	if amountCents <= thresholdCents {
		return true
	}

	acr, _ := claims.Raw["acr"].(string)
	authTime := claimInt64(claims.Raw["auth_time"])
	now := time.Now().Unix()
	age := now - authTime
	recent := authTime > 0 && age >= 0 && age <= maxAgeSec

	if strongStepUpACRs[acr] && recent {
		return true
	}

	desc := fmt.Sprintf("Payments over $%.2f require a second factor within the last %d seconds", float64(thresholdCents)/100, maxAgeSec)
	challenge := fmt.Sprintf(
		`DPoP error="insufficient_user_authentication", error_description="%s", acr_values="urn:lumoauth:acr:mfa", max_age="%d"`,
		desc, maxAgeSec,
	)
	w.Header().Set("WWW-Authenticate", challenge)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusUnauthorized)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error":             "insufficient_user_authentication",
		"error_description": desc,
		"acr_values":        "urn:lumoauth:acr:mfa",
		"max_age":           maxAgeSec,
		"current_acr":       acr,
		"current_auth_time": authTime,
	})

	traces.Record(r.Context(), FlowStep{
		Title:   "Payments API issued RFC 9470 step-up challenge",
		State:   "failed",
		Request: &FlowRequest{Method: r.Method, URL: r.URL.Path},
		Status:  http.StatusUnauthorized,
		Note:    fmt.Sprintf("Amount $%.2f exceeds the $%.2f threshold. Client must re-authorize with acr_values=urn:lumoauth:acr:mfa and max_age=%d.", float64(amountCents)/100, float64(thresholdCents)/100, maxAgeSec),
		Error:   "insufficient_user_authentication",
		Details: map[string]any{
			"acr_values": "urn:lumoauth:acr:mfa",
			"max_age":    maxAgeSec,
			"actual_acr": acr,
		},
		DocsHref: "https://docs.lumoauth.dev/user-guide/authentication/mfa",
	})
	return false
}

func writeDPoPError(w http.ResponseWriter, status int, code, description, nonce string) {
	if nonce != "" {
		w.Header().Set(lumoauth.DPoPNonceHeader, nonce)
	}
	safeDesc := strings.ReplaceAll(description, `"`, "'")
	w.Header().Set("WWW-Authenticate", fmt.Sprintf(`DPoP error="%s", error_description="%s", algs="ES256 ES384 ES512 PS256 RS256 EdDSA"`, code, safeDesc))
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error":             code,
		"error_description": description,
	})
}

func extractJWTStringClaim(jwtStr, name string) string {
	_, payload, err := decodeJWTParts(jwtStr)
	if err != nil {
		return ""
	}
	v, _ := payload[name].(string)
	return v
}

func claimInt64(v any) int64 {
	switch n := v.(type) {
	case float64:
		return int64(n)
	case int64:
		return n
	case int:
		return int64(n)
	case json.Number:
		parsed, _ := n.Int64()
		return parsed
	default:
		return 0
	}
}
