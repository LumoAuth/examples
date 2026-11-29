package main

import (
	"context"
	"crypto/subtle"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jws"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

const (
	eventSessionRevoked    = "https://schemas.openid.net/secevent/caep/event-type/session-revoked"
	eventTokenClaimsChange = "https://schemas.openid.net/secevent/caep/event-type/token-claims-change"
	eventVerification      = "https://schemas.openid.net/secevent/ssf/event-type/verification"
	maxSSFEventsStored     = 100
)

// RevocationRecord captures an agent or user subject revoked by a CAEP signal.
type RevocationRecord struct {
	Subject   string    `json:"subject"`
	RevokedAt time.Time `json:"revoked_at"`
	EventJTI  string    `json:"event_jti"`
	Reason    string    `json:"reason"`
}

// SecurityEventLog records a verified inbound SSF/CAEP event for the Fleet Console.
type SecurityEventLog struct {
	ID         string    `json:"id"`
	EventType  string    `json:"event_type"`
	Subject    string    `json:"subject,omitempty"`
	State      string    `json:"state,omitempty"`
	ReceivedAt time.Time `json:"received_at"`
	DocsHref   string    `json:"docs_href"`
}

// RevocationCache holds CAEP-revoked subjects and deduplicates inbound SETs by jti.
type RevocationCache struct {
	mu      sync.RWMutex
	revoked map[string]RevocationRecord
	seenJTI map[string]time.Time
	events  []SecurityEventLog
}

func NewRevocationCache() *RevocationCache {
	return &RevocationCache{
		revoked: make(map[string]RevocationRecord),
		seenJTI: make(map[string]time.Time),
	}
}

func (c *RevocationCache) Revoke(subject, jti, reason string, revokedAt time.Time) {
	if subject == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.revoked[subject] = RevocationRecord{
		Subject:   subject,
		RevokedAt: revokedAt.UTC(),
		EventJTI:  jti,
		Reason:    reason,
	}
}

func (c *RevocationCache) Clear(subject string) {
	if subject == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.revoked, subject)
}

// IsRevoked reports whether the subject was revoked at or after the token's iat.
func (c *RevocationCache) IsRevoked(subject string, issuedAt int64) (RevocationRecord, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	rec, ok := c.revoked[subject]
	if !ok {
		return RevocationRecord{}, false
	}
	if issuedAt > 0 && time.Unix(issuedAt, 0).After(rec.RevokedAt) {
		return RevocationRecord{}, false
	}
	return rec, true
}

func (c *RevocationCache) MarkSeen(jti string) bool {
	if jti == "" {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, exists := c.seenJTI[jti]; exists {
		return true
	}
	c.seenJTI[jti] = time.Now().UTC()
	return false
}

func (c *RevocationCache) AppendEvent(entry SecurityEventLog) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.events = append([]SecurityEventLog{entry}, c.events...)
	if len(c.events) > maxSSFEventsStored {
		c.events = c.events[:maxSSFEventsStored]
	}
}

func (c *RevocationCache) Snapshot() ([]SecurityEventLog, []RevocationRecord) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	events := make([]SecurityEventLog, len(c.events))
	copy(events, c.events)
	revoked := make([]RevocationRecord, 0, len(c.revoked))
	for _, rec := range c.revoked {
		revoked = append(revoked, rec)
	}
	return events, revoked
}

// SSFHandler receives RFC 8935 push security event tokens (secevent+jwt).
type SSFHandler struct {
	issuer        string
	jwksURL       string
	audience      string
	expectedAuth  []byte
	keys          *jwk.Cache
	revocations   *RevocationCache
	activeSession *SessionTracker
}

func NewSSFHandler(issuer, jwksURL, audience, bearerToken string, keys *jwk.Cache, revocations *RevocationCache, sessions *SessionTracker) *SSFHandler {
	return &SSFHandler{
		issuer:        strings.TrimRight(issuer, "/"),
		jwksURL:       jwksURL,
		audience:      audience,
		expectedAuth:  []byte("Bearer " + bearerToken),
		keys:          keys,
		revocations:   revocations,
		activeSession: sessions,
	}
}

func (h *SSFHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if len(h.expectedAuth) <= len("Bearer ") {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"err":         "not_configured",
			"description": "SSF_BEARER_TOKEN is not configured on this service.",
		})
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), h.expectedAuth) != 1 {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}

	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"err": "invalid_request", "description": "could not read event body"})
		return
	}

	token, err := h.verifySET(r.Context(), body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"err": "invalid_request", "description": err.Error()})
		return
	}

	jti := token.JwtID()
	if !h.revocations.MarkSeen(jti) {
		rawEvents, ok := token.Get("events")
		if ok {
			if eventMap, valid := rawEvents.(map[string]any); valid {
				for eventType, detailRaw := range eventMap {
					details, _ := detailRaw.(map[string]any)
					h.applyEvent(jti, eventType, token, details)
				}
			}
		}
	}

	// RFC 8935 §2.2: 202 Accepted confirms receipt so LumoAuth stops retrying.
	w.WriteHeader(http.StatusAccepted)
}

func (h *SSFHandler) applyEvent(jti, eventType string, token jwt.Token, details map[string]any) {
	now := time.Now().UTC()
	switch eventType {
	case eventSessionRevoked:
		subject := extractEventSubject(token, details)
		h.revocations.Revoke(subject, jti, "caep:session-revoked", now)
		h.activeSession.Drop(subject)
		h.revocations.AppendEvent(SecurityEventLog{
			ID:         jti,
			EventType:  "session-revoked",
			Subject:    subject,
			ReceivedAt: now,
			DocsHref:   "https://docs.lumoauth.dev/agents/shared-signals",
		})
		logTrace("ssf.caep.session_revoked", map[string]any{
			"jti":     jti,
			"subject": subject,
			"docs":    "https://docs.lumoauth.dev/agents/shared-signals",
		})
	case eventTokenClaimsChange:
		subject := extractEventSubject(token, details)
		h.revocations.Revoke(subject, jti, "caep:token-claims-change", now)
		h.revocations.AppendEvent(SecurityEventLog{
			ID:         jti,
			EventType:  "token-claims-change",
			Subject:    subject,
			ReceivedAt: now,
			DocsHref:   "https://docs.lumoauth.dev/agents/shared-signals",
		})
		logTrace("ssf.caep.token_claims_change", map[string]any{
			"jti":     jti,
			"subject": subject,
			"docs":    "https://docs.lumoauth.dev/agents/shared-signals",
		})
	case eventVerification:
		state, _ := details["state"].(string)
		h.revocations.AppendEvent(SecurityEventLog{
			ID:         jti,
			EventType:  "verification",
			State:      state,
			ReceivedAt: now,
			DocsHref:   "https://docs.lumoauth.dev/agents/shared-signals",
		})
		logTrace("ssf.verification", map[string]any{
			"jti":   jti,
			"state": state,
			"docs":  "https://docs.lumoauth.dev/agents/shared-signals",
		})
	default:
		log.Printf("ignoring unsupported SSF event type %q (jti=%s)", eventType, jti)
	}
}

func (h *SSFHandler) verifySET(ctx context.Context, rawToken []byte) (jwt.Token, error) {
	// Reject access tokens or other JWTs that are not secevent+jwt.
	msg, err := jws.Parse(rawToken)
	if err != nil {
		return nil, fmt.Errorf("malformed security event token: %w", err)
	}
	if len(msg.Signatures()) != 1 || msg.Signatures()[0].ProtectedHeaders().Type() != "secevent+jwt" {
		return nil, fmt.Errorf("expected typ secevent+jwt")
	}

	set, err := h.keys.Get(ctx, h.jwksURL)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch issuer JWKS: %w", err)
	}

	parseOpts := []jwt.ParseOption{
		jwt.WithKeySet(set),
		jwt.WithIssuer(h.issuer),
		jwt.WithValidate(true),
	}
	if h.audience != "" {
		parseOpts = append(parseOpts, jwt.WithAudience(h.audience))
	}
	return jwt.Parse(rawToken, parseOpts...)
}

func extractEventSubject(token jwt.Token, details map[string]any) string {
	// LumoAuth emits sub_id at top level or inside the event payload as
	// {"format": "iss_sub", "iss": "...", "sub": "agent_agt_..."}.
	for _, candidate := range []any{details["subject"], firstClaim(token, "sub_id")} {
		subMap, ok := candidate.(map[string]any)
		if !ok {
			continue
		}
		if sub, ok := subMap["sub"].(string); ok && sub != "" {
			return sub
		}
		if id, ok := subMap["id"].(string); ok && id != "" {
			return id
		}
	}
	return token.Subject()
}

func firstClaim(token jwt.Token, key string) any {
	val, _ := token.Get(key)
	return val
}

// SessionTracker tracks active DPoP-authenticated agent sessions so CAEP
// session-revoked events drop cached session state immediately.
type SessionTracker struct {
	mu       sync.RWMutex
	sessions map[string]time.Time
}

func NewSessionTracker() *SessionTracker {
	return &SessionTracker{sessions: make(map[string]time.Time)}
}

func (s *SessionTracker) Touch(subject string) {
	if subject == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sessions[subject] = time.Now().UTC()
}

func (s *SessionTracker) Drop(subject string) {
	if subject == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.sessions, subject)
}
