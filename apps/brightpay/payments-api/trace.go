package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// FlowRequest identifies the HTTP method and endpoint for one traced step.
type FlowRequest struct {
	Method string `json:"method"`
	URL    string `json:"url"`
}

// FlowStep matches the HowThisWorks panel schema so the Vue frontend can render
// live requests, HTTP status codes, decoded JWT headers/claims, and docs links.
type FlowStep struct {
	ID        string         `json:"id"`
	Timestamp string         `json:"timestamp"`
	Title     string         `json:"title"`
	State     string         `json:"state"` // "pending" | "active" | "done" | "failed"
	Request   *FlowRequest   `json:"request,omitempty"`
	Status    int            `json:"status,omitempty"`
	Note      string         `json:"note,omitempty"`
	Error     string         `json:"error,omitempty"`
	Token     string         `json:"token,omitempty"`
	Details   map[string]any `json:"details,omitempty"`
	DocsHref  string         `json:"docsHref,omitempty"`
}

// TraceStore keeps an in-memory ring buffer of recent FAPI 2.0 and DPoP steps.
type TraceStore struct {
	mu      sync.RWMutex
	maxSize int
	steps   []FlowStep
	seq     atomic.Int64
}

func NewTraceStore(maxSize int) *TraceStore {
	if maxSize <= 0 {
		maxSize = 80
	}
	return &TraceStore{maxSize: maxSize}
}

// Record appends a FlowStep to the trace store and returns its assigned ID.
func (t *TraceStore) Record(step FlowStep) string {
	id := fmt.Sprintf("step-%d", t.seq.Add(1))
	step.ID = id
	if step.Timestamp == "" {
		step.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	if step.State == "" {
		step.State = "done"
	}

	t.mu.Lock()
	defer t.mu.Unlock()
	t.steps = append(t.steps, step)
	if len(t.steps) > t.maxSize {
		t.steps = t.steps[len(t.steps)-t.maxSize:]
	}
	return id
}

// List returns a copy of all recorded steps in chronological order.
func (t *TraceStore) List() []FlowStep {
	t.mu.RLock()
	defer t.mu.RUnlock()
	out := make([]FlowStep, len(t.steps))
	copy(out, t.steps)
	return out
}

// Clear resets the trace timeline.
func (t *TraceStore) Clear() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.steps = nil
}

// decodeJWTParts decodes header and payload JSON of a compact JWS without
// verifying the signature. Used strictly for diagnostic display and reading
// unverified metadata (such as kid or nonce) before cryptographic verification.
func decodeJWTParts(compact string) (header map[string]any, payload map[string]any, err error) {
	parts := strings.Split(compact, ".")
	if len(parts) != 3 {
		return nil, nil, fmt.Errorf("compact JWT must have 3 dot-separated segments")
	}
	hBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, nil, fmt.Errorf("decode header: %w", err)
	}
	pBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, nil, fmt.Errorf("decode payload: %w", err)
	}
	if err := json.Unmarshal(hBytes, &header); err != nil {
		return nil, nil, fmt.Errorf("parse header json: %w", err)
	}
	if err := json.Unmarshal(pBytes, &payload); err != nil {
		return nil, nil, fmt.Errorf("parse payload json: %w", err)
	}
	return header, payload, nil
}
