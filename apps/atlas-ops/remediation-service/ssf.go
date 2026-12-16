package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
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
	sharedSignalsDocs      = "https://docs.lumoauth.dev/agents/shared-signals"
	maxEventsKept          = 100
	// An access token and an approval expire after 15 minutes, so a
	// revocation that is older than this no longer matters.
	revocationKept = time.Hour
)

// Revocation is an agent, or one approval, that LumoAuth revoked.
type Revocation struct {
	Subject   string    `json:"subject"`
	RevokedAt time.Time `json:"revoked_at"`
	Reason    string    `json:"reason"`
}

// SecurityEvent is one verified event, for the log in the Fleet Console.
type SecurityEvent struct {
	ID         string    `json:"id"`
	EventType  string    `json:"event_type"`
	Subject    string    `json:"subject,omitempty"`
	State      string    `json:"state,omitempty"`
	ReceivedAt time.Time `json:"received_at"`
}

// RevocationCache keeps the revoked subjects and the events that were already
// handled. It is in memory: a service with several replicas needs a shared store.
type RevocationCache struct {
	mu      sync.RWMutex
	revoked map[string]Revocation
	seen    map[string]time.Time
	events  []SecurityEvent
}

func NewRevocationCache() *RevocationCache {
	return &RevocationCache{revoked: map[string]Revocation{}, seen: map[string]time.Time{}}
}

// Revoke records that every token of the subject issued up to `at` is refused.
func (c *RevocationCache) Revoke(subject, reason string, at time.Time) {
	if subject == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if existing, ok := c.revoked[subject]; ok && existing.RevokedAt.After(at) {
		return
	}
	c.revoked[subject] = Revocation{Subject: subject, RevokedAt: at.UTC(), Reason: reason}
}

// IsRevoked reports whether a token of the subject with this `iat` is revoked.
// A token that was issued after the revocation is accepted: an agent that was
// resumed gets new tokens, and its old ones stay refused. Pass 0 when the
// subject is one token.
func (c *RevocationCache) IsRevoked(subject string, issuedAt int64) (Revocation, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	rec, ok := c.revoked[subject]
	if !ok || (issuedAt > 0 && issuedAt > rec.RevokedAt.Unix()) {
		return Revocation{}, false
	}
	return rec, true
}

// FirstTime records an event ID and reports whether it is new. LumoAuth sends
// an event again with the same `jti` when a delivery failed.
func (c *RevocationCache) FirstTime(jti string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	for id, at := range c.seen {
		if now.Sub(at) > 24*time.Hour {
			delete(c.seen, id)
		}
	}
	for subject, rec := range c.revoked {
		if now.Sub(rec.RevokedAt) > revocationKept {
			delete(c.revoked, subject)
		}
	}
	if _, exists := c.seen[jti]; exists {
		return false
	}
	c.seen[jti] = now
	return true
}

func (c *RevocationCache) Log(event SecurityEvent) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.events = append([]SecurityEvent{event}, c.events...)
	if len(c.events) > maxEventsKept {
		c.events = c.events[:maxEventsKept]
	}
}

func (c *RevocationCache) Snapshot() ([]SecurityEvent, []Revocation) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	events := append([]SecurityEvent{}, c.events...)
	revoked := make([]Revocation, 0, len(c.revoked))
	for _, rec := range c.revoked {
		revoked = append(revoked, rec)
	}
	return events, revoked
}

// SSFHandler receives the security event tokens that LumoAuth pushes (RFC 8935).
type SSFHandler struct {
	issuer      string
	jwksURL     string
	audience    string
	bearer      string
	keys        *jwk.Cache
	revocations *RevocationCache
}

func (h *SSFHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if h.bearer == "" || h.audience == "" {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"err": "not_configured", "description": "Set SSF_BEARER_TOKEN and SSF_AUDIENCE on this service.",
		})
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+h.bearer)) != 1 {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"err": "authentication_failed", "description": "wrong bearer token"})
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"err": "invalid_request", "description": "could not read the event"})
		return
	}
	token, err := h.verifySET(r.Context(), body)
	if err != nil {
		log.Printf("refused a security event token: %v", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"err": "invalid_request", "description": "the security event token is not valid"})
		return
	}

	if h.revocations.FirstTime(token.JwtID()) {
		rawEvents, _ := token.Get("events")
		events, _ := rawEvents.(map[string]any)
		for eventType, raw := range events {
			payload, _ := raw.(map[string]any)
			h.apply(token, eventType, payload)
		}
	}
	// 202 tells LumoAuth that the event is stored. Any other answer is retried.
	w.WriteHeader(http.StatusAccepted)
}

func (h *SSFHandler) apply(token jwt.Token, eventType string, payload map[string]any) {
	now := time.Now().UTC()
	event := SecurityEvent{ID: token.JwtID(), ReceivedAt: now}
	switch eventType {
	case eventSessionRevoked, eventTokenClaimsChange:
		// The subject is an agent ("agent_agt_…") when the agent was
		// suspended, and the `jti` of one approval when that approval ended.
		event.Subject = subjectOf(token)
		event.EventType = "session-revoked"
		if eventType == eventTokenClaimsChange {
			event.EventType = "token-claims-change"
		}
		// The time of the revocation, not of the delivery: a delivery can be
		// late, and the agent may have a new token by then.
		at := token.IssuedAt()
		if seconds, ok := payload["event_timestamp"].(float64); ok {
			at = time.Unix(int64(seconds), 0)
		}
		h.revocations.Revoke(event.Subject, "CAEP "+event.EventType, at)
	case eventVerification:
		event.EventType = "verification"
		event.State, _ = payload["state"].(string)
	default:
		log.Printf("ignored the security event type %q", eventType)
		return
	}
	h.revocations.Log(event)
	logTrace("ssf."+event.EventType, map[string]any{
		"jti": event.ID, "subject": event.Subject, "state": event.State, "docs": sharedSignalsDocs,
	})
}

func (h *SSFHandler) verifySET(ctx context.Context, raw []byte) (jwt.Token, error) {
	// The typ keeps an access token of the same issuer from passing as an event.
	msg, err := jws.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("malformed: %w", err)
	}
	if len(msg.Signatures()) != 1 || msg.Signatures()[0].ProtectedHeaders().Type() != "secevent+jwt" {
		return nil, errors.New("typ is not secevent+jwt")
	}
	set, err := h.keys.Get(ctx, h.jwksURL)
	if err != nil {
		return nil, fmt.Errorf("could not read the keys of the issuer: %w", err)
	}
	if _, found := set.LookupKeyID(msg.Signatures()[0].ProtectedHeaders().KeyID()); !found {
		// The organization may have a new signing key.
		if set, err = h.keys.Refresh(ctx, h.jwksURL); err != nil {
			return nil, fmt.Errorf("could not read the keys of the issuer: %w", err)
		}
	}
	token, err := jwt.Parse(raw, jwt.WithKeySet(set), jwt.WithIssuer(h.issuer), jwt.WithAudience(h.audience), jwt.WithAcceptableSkew(time.Minute))
	if err != nil {
		return nil, err
	}
	if token.JwtID() == "" {
		return nil, errors.New("the event has no jti")
	}
	return token, nil
}

// subjectOf reads `sub_id`: {"format": "iss_sub", "iss": …, "sub": "agent_agt_…"}
// for an agent, or {"format": "opaque", "id": …} for one approval.
func subjectOf(token jwt.Token) string {
	raw, _ := token.Get("sub_id")
	subject, _ := raw.(map[string]any)
	if sub, ok := subject["sub"].(string); ok {
		return sub
	}
	id, _ := subject["id"].(string)
	return id
}
