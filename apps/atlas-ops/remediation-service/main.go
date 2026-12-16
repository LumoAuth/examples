// Command remediation-service rolls back deployments for the Atlas Ops agents.
//
// It holds no session. Each request carries a LumoAuth access token, and each
// rollback passes four checks: the DPoP-bound token of the agent, the list of
// revoked agents, the relationship "deployer" on the service, and, for
// production, the approval of a person.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/lestrrat-go/jwx/v2/jwk"
	lumoauth "github.com/lumoauth/lumo-auth-go"
)

type Deployment struct {
	Service          string    `json:"service"`
	Environment      string    `json:"environment"`
	CurrentRevision  string    `json:"current_revision"`
	PreviousRevision string    `json:"previous_revision"`
	ErrorRatePct     float64   `json:"error_rate_pct"`
	Status           string    `json:"status"`
	LastUpdated      time.Time `json:"last_updated"`
}

type Rollback struct {
	ID                string    `json:"id"`
	IncidentID        string    `json:"incident_id"`
	Service           string    `json:"service"`
	Environment       string    `json:"environment"`
	FromRevision      string    `json:"from_revision"`
	ToRevision        string    `json:"to_revision"`
	AgentID           string    `json:"agent_id"`
	DPoPThumbprint    string    `json:"dpop_thumbprint"`
	ApprovedBy        string    `json:"approved_by,omitempty"`
	ApprovalRequestID string    `json:"approval_request_id,omitempty"`
	ExecutedAt        time.Time `json:"executed_at"`
}

type Alert struct {
	ID              string    `json:"id"`
	Service         string    `json:"service"`
	Severity        string    `json:"severity"`
	Summary         string    `json:"summary"`
	SuspectRevision string    `json:"suspect_revision"`
	TargetRevision  string    `json:"target_revision"`
	TriggeredAt     time.Time `json:"triggered_at"`
	Status          string    `json:"status"`
}

type Service struct {
	issuer      string
	resourceURI string
	apiKey      string
	fleet       []string // the IDs of the two agents
	corsOrigin  string

	lumo        *lumoauth.Client
	httpClient  *http.Client
	guard       *TokenGuard
	revocations *RevocationCache

	mu          sync.Mutex
	deployments map[string]Deployment
	rollbacks   []Rollback
	alerts      []Alert
}

// The services that the sample data knows, in the order of the console.
var serviceNames = []string{"checkout-staging", "checkout-prod"}

func main() {
	lumoURL := strings.TrimRight(env("LUMOAUTH_URL", "https://app.lumoauth.dev"), "/")
	orgID := env("LUMOAUTH_ORG_ID", "")
	apiKey := env("LUMOAUTH_API_KEY", "")
	triageAgentID := env("TRIAGE_AGENT_ID", "")
	deployAgentID := env("DEPLOY_AGENT_ID", "")
	consoleClientID := env("CONSOLE_CLIENT_ID", "")
	resourceURI := env("REMEDIATION_RESOURCE_URI", "https://remediation.northwind-labs.example.com")

	for name, value := range map[string]string{
		"LUMOAUTH_ORG_ID": orgID, "LUMOAUTH_API_KEY": apiKey, "TRIAGE_AGENT_ID": triageAgentID,
		"DEPLOY_AGENT_ID": deployAgentID, "CONSOLE_CLIENT_ID": consoleClientID,
	} {
		if value == "" {
			log.Fatalf("%s is not set. Run `npm run seed` and copy its values to .env.", name)
		}
	}

	issuer := fmt.Sprintf("%s/orgs/%s/api/v1", lumoURL, orgID)
	jwksURL := issuer + "/.well-known/jwks.json"
	client, err := lumoauth.New(lumoauth.WithBaseURL(lumoURL), lumoauth.WithOrgID(orgID), lumoauth.WithAPIKey(apiKey))
	if err != nil {
		log.Fatalf("could not create the LumoAuth client: %v", err)
	}
	keys := jwk.NewCache(context.Background())
	if err := keys.Register(jwksURL, jwk.WithMinRefreshInterval(5*time.Minute)); err != nil {
		log.Fatalf("could not register the key set: %v", err)
	}

	revocations := NewRevocationCache()
	now := time.Now().UTC()
	svc := &Service{
		issuer:      issuer,
		resourceURI: resourceURI,
		apiKey:      apiKey,
		fleet:       []string{triageAgentID, deployAgentID},
		corsOrigin:  env("CORS_ALLOWED_ORIGIN", "http://localhost:5173"),
		lumo:        client,
		httpClient:  &http.Client{Timeout: 15 * time.Second},
		revocations: revocations,
		guard: &TokenGuard{
			issuer:          issuer,
			resourceURI:     resourceURI,
			consoleClientID: consoleClientID,
			lumo:            client,
			replayCache:     lumoauth.NewMemoryReplayCache(),
			revocations:     revocations,
		},
		deployments: map[string]Deployment{
			"checkout-staging": {Service: "checkout-staging", Environment: "staging", CurrentRevision: "v2.14.3", PreviousRevision: "v2.14.2", ErrorRatePct: 0.2, Status: "healthy", LastUpdated: now},
			"checkout-prod":    {Service: "checkout-prod", Environment: "production", CurrentRevision: "v2.14.3", PreviousRevision: "v2.14.2", ErrorRatePct: 0.1, Status: "healthy", LastUpdated: now},
		},
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "atlas-ops-remediation"})
	})
	// For LumoAuth: security events.
	mux.Handle("POST /ssf/events", &SSFHandler{
		issuer:      issuer,
		jwksURL:     jwksURL,
		audience:    env("SSF_AUDIENCE", resourceURI),
		bearer:      env("SSF_BEARER_TOKEN", ""),
		keys:        keys,
		revocations: revocations,
	})
	// For the agents: DPoP-bound access tokens.
	mux.HandleFunc("GET /api/deployments", svc.handleDeployments)
	mux.HandleFunc("POST /api/rollbacks", svc.handleRollback)
	// For the Fleet Console: the access token of the person who is signed in.
	mux.HandleFunc("GET /api/fleet/overview", svc.operator(svc.handleOverview))
	mux.HandleFunc("POST /api/fleet/alerts", svc.operator(svc.handleTriggerAlert))
	mux.HandleFunc("POST /api/fleet/agents/{agentId}/suspend", svc.operator(svc.handleAgentStatus("disable")))
	mux.HandleFunc("POST /api/fleet/agents/{agentId}/resume", svc.operator(svc.handleAgentStatus("enable")))
	mux.HandleFunc("POST /api/fleet/kill-switch", svc.operator(svc.handleKillSwitch))

	server := &http.Server{
		Addr:              ":" + env("PORT", "8080"),
		Handler:           svc.withCORS(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("remediation service on %s for %s", server.Addr, resourceURI)
	log.Fatal(server.ListenAndServe())
}

// handleDeployments gives an agent the state that it triages.
func (s *Service) handleDeployments(w http.ResponseWriter, r *http.Request) {
	if _, err := s.guard.VerifyAgent(r, "deployments:read"); err != nil {
		s.refuseAgent(w, "deployments.read", err)
		return
	}
	deployments, _, alerts := s.state()
	writeJSON(w, http.StatusOK, map[string]any{"deployments": deployments, "alerts": alerts})
}

func (s *Service) handleRollback(w http.ResponseWriter, r *http.Request) {
	// Checks 1 and 2: the DPoP-bound token, and the list of revoked agents.
	claims, err := s.guard.VerifyAgent(r, "deployments:rollback")
	if err != nil {
		s.refuseAgent(w, "rollback", err)
		return
	}
	agentID := agentIDOf(claims)

	var req struct {
		IncidentID     string `json:"incident_id"`
		Service        string `json:"service"`
		TargetRevision string `json:"target_revision"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "the body is not JSON")
		return
	}
	s.mu.Lock()
	current, exists := s.deployments[req.Service]
	s.mu.Unlock()
	if !exists {
		writeError(w, http.StatusNotFound, "unknown_service", "no such service")
		return
	}
	if req.TargetRevision != current.PreviousRevision {
		writeError(w, http.StatusConflict, "unknown_revision", "a rollback goes to the previous revision, "+current.PreviousRevision)
		return
	}

	// Check 3: may this agent deploy this service?
	object, subject := "service:"+req.Service, "agent:"+agentID
	allowed, err := s.lumo.Zanzibar.Check(r.Context(), object, "deployer", subject)
	if err != nil {
		writeError(w, http.StatusBadGateway, "relationship_check_failed", err.Error())
		return
	}
	logTrace("rollback.relationship", map[string]any{
		"object": object, "relation": "deployer", "subject": subject, "allowed": allowed,
		"docs": "https://docs.lumoauth.dev/authorization/zanzibar",
	})
	if !allowed {
		writeError(w, http.StatusForbidden, "relationship_denied", fmt.Sprintf("%s is not a deployer of %s", subject, object))
		return
	}

	// Check 4: production needs the approval of a person.
	var approval *lumoauth.JitTokenClaims
	if current.Environment == "production" {
		approval, err = s.guard.VerifyApproval(r.Context(), r.Header.Get("X-LumoAuth-Approval-Token"), claims, req.Service)
		if err != nil {
			logTrace("rollback.approval", map[string]any{
				"service": req.Service, "agent": agentID, "refused": err.Error(),
				"docs": "https://docs.lumoauth.dev/agents/jit",
			})
			writeError(w, http.StatusForbidden, "approval_required", err.Error())
			return
		}
	}

	record := Rollback{
		ID:             newID("rbk_"),
		IncidentID:     req.IncidentID,
		Service:        current.Service,
		Environment:    current.Environment,
		ToRevision:     req.TargetRevision,
		AgentID:        agentID,
		DPoPThumbprint: claims.Confirmation.JKT,
		ExecutedAt:     time.Now().UTC(),
	}
	if approval != nil {
		record.ApprovedBy = approval.Subject
		record.ApprovalRequestID = approval.RequestID
	}
	s.mu.Lock()
	// A real service would call its deployment system here.
	dep := s.deployments[req.Service]
	record.FromRevision = dep.CurrentRevision
	dep.CurrentRevision, dep.ErrorRatePct, dep.Status, dep.LastUpdated = req.TargetRevision, 0.1, "healthy", record.ExecutedAt
	s.deployments[req.Service] = dep
	s.rollbacks = append([]Rollback{record}, s.rollbacks...)
	for i := range s.alerts {
		if s.alerts[i].ID == req.IncidentID && dep.Environment == "production" {
			s.alerts[i].Status = "resolved"
		}
	}
	s.mu.Unlock()

	logTrace("rollback.executed", map[string]any{
		"rollback": record.ID, "incident": record.IncidentID, "service": record.Service, "to": record.ToRevision,
		"agent": agentID, "dpop_thumbprint": record.DPoPThumbprint, "approved_by": record.ApprovedBy,
		"docs": "https://docs.lumoauth.dev/oauth/security",
	})
	writeJSON(w, http.StatusOK, map[string]any{"rollback": record, "deployment": dep})
}

func (s *Service) handleOverview(w http.ResponseWriter, r *http.Request, _ string) {
	agents := make([]map[string]any, 0, len(s.fleet))
	for _, id := range s.fleet {
		status, body, err := s.admin(r.Context(), http.MethodGet, "/admin/agents/"+id)
		if err != nil || status != http.StatusOK {
			writeError(w, http.StatusBadGateway, "lumoauth_admin_error", fmt.Sprintf("GET /admin/agents/%s answered %d", id, status))
			return
		}
		if agent, ok := body["data"].(map[string]any); ok {
			agents = append(agents, agent)
		}
	}
	events, revoked := s.revocations.Snapshot()
	deployments, rollbacks, alerts := s.state()
	writeJSON(w, http.StatusOK, map[string]any{
		"agents": agents, "deployments": deployments, "rollbacks": rollbacks, "alerts": alerts,
		"caep_events": events, "revoked": revoked,
	})
}

// handleTriggerAlert simulates the monitoring system at three in the morning.
func (s *Service) handleTriggerAlert(w http.ResponseWriter, _ *http.Request, operatorID string) {
	now := time.Now().UTC()
	alert := Alert{
		ID:              newID("INC-"),
		Service:         "checkout",
		Severity:        "critical",
		Summary:         "8.4% of checkout requests fail since release v2.14.3",
		SuspectRevision: "v2.14.3",
		TargetRevision:  "v2.14.2",
		TriggeredAt:     now,
		Status:          "open",
	}
	s.mu.Lock()
	for name, errorRate := range map[string]float64{"checkout-staging": 8.4, "checkout-prod": 7.9} {
		dep := s.deployments[name]
		dep.CurrentRevision, dep.ErrorRatePct, dep.Status, dep.LastUpdated = alert.SuspectRevision, errorRate, "degraded", now
		s.deployments[name] = dep
	}
	s.alerts = append([]Alert{alert}, s.alerts...)
	s.mu.Unlock()
	logTrace("alert.opened", map[string]any{"incident": alert.ID, "operator": operatorID})
	writeJSON(w, http.StatusCreated, map[string]any{"alert": alert})
}

// handleAgentStatus suspends ("disable") or resumes ("enable") one agent of the fleet.
func (s *Service) handleAgentStatus(action string) func(http.ResponseWriter, *http.Request, string) {
	return func(w http.ResponseWriter, r *http.Request, operatorID string) {
		agentID := r.PathValue("agentId")
		if !slices.Contains(s.fleet, agentID) {
			writeError(w, http.StatusNotFound, "unknown_agent", "this agent is not in the fleet")
			return
		}
		status, _, err := s.admin(r.Context(), http.MethodPost, "/admin/agents/"+agentID+"/"+action)
		if err != nil || status >= 400 {
			writeError(w, http.StatusBadGateway, "lumoauth_admin_error", fmt.Sprintf("LumoAuth answered %d", status))
			return
		}
		logTrace("fleet."+action, map[string]any{"agent": agentID, "operator": operatorID})
		writeJSON(w, http.StatusOK, map[string]string{"agent_id": agentID, "action": action})
	}
}

// handleKillSwitch suspends every agent of the fleet. It goes on when one
// agent cannot be suspended, and reports that agent.
func (s *Service) handleKillSwitch(w http.ResponseWriter, r *http.Request, operatorID string) {
	suspended, failed := []string{}, []string{}
	for _, agentID := range s.fleet {
		status, _, err := s.admin(r.Context(), http.MethodPost, "/admin/agents/"+agentID+"/disable")
		if err != nil || status >= 400 {
			failed = append(failed, agentID)
			continue
		}
		suspended = append(suspended, agentID)
	}
	logTrace("fleet.kill_switch", map[string]any{
		"suspended": suspended, "failed": failed, "operator": operatorID,
		"docs": "https://docs.lumoauth.dev/agents/governance",
	})
	status := http.StatusOK
	if len(failed) > 0 {
		status = http.StatusBadGateway
	}
	writeJSON(w, status, map[string]any{"suspended": suspended, "failed": failed})
}

// operator lets only a person through who may operate the fleet.
func (s *Service) operator(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, err := s.guard.VerifyOperator(r)
		if err != nil {
			var refused *authError
			errors.As(err, &refused)
			writeError(w, refused.status, refused.code, refused.message)
			return
		}
		next(w, r, userID)
	}
}

func (s *Service) refuseAgent(w http.ResponseWriter, action string, err error) {
	var refused *authError
	errors.As(err, &refused)
	logTrace(action+".refused", map[string]any{
		"status": refused.status, "error": refused.code, "reason": refused.message,
		"docs": "https://docs.lumoauth.dev/oauth/security",
	})
	if refused.status == http.StatusUnauthorized {
		w.Header().Set("WWW-Authenticate", `DPoP error="invalid_token"`)
	}
	writeError(w, refused.status, refused.code, refused.message)
}

func (s *Service) state() ([]Deployment, []Rollback, []Alert) {
	s.mu.Lock()
	defer s.mu.Unlock()
	deployments := make([]Deployment, 0, len(serviceNames))
	for _, name := range serviceNames {
		deployments = append(deployments, s.deployments[name])
	}
	return deployments, append([]Rollback{}, s.rollbacks...), append([]Alert{}, s.alerts...)
}

// admin calls the LumoAuth Admin API with the API key of this service.
func (s *Service) admin(ctx context.Context, method, path string) (int, map[string]any, error) {
	req, err := http.NewRequestWithContext(ctx, method, s.issuer+path, bytes.NewReader(nil))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("X-API-Key", s.apiKey)
	req.Header.Set("Accept", "application/json")
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	var body map[string]any
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body)
	return resp.StatusCode, body, nil
}

func (s *Service) withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") == s.corsOrigin {
			w.Header().Set("Access-Control-Allow-Origin", s.corsOrigin)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST")
		}
		w.Header().Add("Vary", "Origin")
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

func writeError(w http.ResponseWriter, status int, code, description string) {
	writeJSON(w, status, map[string]string{"error": code, "error_description": description})
}

// logTrace writes one line of JSON for each step. It never contains a token.
func logTrace(event string, fields map[string]any) {
	fields["event"] = event
	line, _ := json.Marshal(fields)
	log.Println(string(line))
}

func newID(prefix string) string {
	raw := make([]byte, 4)
	_, _ = rand.Read(raw)
	return prefix + hex.EncodeToString(raw)
}

func env(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}
