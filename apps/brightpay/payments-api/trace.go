package main

import (
	"context"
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

// traceHeader carries the visitor ID on the one request that this process makes
// to itself: from the web backend to the protected Payments API routes.
const traceHeader = "X-Brightpay-Visitor"

type visitorKey struct{}

// withVisitor returns a context whose flow steps belong to one browser.
func withVisitor(ctx context.Context, visitorID string) context.Context {
	return context.WithValue(ctx, visitorKey{}, visitorID)
}

func visitorFrom(ctx context.Context) string {
	id, _ := ctx.Value(visitorKey{}).(string)
	return id
}

// maxTracedVisitors bounds the memory that the trace uses.
const maxTracedVisitors = 500

// TraceStore keeps the recent FAPI 2.0 and DPoP steps of each browser in memory.
// A visitor reads only the steps of their own browser.
type TraceStore struct {
	mu      sync.RWMutex
	maxSize int
	steps   map[string][]FlowStep
	seq     atomic.Int64
}

func NewTraceStore(maxSize int) *TraceStore {
	if maxSize <= 0 {
		maxSize = 80
	}
	return &TraceStore{maxSize: maxSize, steps: map[string][]FlowStep{}}
}

// Record adds a step to the trace of the visitor in ctx. A request with no
// visitor (a curl command, for example) leaves no step. The signature of a token
// is removed first, so nobody can use a token that the panel shows.
func (t *TraceStore) Record(ctx context.Context, step FlowStep) {
	visitorID := visitorFrom(ctx)
	if visitorID == "" {
		return
	}
	step.ID = fmt.Sprintf("step-%d", t.seq.Add(1))
	step.Token = withoutSignature(step.Token)
	if step.Timestamp == "" {
		step.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	if step.State == "" {
		step.State = "done"
	}

	t.mu.Lock()
	defer t.mu.Unlock()
	if _, known := t.steps[visitorID]; !known && len(t.steps) >= maxTracedVisitors {
		t.steps = map[string][]FlowStep{}
	}
	steps := append(t.steps[visitorID], step)
	if len(steps) > t.maxSize {
		steps = steps[len(steps)-t.maxSize:]
	}
	t.steps[visitorID] = steps
}

// List returns a copy of the steps of one visitor in chronological order.
func (t *TraceStore) List(visitorID string) []FlowStep {
	t.mu.RLock()
	defer t.mu.RUnlock()
	out := make([]FlowStep, len(t.steps[visitorID]))
	copy(out, t.steps[visitorID])
	return out
}

// Clear removes the steps of one visitor.
func (t *TraceStore) Clear(visitorID string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.steps, visitorID)
}

// withoutSignature keeps the header and the payload of a compact JWS, which is
// all that the panel decodes, and replaces the signature.
func withoutSignature(compact string) string {
	parts := strings.Split(compact, ".")
	if len(parts) != 3 {
		return ""
	}
	return parts[0] + "." + parts[1] + ".c2lnbmF0dXJlLXJlbW92ZWQ"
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
