package main

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const (
	maxDelegationDepth = 5
	grantTokenExchange = "urn:ietf:params:oauth:grant-type:token-exchange"
	tokenTypeAccess    = "urn:ietf:params:oauth:token-type:access_token"
	tokenTypeTxn       = "urn:ietf:params:oauth:token-type:txn_token"
)

// AgentMeta maps a seeded agent ID to its human-readable role in Northwind Labs.
type AgentMeta struct {
	Key          string   `json:"key"`
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Capabilities []string `json:"capabilities"`
}

// DelegationActor is one link in the verified RFC 8693 actor chain.
type DelegationActor struct {
	ID     string   `json:"id"`
	Label  string   `json:"label"`
	Role   string   `json:"role"`
	Scopes []string `json:"scopes,omitempty"`
	Note   string   `json:"note,omitempty"`
}

// InternalHop records one internal microservice verification of a short-lived
// RFC Transaction Token (txn_token+jwt).
type InternalHop struct {
	Service     string `json:"service"`
	Verified    bool   `json:"verified"`
	TxnID       string `json:"txnId,omitempty"`
	Purpose     string `json:"purpose,omitempty"`
	Scope       string `json:"scope,omitempty"`
	ExpiresIn   int64  `json:"expiresIn,omitempty"`
	RequestedBy string `json:"requestedBy,omitempty"`
	Error       string `json:"error,omitempty"`
	CheckedAt   string `json:"checkedAt"`
}

// TokenSummary exposes decoded JWT header and payload claims for inspection in
// the "How this works" panel without storing raw bearer credentials.
type TokenSummary struct {
	Title    string         `json:"title"`
	Verified bool           `json:"verified"`
	Header   map[string]any `json:"header"`
	Payload  map[string]any `json:"payload"`
}

// FlowRequest describes an HTTP request shown inside the "How this works" panel.
type FlowRequest struct {
	Method string `json:"method"`
	URL    string `json:"url"`
}

// FlowStep mirrors the FlowStep contract used by the React HowThisWorks panel.
type FlowStep struct {
	ID          string        `json:"id"`
	Title       string        `json:"title"`
	State       string        `json:"state"` // pending | active | done | failed
	Request     *FlowRequest  `json:"request,omitempty"`
	Status      int           `json:"status,omitempty"`
	Note        string        `json:"note,omitempty"`
	Error       string        `json:"error,omitempty"`
	TokenClaims *TokenSummary `json:"tokenClaims,omitempty"`
	DocsHref    string        `json:"docsHref,omitempty"`
}

// ChainEvent represents one observed action or refusal in the research crew run.
type ChainEvent struct {
	ID                string            `json:"id"`
	Timestamp         string            `json:"timestamp"`
	Kind              string            `json:"kind"`
	Method            string            `json:"method"`
	Path              string            `json:"path"`
	Status            int               `json:"status"`
	Allowed           bool              `json:"allowed"`
	Reason            string            `json:"reason,omitempty"`
	AuditID           string            `json:"auditId,omitempty"`
	TraceID           string            `json:"traceId,omitempty"`
	Traceparent       string            `json:"traceparent,omitempty"`
	Subject           string            `json:"subject"`
	SubjectLabel      string            `json:"subjectLabel"`
	Actors            []DelegationActor `json:"actors"`
	RawActorChain     []string          `json:"rawActorChain"`
	Scopes            []string          `json:"scopes"`
	RequiredScope     string            `json:"requiredScope,omitempty"`
	TransactionHops   []InternalHop     `json:"transactionHops,omitempty"`
	AccessTokenClaims *TokenSummary     `json:"accessTokenClaims,omitempty"`
	TxnTokenClaims    *TokenSummary     `json:"txnTokenClaims,omitempty"`
	Steps             []FlowStep        `json:"steps,omitempty"`
}

// MarketReport stores a report published by the Report Writer agent.
type MarketReport struct {
	ID         string            `json:"id"`
	Topic      string            `json:"topic"`
	Title      string            `json:"title"`
	Summary    string            `json:"summary"`
	Findings   []string          `json:"findings"`
	CreatedAt  string            `json:"createdAt"`
	TraceID    string            `json:"traceId,omitempty"`
	Subject    string            `json:"subject"`
	ActorChain []DelegationActor `json:"actorChain"`
}

// AgentSnapshot holds runtime card verification and budget usage reported by the crew.
type AgentSnapshot struct {
	Key          string         `json:"key"`
	ID           string         `json:"id"`
	Name         string         `json:"name"`
	Capabilities []string       `json:"capabilities"`
	CardStatus   string         `json:"cardStatus,omitempty"`
	CardSigner   string         `json:"cardSigner,omitempty"`
	Budget       map[string]any `json:"budget,omitempty"`
}

// ExtractDelegationChain parses the nested RFC 8693 `act` claim from verified
// LumoAuth access token claims and validates delegation depth.
//
// In RFC 8693, `claims.Act` is the caller making the current HTTP request, and
// each nested `Act.Act` is the upstream agent that handed work down. This helper
// returns both:
//   - chronological actors: [Coordinator, Specialist] (handover order)
//   - rawChain: [Specialist, Coordinator] (outermost-first as encoded in JWT)
func ExtractDelegationChain(
	claims *lumoauth.AccessTokenClaims,
	directory map[string]AgentMeta,
) ([]DelegationActor, []string, error) {
	rawChain := claims.ActorChain()
	if len(rawChain) > maxDelegationDepth {
		return nil, rawChain, fmt.Errorf(
			"delegation chain depth %d exceeds maximum of %d",
			len(rawChain),
			maxDelegationDepth,
		)
	}

	// Collect ActorClaim nodes outermost-first, then reverse into handover order.
	var nodes []*lumoauth.ActorClaim
	for act := claims.Act; act != nil; act = act.Act {
		if act.Subject != "" {
			nodes = append(nodes, act)
		}
	}

	actors := make([]DelegationActor, 0, len(nodes))
	for i := len(nodes) - 1; i >= 0; i-- {
		node := nodes[i]
		meta, known := lookupAgent(node.Subject, directory)
		label := node.Name
		role := "agent"
		var scopes []string
		if known {
			if label == "" {
				label = meta.Name
			}
			role = meta.Key
			scopes = meta.Capabilities
		}
		if label == "" {
			label = node.Subject
		}

		isCaller := i == 0
		note := "Delegated narrowed authority to the next agent."
		if isCaller {
			note = "Presented the delegated token to the document service."
			scopes = claims.Scopes()
		}

		actors = append(actors, DelegationActor{
			ID:     node.Subject,
			Label:  label,
			Role:   role,
			Scopes: scopes,
			Note:   note,
		})
	}

	return actors, rawChain, nil
}

func lookupAgent(subject string, directory map[string]AgentMeta) (AgentMeta, bool) {
	if meta, ok := directory[subject]; ok {
		return meta, true
	}
	trimmed := strings.TrimPrefix(strings.TrimPrefix(subject, "agent_"), "agent:")
	if meta, ok := directory[trimmed]; ok {
		return meta, true
	}
	return AgentMeta{}, false
}

// ParseTraceID extracts the 32-hex-character trace ID from a W3C traceparent
// header (`00-<trace-id>-<span-id>-<flags>`).
func ParseTraceID(traceparent string) string {
	parts := strings.Split(strings.TrimSpace(traceparent), "-")
	if len(parts) == 4 && len(parts[1]) == 32 {
		return parts[1]
	}
	return ""
}

// DecodeTokenParts decodes the JOSE header and payload of a JWT for display.
// Call this only after verifying the token signature with LumoAuth's JWKS.
func DecodeTokenParts(rawToken string) (map[string]any, map[string]any) {
	parts := strings.Split(strings.TrimSpace(rawToken), ".")
	if len(parts) != 3 {
		return nil, nil
	}
	header, _ := decodeJSONSegment(parts[0])
	payload, _ := decodeJSONSegment(parts[1])
	return header, payload
}

// TxnTokenClaims holds verified RFC Transaction Token (`txn_token+jwt`) claims.
type TxnTokenClaims struct {
	Issuer     string         `json:"iss"`
	Audience   string         `json:"aud"`
	Subject    string         `json:"sub"`
	TxnID      string         `json:"txn"`
	Purpose    string         `json:"purp"`
	IssuedAt   int64          `json:"iat"`
	Expires    int64          `json:"exp"`
	Azd        map[string]any `json:"azd"`
	RequestCtx map[string]any `json:"req_ctx"`
}

// TransactionTokenManager exchanges incoming delegated access tokens for
// short-lived RFC Transaction Tokens and verifies them across internal hops.
type TransactionTokenManager struct {
	Issuer       string
	ClientID     string
	ClientSecret string
	KeyCache     *lumoauth.AccessTokenKeyCache
	HTTPClient   *http.Client
}

// Configured reports whether confidential gateway credentials exist for minting
// Transaction Tokens at LumoAuth's token endpoint.
func (m *TransactionTokenManager) Configured() bool {
	return m != nil && m.Issuer != "" && m.ClientID != "" && m.ClientSecret != ""
}

// Mint exchanges an incoming delegated access token for a short-lived
// Transaction Token (`typ: txn_token+jwt`, valid for up to 300 seconds).
func (m *TransactionTokenManager) Mint(
	ctx context.Context,
	subjectToken, purpose, scope, traceparent string,
) (string, int64, error) {
	if !m.Configured() {
		return "", 0, errors.New("DOCUMENT_SERVICE_CLIENT_ID and DOCUMENT_SERVICE_CLIENT_SECRET are not configured")
	}

	azdBytes, err := json.Marshal(map[string]string{"scope": scope})
	if err != nil {
		return "", 0, err
	}

	form := url.Values{
		"grant_type":           {grantTokenExchange},
		"subject_token":        {subjectToken},
		"subject_token_type":   {tokenTypeAccess},
		"requested_token_type": {tokenTypeTxn},
		"purpose":              {purpose},
		"azd":                  {string(azdBytes)},
	}

	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		m.Issuer+"/oauth/token",
		strings.NewReader(form.Encode()),
	)
	if err != nil {
		return "", 0, err
	}
	req.SetBasicAuth(m.ClientID, m.ClientSecret)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	if traceparent != "" {
		req.Header.Set("traceparent", traceparent)
	}

	client := m.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("transaction token request failed: %w", err)
	}
	defer resp.Body.Close()

	bodyBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", 0, err
	}
	if resp.StatusCode != http.StatusOK {
		return "", 0, fmt.Errorf("token endpoint answered %d: %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var tokenResp struct {
		AccessToken     string `json:"access_token"`
		IssuedTokenType string `json:"issued_token_type"`
		ExpiresIn       int64  `json:"expires_in"`
	}
	if err := json.Unmarshal(bodyBytes, &tokenResp); err != nil {
		return "", 0, fmt.Errorf("could not parse transaction token response: %w", err)
	}
	if tokenResp.AccessToken == "" {
		return "", 0, errors.New("token endpoint returned an empty transaction token")
	}
	return tokenResp.AccessToken, tokenResp.ExpiresIn, nil
}

// Verify checks a Transaction Token against the organization's JWKS:
//   - `typ` header is `txn_token+jwt`
//   - asymmetric RSA or ECDSA signature matches a published key in JWKS
//   - `iss` matches the organization issuer
//   - `aud` matches `<issuer>/txn`
//   - token is not expired (`exp`)
func (m *TransactionTokenManager) Verify(
	ctx context.Context,
	rawToken string,
	expectedScope string,
) (*TxnTokenClaims, *TokenSummary, error) {
	parts := strings.Split(strings.TrimSpace(rawToken), ".")
	if len(parts) != 3 {
		return nil, nil, errors.New("malformed transaction token: expected 3 JWT segments")
	}
	header, err := decodeJSONSegment(parts[0])
	if err != nil {
		return nil, nil, fmt.Errorf("invalid transaction token header: %w", err)
	}
	typ, _ := header["typ"].(string)
	if !strings.EqualFold(typ, "txn_token+jwt") {
		return nil, nil, fmt.Errorf("unexpected token typ %q: expected txn_token+jwt", typ)
	}
	alg, _ := header["alg"].(string)
	kid, _ := header["kid"].(string)
	if alg == "" || kid == "" {
		return nil, nil, errors.New("transaction token header is missing alg or kid")
	}

	payloadMap, err := decodeJSONSegment(parts[1])
	if err != nil {
		return nil, nil, fmt.Errorf("invalid transaction token payload: %w", err)
	}
	iss, _ := payloadMap["iss"].(string)
	if strings.TrimRight(iss, "/") != strings.TrimRight(m.Issuer, "/") {
		return nil, nil, fmt.Errorf("untrusted transaction token issuer %q", iss)
	}

	jwk, err := m.lookupKey(ctx, kid)
	if err != nil {
		return nil, nil, err
	}
	pubKey, err := jwk.PublicKey()
	if err != nil {
		return nil, nil, fmt.Errorf("could not load public key for kid %q: %w", kid, err)
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return nil, nil, fmt.Errorf("invalid base64url signature: %w", err)
	}
	if err := verifyAsymmetricJWS(alg, []byte(parts[0]+"."+parts[1]), sig, pubKey); err != nil {
		return nil, nil, err
	}

	rawPayloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, nil, err
	}
	var claims TxnTokenClaims
	if err := json.Unmarshal(rawPayloadBytes, &claims); err != nil {
		return nil, nil, fmt.Errorf("could not decode transaction claims: %w", err)
	}
	expectedAud := strings.TrimRight(m.Issuer, "/") + "/txn"
	if claims.Audience != expectedAud {
		return nil, nil, fmt.Errorf("invalid transaction audience %q: expected %q", claims.Audience, expectedAud)
	}
	if claims.Expires <= time.Now().Unix() {
		return nil, nil, errors.New("transaction token has expired")
	}
	if claims.TxnID == "" || claims.Subject == "" {
		return nil, nil, errors.New("transaction token is missing txn or sub claim")
	}
	if expectedScope != "" {
		scopeVal, _ := claims.Azd["scope"].(string)
		if !containsScope(scopeVal, expectedScope) {
			return nil, nil, fmt.Errorf("transaction token scope %q does not include %q", scopeVal, expectedScope)
		}
	}

	summary := &TokenSummary{
		Title:    fmt.Sprintf("Transaction token (%s)", claims.Purpose),
		Verified: true,
		Header:   header,
		Payload:  payloadMap,
	}
	return &claims, summary, nil
}

// RunInternalHops mints one short-lived Transaction Token at the document
// gateway and verifies it at three internal service hops so downstream services
// never receive the analyst's delegated access token.
func (m *TransactionTokenManager) RunInternalHops(
	ctx context.Context,
	subjectToken, purpose, scope, traceparent string,
	hopServices []string,
) ([]InternalHop, *TokenSummary, error) {
	now := time.Now().UTC().Format(time.RFC3339)
	if !m.Configured() {
		hops := make([]InternalHop, 0, len(hopServices))
		for _, svc := range hopServices {
			hops = append(hops, InternalHop{
				Service:   svc,
				Verified:  false,
				Purpose:   purpose,
				Scope:     scope,
				Error:     "Transaction token gateway credentials not set (DOCUMENT_SERVICE_CLIENT_ID / DOCUMENT_SERVICE_CLIENT_SECRET).",
				CheckedAt: now,
			})
		}
		return hops, nil, errors.New("transaction token credentials are not set")
	}

	rawTxn, expiresIn, err := m.Mint(ctx, subjectToken, purpose, scope, traceparent)
	if err != nil {
		return []InternalHop{{
			Service:   hopServices[0],
			Verified:  false,
			Purpose:   purpose,
			Scope:     scope,
			Error:     err.Error(),
			CheckedAt: now,
		}}, nil, err
	}

	var summary *TokenSummary
	hops := make([]InternalHop, 0, len(hopServices))
	for _, svc := range hopServices {
		claims, verifiedSummary, verifyErr := m.Verify(ctx, rawTxn, scope)
		hop := InternalHop{
			Service:   svc,
			Purpose:   purpose,
			Scope:     scope,
			ExpiresIn: expiresIn,
			CheckedAt: time.Now().UTC().Format(time.RFC3339),
		}
		if verifyErr != nil {
			hop.Verified = false
			hop.Error = verifyErr.Error()
			hops = append(hops, hop)
			return hops, summary, verifyErr
		}
		hop.Verified = true
		hop.TxnID = claims.TxnID
		if wl, ok := claims.RequestCtx["req_wl"].(string); ok {
			hop.RequestedBy = wl
		}
		summary = verifiedSummary
		hops = append(hops, hop)
	}
	return hops, summary, nil
}

func (m *TransactionTokenManager) lookupKey(ctx context.Context, kid string) (*lumoauth.JWK, error) {
	keys, err := m.KeyCache.Get(ctx)
	if err != nil {
		return nil, fmt.Errorf("could not fetch organization JWKS: %w", err)
	}
	if jwk, ok := keys.Find(kid); ok {
		return jwk, nil
	}
	m.KeyCache.Invalidate()
	keys, err = m.KeyCache.Get(ctx)
	if err != nil {
		return nil, fmt.Errorf("could not refresh organization JWKS: %w", err)
	}
	if jwk, ok := keys.Find(kid); ok {
		return jwk, nil
	}
	return nil, fmt.Errorf("no signing key with kid %q in organization JWKS", kid)
}

func decodeJSONSegment(segment string) (map[string]any, error) {
	raw, err := base64.RawURLEncoding.DecodeString(segment)
	if err != nil {
		return nil, err
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func containsScope(scopeList, wanted string) bool {
	for _, s := range strings.Fields(scopeList) {
		if s == wanted {
			return true
		}
	}
	return false
}

func verifyAsymmetricJWS(alg string, signingInput, sig []byte, pubKey crypto.PublicKey) error {
	var h hash.Hash
	var hashID crypto.Hash
	switch alg {
	case "RS256", "PS256", "ES256":
		hashID = crypto.SHA256
		h = sha256.New()
	case "RS384", "PS384", "ES384":
		hashID = crypto.SHA384
		h = sha512.New384()
	case "RS512", "PS512", "ES512":
		hashID = crypto.SHA512
		h = sha512.New()
	default:
		return fmt.Errorf("unsupported transaction token algorithm %q", alg)
	}
	h.Write(signingInput)
	digest := h.Sum(nil)

	switch alg {
	case "RS256", "RS384", "RS512":
		rsaPub, ok := pubKey.(*rsa.PublicKey)
		if !ok {
			return fmt.Errorf("key type does not match %s", alg)
		}
		return rsa.VerifyPKCS1v15(rsaPub, hashID, digest, sig)
	case "PS256", "PS384", "PS512":
		rsaPub, ok := pubKey.(*rsa.PublicKey)
		if !ok {
			return fmt.Errorf("key type does not match %s", alg)
		}
		return rsa.VerifyPSS(rsaPub, hashID, digest, sig, &rsa.PSSOptions{SaltLength: rsa.PSSSaltLengthEqualsHash})
	case "ES256", "ES384", "ES512":
		ecPub, ok := pubKey.(*ecdsa.PublicKey)
		if !ok {
			return fmt.Errorf("key type does not match %s", alg)
		}
		partLen := (ecPub.Curve.Params().BitSize + 7) / 8
		if len(sig) != 2*partLen {
			return errors.New("invalid ECDSA signature length")
		}
		r := new(big.Int).SetBytes(sig[:partLen])
		s := new(big.Int).SetBytes(sig[partLen:])
		if !ecdsa.Verify(ecPub, digest, r, s) {
			return errors.New("ECDSA signature verification failed")
		}
		return nil
	default:
		return fmt.Errorf("unsupported algorithm %q", alg)
	}
}

// EventStore keeps recent delegation chain events, reports, and agent snapshots
// in memory for the React Chain Viewer UI.
type EventStore struct {
	mu      sync.RWMutex
	events  []ChainEvent
	reports []MarketReport
	agents  map[string]AgentSnapshot
}

func NewEventStore(directory map[string]AgentMeta) *EventStore {
	agents := make(map[string]AgentSnapshot)
	for _, meta := range directory {
		agents[meta.Key] = AgentSnapshot{
			Key:          meta.Key,
			ID:           meta.ID,
			Name:         meta.Name,
			Capabilities: meta.Capabilities,
		}
	}
	return &EventStore{agents: agents}
}

func (s *EventStore) AddEvent(ev ChainEvent) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ev.ID == "" {
		ev.ID = fmt.Sprintf("evt-%d", time.Now().UnixNano())
	}
	if ev.Timestamp == "" {
		ev.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	s.events = append([]ChainEvent{ev}, s.events...)
	if len(s.events) > 100 {
		s.events = s.events[:100]
	}
}

func (s *EventStore) AddReport(report MarketReport) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reports = append([]MarketReport{report}, s.reports...)
	if len(s.reports) > 20 {
		s.reports = s.reports[:20]
	}
}

func (s *EventStore) UpdateAgents(snapshots []AgentSnapshot) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, snap := range snapshots {
		if snap.Key == "" {
			continue
		}
		s.agents[snap.Key] = snap
	}
}

// Clear removes the events and reports of one analyst.
func (s *EventStore) Clear(subject string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.events = slices.DeleteFunc(s.events, func(ev ChainEvent) bool { return ev.Subject == subject })
	s.reports = slices.DeleteFunc(s.reports, func(r MarketReport) bool { return r.Subject == subject })
}

// Snapshot returns the events and reports of one analyst, and the state of the agents.
func (s *EventStore) Snapshot(subject string) (events []ChainEvent, reports []MarketReport, agents []AgentSnapshot) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, ev := range s.events {
		if ev.Subject == subject {
			events = append(events, ev)
		}
	}
	for _, report := range s.reports {
		if report.Subject == subject {
			reports = append(reports, report)
		}
	}
	order := []string{"coordinator", "searcher", "warehouse-reader", "writer"}
	for _, key := range order {
		if snap, ok := s.agents[key]; ok {
			agents = append(agents, snap)
		}
	}
	return events, reports, agents
}
