package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/lestrrat-go/jwx/v2/jwk"
	lumoauth "github.com/lumoauth/lumo-auth-go"
)

type DeploymentState struct {
	Service          string    `json:"service"`
	Environment      string    `json:"environment"`
	CurrentRevision  string    `json:"current_revision"`
	PreviousRevision string    `json:"previous_revision"`
	ErrorRatePct     float64   `json:"error_rate_pct"`
	Status           string    `json:"status"`
	LastUpdated      time.Time `json:"last_updated"`
}

type RollbackRecord struct {
	ID            string    `json:"id"`
	IncidentID    string    `json:"incident_id"`
	Service       string    `json:"service"`
	Environment   string    `json:"environment"`
	FromRevision  string    `json:"from_revision"`
	ToRevision    string    `json:"to_revision"`
	AgentID       string    `json:"agent_id"`
	DPoPKeyJKT    string    `json:"dpop_key_jkt"`
	ApprovedBy    string    `json:"approved_by,omitempty"`
	ApprovalReqID string    `json:"approval_request_id,omitempty"`
	ExecutedAt    time.Time `json:"executed_at"`
}

type AlertIncident struct {
	ID              string    `json:"id"`
	Service         string    `json:"service"`
	Severity        string    `json:"severity"`
	Summary         string    `json:"summary"`
	SuspectRevision string    `json:"suspect_revision"`
	TargetRevision  string    `json:"target_revision"`
	TriggeredAt     time.Time `json:"triggered_at"`
	Status          string    `json:"status"`
}

type RollbackRequest struct {
	IncidentID     string `json:"incident_id"`
	Service        string `json:"service"`
	TargetRevision string `json:"target_revision"`
	Reason         string `json:"reason"`
}

type Service struct {
	lumoURL       string
	orgID         string
	apiKey        string
	issuer        string
	resourceURI   string
	triageAgentID string
	deployAgentID string
	corsOrigin    string

	lumoClient  *lumoauth.Client
	httpClient  *http.Client
	guard       *TokenGuard
	revocations *RevocationCache
	sessions    *SessionTracker
	ssfHandler  *SSFHandler

	mu          sync.RWMutex
	deployments map[string]*DeploymentState
	rollbacks   []RollbackRecord
	alerts      []AlertIncident
}

func main() {
	ctx := context.Background()

	lumoURL := strings.TrimRight(envOrDefault("LUMOAUTH_URL", "https://app.lumoauth.dev"), "/")
	orgID := strings.TrimSpace(os.Getenv("LUMOAUTH_ORG_ID"))
	apiKey := strings.TrimSpace(os.Getenv("LUMOAUTH_API_KEY"))
	resourceURI := envOrDefault("REMEDIATION_RESOURCE_URI", "https://remediation.northwind-labs.test/api/rollbacks")
	ssfAudience := envOrDefault("SSF_AUDIENCE", "https://remediation.northwind-labs.test")
	ssfBearer := strings.TrimSpace(os.Getenv("SSF_BEARER_TOKEN"))
	port := envOrDefault("PORT", "8080")
	corsOrigin := envOrDefault("CORS_ALLOWED_ORIGIN", "http://localhost:5173")

	issuer := fmt.Sprintf("%s/orgs/%s/api/v1", lumoURL, orgID)
	jwksURL := issuer + "/.well-known/jwks.json"

	keyCache := jwk.NewCache(ctx)
	if orgID != "" {
		if err := keyCache.Register(jwksURL, jwk.WithMinRefreshInterval(5*time.Minute)); err != nil {
			log.Fatalf("failed to register JWKS cache: %v", err)
		}
	}

	var lumoClient *lumoauth.Client
	if orgID != "" && apiKey != "" {
		client, err := lumoauth.New(
			lumoauth.WithBaseURL(lumoURL),
			lumoauth.WithOrgID(orgID),
			lumoauth.WithAPIKey(apiKey),
		)
		if err != nil {
			log.Fatalf("failed to initialize LumoAuth client: %v", err)
		}
		lumoClient = client
	} else {
		log.Println("WARNING: LUMOAUTH_ORG_ID or LUMOAUTH_API_KEY is unset; Zanzibar checks and Admin API calls will return 503 until configured.")
	}

	revocations := NewRevocationCache()
	sessions := NewSessionTracker()
	guard := NewTokenGuard(issuer, orgID, resourceURI, jwksURL, keyCache, revocations)
	ssfHandler := NewSSFHandler(issuer, jwksURL, ssfAudience, ssfBearer, keyCache, revocations, sessions)

	now := time.Now().UTC()
	svc := &Service{
		lumoURL:       lumoURL,
		orgID:         orgID,
		apiKey:        apiKey,
		issuer:        issuer,
		resourceURI:   resourceURI,
		triageAgentID: strings.TrimSpace(os.Getenv("TRIAGE_AGENT_ID")),
		deployAgentID: strings.TrimSpace(os.Getenv("DEPLOY_AGENT_ID")),
		corsOrigin:    corsOrigin,
		lumoClient:    lumoClient,
		httpClient:    &http.Client{Timeout: 15 * time.Second},
		guard:         guard,
		revocations:   revocations,
		sessions:      sessions,
		ssfHandler:    ssfHandler,
		deployments: map[string]*DeploymentState{
			"checkout-staging": {
				Service:          "checkout-staging",
				Environment:      "staging",
				CurrentRevision:  "v2.14.3",
				PreviousRevision: "v2.14.2",
				ErrorRatePct:     0.2,
				Status:           "healthy",
				LastUpdated:      now,
			},
			"checkout-prod": {
				Service:          "checkout-prod",
				Environment:      "production",
				CurrentRevision:  "v2.14.3",
				PreviousRevision: "v2.14.2",
				ErrorRatePct:     0.1,
				Status:           "healthy",
				LastUpdated:      now,
			},
		},
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", svc.handleHealth)
	mux.HandleFunc("GET /api/deployments", svc.handleListDeployments)
	mux.HandleFunc("POST /api/alerts", svc.handleTriggerAlert)
	mux.HandleFunc("POST /api/rollbacks", svc.handleRollback)
	mux.Handle("POST /ssf/events", ssfHandler)

	// Fleet Console BFF endpoints (authenticated with the signed-in engineer's LumoAuth token)
	mux.HandleFunc("GET /api/fleet/overview", svc.handleFleetOverview)
	mux.HandleFunc("GET /api/fleet/events", svc.handleFleetEvents)
	mux.HandleFunc("POST /api/fleet/agents/{agentId}/suspend", svc.handleSuspendAgent)
	mux.HandleFunc("POST /api/fleet/agents/{agentId}/resume", svc.handleResumeAgent)
	mux.HandleFunc("POST /api/fleet/kill-switch", svc.handleFleetKillSwitch)

	handler := svc.withCORS(mux)
	log.Printf("Atlas Ops remediation service listening on :%s (resource=%s)", port, resourceURI)
	log.Fatal(http.ListenAndServe(":"+port, handler))
}

func (s *Service) handleHealth(w http.ResponseWriter, r *http.Request) {
	missing := []string{}
	if s.orgID == "" {
		missing = append(missing, "LUMOAUTH_ORG_ID")
	}
	if s.apiKey == "" {
		missing = append(missing, "LUMOAUTH_API_KEY")
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":       "ok",
		"service":      "atlas-ops-remediation",
		"org_id":       s.orgID,
		"resource_uri": s.resourceURI,
		"missing_env":  missing,
	})
}

func (s *Service) handleListDeployments(w http.ResponseWriter, r *http.Request) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	list := make([]*DeploymentState, 0, len(s.deployments))
	for _, name := range []string{"checkout-staging", "checkout-prod"} {
		if dep, ok := s.deployments[name]; ok {
			list = append(list, dep)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"deployments": list,
		"rollbacks":   s.rollbacks,
		"alerts":      s.alerts,
	})
}

func (s *Service) handleTriggerAlert(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()
	incident := AlertIncident{
		ID:              fmt.Sprintf("INC-%d", now.Unix()%100000),
		Service:         "checkout",
		Severity:        "critical",
		Summary:         "5xx spike (8.4%) on checkout API after release v2.14.3",
		SuspectRevision: "v2.14.3",
		TargetRevision:  "v2.14.2",
		TriggeredAt:     now,
		Status:          "open",
	}

	s.mu.Lock()
	if stg := s.deployments["checkout-staging"]; stg != nil {
		stg.CurrentRevision = "v2.14.3"
		stg.ErrorRatePct = 8.4
		stg.Status = "degraded"
		stg.LastUpdated = now
	}
	if prod := s.deployments["checkout-prod"]; prod != nil {
		prod.CurrentRevision = "v2.14.3"
		prod.ErrorRatePct = 7.9
		prod.Status = "degraded"
		prod.LastUpdated = now
	}
	s.alerts = append([]AlertIncident{incident}, s.alerts...)
	s.mu.Unlock()

	logTrace("alert.triggered", map[string]any{
		"incident_id":      incident.ID,
		"suspect_revision": incident.SuspectRevision,
		"target_revision":  incident.TargetRevision,
	})
	writeJSON(w, http.StatusCreated, map[string]any{"incident": incident})
}

// handleRollback executes a service rollback after four checks:
// 1. DPoP-bound access token + proof verification (RFC 9449).
// 2. Local CAEP session-revoked cache check (SSF).
// 3. Zanzibar relationship check: agent:<id> is deployer of service:<name>.
// 4. For production services, signed approval JWT verification (CIBA / JIT).
func (s *Service) handleRollback(w http.ResponseWriter, r *http.Request) {
	if s.lumoClient == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error":             "service_unconfigured",
			"error_description": "Set LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY on remediation-service.",
		})
		return
	}

	claims, err := s.guard.VerifyAgentRequest(r)
	if err != nil {
		code := "invalid_token"
		if strings.HasPrefix(err.Error(), "token_revoked:") {
			code = "token_revoked"
		}
		logTrace("rollback.token_rejected", map[string]any{
			"error": code,
			"docs":  "https://docs.lumoauth.dev/oauth/security",
		})
		w.Header().Set("WWW-Authenticate", fmt.Sprintf(`DPoP realm=%q, error=%q`, s.resourceURI, code))
		writeJSON(w, http.StatusUnauthorized, map[string]string{
			"error":             code,
			"error_description": err.Error(),
		})
		return
	}

	s.sessions.Touch(claims.Subject)
	agentID := extractAgentID(claims)

	var req RollbackRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}

	s.mu.RLock()
	dep, exists := s.deployments[req.Service]
	s.mu.RUnlock()
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown_service"})
		return
	}

	// Step 3: Ask LumoAuth Zanzibar whether this agent may deploy this service.
	object := "service:" + req.Service
	subject := "agent:" + agentID
	allowed, err := s.lumoClient.Zanzibar.Check(r.Context(), object, "deployer", subject)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{
			"error":             "zanzibar_check_failed",
			"error_description": err.Error(),
		})
		return
	}
	logTrace("rollback.zanzibar_check", map[string]any{
		"object":   object,
		"relation": "deployer",
		"subject":  subject,
		"allowed":  allowed,
		"docs":     "https://docs.lumoauth.dev/authorization/zanzibar",
	})
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error":             "relationship_denied",
			"error_description": fmt.Sprintf("%s does not hold deployer on %s", subject, object),
			"docs_href":         "https://docs.lumoauth.dev/authorization/zanzibar",
		})
		return
	}

	// Step 4: Production rollbacks also require an engineer's signed approval token.
	var approval *VerifiedApproval
	if dep.Environment == "production" {
		approvalToken := r.Header.Get("X-LumoAuth-Approval-Token")
		verified, err := s.guard.VerifyProductionApproval(r.Context(), approvalToken, agentID, req.Service)
		if err != nil {
			logTrace("rollback.approval_required", map[string]any{
				"service": req.Service,
				"agent":   agentID,
				"reason":  err.Error(),
				"docs":    "https://docs.lumoauth.dev/agents/async-authorization",
			})
			writeJSON(w, http.StatusForbidden, map[string]any{
				"error":             "approval_required",
				"error_description": err.Error(),
				"required_authorization_details": map[string]any{
					"type":       "deployments",
					"actions":    []string{"rollback"},
					"identifier": req.Service,
				},
				"docs_href": "https://docs.lumoauth.dev/agents/async-authorization",
			})
			return
		}
		approval = verified
	}

	targetRev := req.TargetRevision
	if targetRev == "" {
		targetRev = dep.PreviousRevision
	}

	now := time.Now().UTC()
	s.mu.Lock()
	fromRev := dep.CurrentRevision
	dep.CurrentRevision = targetRev
	dep.ErrorRatePct = 0.1
	dep.Status = "healthy"
	dep.LastUpdated = now

	record := RollbackRecord{
		ID:           fmt.Sprintf("rbk_%d", now.UnixNano()%1_000_000),
		IncidentID:   req.IncidentID,
		Service:      dep.Service,
		Environment:  dep.Environment,
		FromRevision: fromRev,
		ToRevision:   targetRev,
		AgentID:      agentID,
		DPoPKeyJKT:   claims.Confirmation.JKT,
		ExecutedAt:   now,
	}
	if approval != nil {
		record.ApprovedBy = approval.Subject
		record.ApprovalReqID = approval.RequestID
	}
	s.rollbacks = append([]RollbackRecord{record}, s.rollbacks...)
	for i := range s.alerts {
		if s.alerts[i].ID == req.IncidentID && dep.Environment == "production" {
			s.alerts[i].Status = "resolved"
		}
	}
	s.mu.Unlock()

	logTrace("rollback.executed", map[string]any{
		"rollback_id":  record.ID,
		"service":      record.Service,
		"environment":  record.Environment,
		"to_revision":  record.ToRevision,
		"agent_id":     record.AgentID,
		"dpop_jkt":     record.DPoPKeyJKT,
		"approved_by":  record.ApprovedBy,
		"docs":         "https://docs.lumoauth.dev/oauth/security",
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"rollback":   record,
		"deployment": dep,
		"verified_claims": map[string]any{
			"sub":     claims.Subject,
			"aud":     claims.Audience,
			"cnf_jkt": claims.Confirmation.JKT,
			"scope":   claims.Scope,
		},
	})
}

func (s *Service) handleFleetOverview(w http.ResponseWriter, r *http.Request) {
	if _, err := s.guard.VerifyOperatorBearer(r.Context(), r.Header.Get("Authorization")); err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "error_description": err.Error()})
		return
	}

	agents, adminStatus, err := s.fetchFleetAgents(r.Context())
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"error":             "lumoauth_admin_error",
			"error_description": err.Error(),
			"upstream_status":   adminStatus,
		})
		return
	}

	events, revoked := s.revocations.Snapshot()
	s.mu.RLock()
	deployments := []*DeploymentState{s.deployments["checkout-staging"], s.deployments["checkout-prod"]}
	rollbacks := append([]RollbackRecord(nil), s.rollbacks...)
	alerts := append([]AlertIncident(nil), s.alerts...)
	s.mu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"agents":          agents,
		"deployments":     deployments,
		"rollbacks":       rollbacks,
		"alerts":          alerts,
		"caep_events":     events,
		"revoked_cache":   revoked,
		"upstream_status": adminStatus,
	})
}

func (s *Service) handleFleetEvents(w http.ResponseWriter, r *http.Request) {
	if _, err := s.guard.VerifyOperatorBearer(r.Context(), r.Header.Get("Authorization")); err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "error_description": err.Error()})
		return
	}
	events, revoked := s.revocations.Snapshot()
	s.mu.RLock()
	rollbacks := append([]RollbackRecord(nil), s.rollbacks...)
	s.mu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"caep_events":   events,
		"revoked_cache": revoked,
		"rollbacks":     rollbacks,
	})
}

func (s *Service) handleSuspendAgent(w http.ResponseWriter, r *http.Request) {
	if _, err := s.guard.VerifyOperatorBearer(r.Context(), r.Header.Get("Authorization")); err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "error_description": err.Error()})
		return
	}
	agentID := r.PathValue("agentId")
	status, body, err := s.adminRequest(r.Context(), http.MethodPost, "/admin/agents/"+agentID+"/disable", nil)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "admin_request_failed", "error_description": err.Error()})
		return
	}
	writeJSON(w, status, map[string]any{
		"agent_id":        agentID,
		"action":          "suspended",
		"upstream_status": status,
		"response":        body,
	})
}

func (s *Service) handleResumeAgent(w http.ResponseWriter, r *http.Request) {
	if _, err := s.guard.VerifyOperatorBearer(r.Context(), r.Header.Get("Authorization")); err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "error_description": err.Error()})
		return
	}
	agentID := r.PathValue("agentId")
	status, body, err := s.adminRequest(r.Context(), http.MethodPost, "/admin/agents/"+agentID+"/enable", nil)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "admin_request_failed", "error_description": err.Error()})
		return
	}
	if status < 400 {
		s.revocations.Clear("agent_" + agentID)
	}
	writeJSON(w, status, map[string]any{
		"agent_id":        agentID,
		"action":          "resumed",
		"upstream_status": status,
		"response":        body,
	})
}

func (s *Service) handleFleetKillSwitch(w http.ResponseWriter, r *http.Request) {
	if _, err := s.guard.VerifyOperatorBearer(r.Context(), r.Header.Get("Authorization")); err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "error_description": err.Error()})
		return
	}

	targetIDs := []string{}
	if s.triageAgentID != "" {
		targetIDs = append(targetIDs, s.triageAgentID)
	}
	if s.deployAgentID != "" {
		targetIDs = append(targetIDs, s.deployAgentID)
	}
	if len(targetIDs) == 0 {
		agents, _, err := s.fetchFleetAgents(r.Context())
		if err == nil {
			for _, a := range agents {
				if id, ok := a["agentId"].(string); ok && id != "" {
					targetIDs = append(targetIDs, id)
				}
			}
		}
	}

	results := make([]map[string]any, 0, len(targetIDs))
	for _, agentID := range targetIDs {
		status, _, err := s.adminRequest(r.Context(), http.MethodPost, "/admin/agents/"+agentID+"/disable", nil)
		entry := map[string]any{"agent_id": agentID, "status": status}
		if err != nil {
			entry["error"] = err.Error()
		}
		results = append(results, entry)
	}

	logTrace("fleet.kill_switch", map[string]any{
		"agents_suspended": targetIDs,
		"docs":             "https://docs.lumoauth.dev/agents/governance",
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"suspended": results,
	})
}

func (s *Service) fetchFleetAgents(ctx context.Context) ([]map[string]any, int, error) {
	status, payload, err := s.adminRequest(ctx, http.MethodGet, "/admin/agents?limit=100", nil)
	if err != nil {
		return nil, status, err
	}
	if status >= 400 {
		return nil, status, fmt.Errorf("GET /admin/agents returned %d", status)
	}
	dataRaw, _ := payload["data"].([]any)
	fleet := make([]map[string]any, 0, len(dataRaw))
	for _, item := range dataRaw {
		agent, ok := item.(map[string]any)
		if !ok {
			continue
		}
		id, _ := agent["agentId"].(string)
		name, _ := agent["name"].(string)
		if id == s.triageAgentID || id == s.deployAgentID || strings.HasPrefix(name, "Atlas ") {
			fleet = append(fleet, agent)
		}
	}
	return fleet, status, nil
}

func (s *Service) adminRequest(ctx context.Context, method, path string, payload any) (int, map[string]any, error) {
	if s.orgID == "" || s.apiKey == "" {
		return http.StatusServiceUnavailable, nil, fmt.Errorf("LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY are required")
	}
	var bodyReader io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return 0, nil, err
		}
		bodyReader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, s.issuer+path, bodyReader)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("X-API-Key", s.apiKey)
	req.Header.Set("Accept", "application/json")
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()

	var parsed map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&parsed)
	return resp.StatusCode, parsed, nil
}

func (s *Service) withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", s.corsOrigin)
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, DPoP, X-LumoAuth-Approval-Token")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func logTrace(event string, fields map[string]any) {
	fields["event"] = event
	fields["timestamp"] = time.Now().UTC().Format(time.RFC3339)
	line, _ := json.Marshal(fields)
	log.Println(string(line))
}

func envOrDefault(key, fallback string) string {
	if val := strings.TrimSpace(os.Getenv(key)); val != "" {
		return val
	}
	return fallback
}
