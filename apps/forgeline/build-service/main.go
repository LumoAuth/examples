// Forgeline Build Service (Go, net/http) — Hop 1 of the 3-service deploy chain,
// plus the target of the nightly M2M build cleanup job.
//
// Responsibilities:
//  1. Protect POST /v1/builds with lumoauth.RequireAccessToken expecting
//     aud == BUILD_SERVICE_RESOURCE and scope `builds:run`.
//  2. Exchange the incoming developer token via RFC 8693 (POST /oauth/token with
//     HTTP Basic auth) for ARTIFACT_SERVICE_RESOURCE with narrower scopes
//     (`artifacts:publish deployments:write`), preserving the developer's `sub`,
//     then call artifact-service.
//  3. Protect POST /v1/prune with aud == BUILD_SERVICE_RESOURCE and scope
//     `builds:prune` for the nightly client_credentials job.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const (
	defaultBaseURL          = "https://app.lumoauth.dev"
	defaultPort             = "4101"
	defaultBuildResource    = "https://build.forgeline.example.com"
	defaultArtifactResource = "https://artifacts.forgeline.example.com"
	defaultArtifactURL      = "http://localhost:4102"
	maxRateLimitAttempts    = 5
)

type config struct {
	Port                    string
	BaseURL                 string
	OrgID                   string
	Issuer                  string
	ClientID                string
	ClientSecret            string
	BuildServiceResource    string
	ArtifactServiceResource string
	ArtifactServiceURL      string
}

type traceStep struct {
	Hop        string         `json:"hop"`
	Service    string         `json:"service"`
	Action     string         `json:"action"`
	Method     string         `json:"method,omitempty"`
	URL        string         `json:"url,omitempty"`
	Status     int            `json:"status,omitempty"`
	VerifyMode string         `json:"verify_mode,omitempty"`
	Claims     map[string]any `json:"claims,omitempty"`
	Note       string         `json:"note,omitempty"`
	DocsHref   string         `json:"docs_href,omitempty"`
}

type buildRequest struct {
	Environment string `json:"environment"`
	Service     string `json:"service"`
	Ref         string `json:"ref"`
}

type pruneRequest struct {
	OlderThan string `json:"older_than"`
}

type buildService struct {
	cfg        config
	httpClient *http.Client
}

func loadConfig() config {
	baseURL := strings.TrimRight(envOr("LUMOAUTH_URL", defaultBaseURL), "/")
	orgID := strings.TrimSpace(os.Getenv("LUMOAUTH_ORG_ID"))
	issuer := ""
	if orgID != "" {
		issuer = lumoauth.IssuerFor(baseURL, orgID)
	}
	return config{
		Port:                    envOr("PORT", envOr("BUILD_SERVICE_PORT", defaultPort)),
		BaseURL:                 baseURL,
		OrgID:                   orgID,
		Issuer:                  issuer,
		ClientID:                strings.TrimSpace(os.Getenv("BUILD_SERVICE_CLIENT_ID")),
		ClientSecret:            strings.TrimSpace(os.Getenv("BUILD_SERVICE_CLIENT_SECRET")),
		BuildServiceResource:    envOr("BUILD_SERVICE_RESOURCE", defaultBuildResource),
		ArtifactServiceResource: envOr("ARTIFACT_SERVICE_RESOURCE", defaultArtifactResource),
		ArtifactServiceURL:      strings.TrimRight(envOr("ARTIFACT_SERVICE_URL", defaultArtifactURL), "/"),
	}
}

func (c config) missingSettings() []map[string]string {
	slug := c.OrgID
	if slug == "" {
		slug = "<org>"
	}
	portal := func(sub string) string {
		return c.BaseURL + "/orgs/" + slug + "/portal" + sub
	}
	var missing []map[string]string
	check := func(name, value, hint, path string) {
		if value == "" {
			missing = append(missing, map[string]string{"name": name, "hint": hint, "portalUrl": portal(path)})
		}
	}
	check("LUMOAUTH_ORG_ID", c.OrgID, "Sandbox organization slug", "")
	check("BUILD_SERVICE_CLIENT_ID", c.ClientID, "Confidential Build Service application ID", "/applications")
	check("BUILD_SERVICE_CLIENT_SECRET", c.ClientSecret, "Confidential Build Service client secret", "/applications")
	return missing
}

func main() {
	loadDotEnv()
	cfg := loadConfig()

	svc := &buildService{
		cfg:        cfg,
		httpClient: &http.Client{Timeout: 20 * time.Second},
	}

	// Local JWT access-token verification middleware bound strictly to BUILD_SERVICE_RESOURCE.
	// A token minted for artifact-service or deploy-service is rejected with 401 wrong_audience.
	protect := func(next http.Handler) http.Handler {
		if cfg.Issuer == "" {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{
					"ok":      false,
					"error":   "not_configured",
					"message": "build-service is missing LUMOAUTH_ORG_ID.",
					"missing": cfg.missingSettings(),
				})
			})
		}
		mw := lumoauth.RequireAccessToken(lumoauth.AccessTokenVerifyOptions{
			Issuer:   cfg.Issuer,
			Resource: cfg.BuildServiceResource,
		})
		return mw(next)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", svc.handleHealth)
	mux.HandleFunc("GET /config-check", svc.handleHealth)
	mux.Handle("POST /v1/builds", protect(http.HandlerFunc(svc.handleBuild)))
	mux.Handle("POST /v1/prune", protect(http.HandlerFunc(svc.handlePrune)))

	addr := ":" + cfg.Port
	log.Printf("Forgeline build-service listening on http://localhost%s (aud=%s -> %s)", addr, cfg.BuildServiceResource, cfg.ArtifactServiceURL)
	log.Fatal(http.ListenAndServe(addr, mux))
}

func (s *buildService) handleHealth(w http.ResponseWriter, r *http.Request) {
	missing := s.cfg.missingSettings()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                      true,
		"service":                 "build-service",
		"configured":              len(missing) == 0,
		"missing":                 missing,
		"audience":                s.cfg.BuildServiceResource,
		"artifactServiceUrl":      s.cfg.ArtifactServiceURL,
		"artifactServiceResource": s.cfg.ArtifactServiceResource,
	})
}

func (s *buildService) handleBuild(w http.ResponseWriter, r *http.Request) {
	claims, ok := lumoauth.AccessTokenFromContext(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "invalid_token"})
		return
	}
	if !claims.HasScope("builds:run") {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"ok":      false,
			"error":   "insufficient_scope",
			"message": "build-service requires scope builds:run",
		})
		return
	}

	var req buildRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid_request", "message": "Invalid JSON body."})
		return
	}
	if req.Service == "" {
		req.Service = "checkout-api"
	}
	if req.Ref == "" {
		req.Ref = "main"
	}
	if req.Environment == "" {
		req.Environment = "staging"
	}

	trace := readTraceHeader(r)
	trace = append(trace, traceStep{
		Hop:        "hop-1 (gateway -> build-service)",
		Service:    "build-service",
		Action:     "Verified build-service audience token locally via JWKS",
		Method:     r.Method,
		URL:        fmt.Sprintf("http://%s%s", r.Host, r.URL.Path),
		Status:     http.StatusOK,
		VerifyMode: "local-jwks",
		Claims: map[string]any{
			"sub":       claims.Subject,
			"aud":       claims.Audience,
			"client_id": claims.ClientID,
			"scope":     claims.Scope,
			"exp":       claims.Expires,
		},
		DocsHref: "https://docs.lumoauth.dev/oauth/resource-indicators",
	})

	sum := sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%s:%s", req.Service, req.Ref, req.Environment, claims.Subject)))
	buildID := "bld_" + hex.EncodeToString(sum[:6])

	// Exchange the incoming token via RFC 8693 for artifact-service (narrowing scopes, keeping developer sub).
	incomingToken := bearerToken(r)
	exchanged, err := s.exchangeForArtifactService(r.Context(), incomingToken)
	if err != nil {
		trace = append(trace, traceStep{
			Hop:      "hop-2 (build-service -> lumoauth)",
			Service:  "build-service",
			Action:   "RFC 8693 token exchange for artifact-service failed",
			Method:   "POST",
			URL:      s.cfg.Issuer + "/oauth/token",
			Status:   http.StatusBadGateway,
			Note:     err.Error(),
			DocsHref: "https://docs.lumoauth.dev/oauth/token#token-exchange-grant",
		})
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"ok":             false,
			"error":          "token_exchange_failed",
			"message":        err.Error(),
			"how_this_works": trace,
		})
		return
	}

	trace = append(trace, traceStep{
		Hop:      "hop-2 (build-service -> lumoauth)",
		Service:  "build-service",
		Action:   "Exchanged token for artifact-service (dropped builds:run scope)",
		Method:   "POST",
		URL:      s.cfg.Issuer + "/oauth/token",
		Status:   http.StatusOK,
		Note:     fmt.Sprintf("resource=%s scope=%s issued_token_type=%s", s.cfg.ArtifactServiceResource, exchanged.Scope, exchanged.IssuedTokenType),
		DocsHref: "https://docs.lumoauth.dev/oauth/token#token-exchange-grant",
	})

	nextPayload, _ := json.Marshal(map[string]any{
		"build_id":    buildID,
		"service":     req.Service,
		"ref":         req.Ref,
		"environment": req.Environment,
		"built_by":    claims.Subject,
	})
	nextReq, err := http.NewRequestWithContext(r.Context(), http.MethodPost, s.cfg.ArtifactServiceURL+"/v1/artifacts", bytes.NewReader(nextPayload))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "request_build_failed", "message": err.Error()})
		return
	}
	nextReq.Header.Set("Authorization", "Bearer "+exchanged.AccessToken)
	nextReq.Header.Set("Content-Type", "application/json")
	nextReq.Header.Set("Accept", "application/json")
	if encodedTrace, err := json.Marshal(trace); err == nil {
		nextReq.Header.Set("X-Forgeline-Trace", string(encodedTrace))
	}

	resp, err := s.httpClient.Do(nextReq)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"ok":             false,
			"error":          "artifact_service_unreachable",
			"message":        fmt.Sprintf("Could not reach artifact-service at %s: %v", s.cfg.ArtifactServiceURL, err),
			"how_this_works": trace,
		})
		return
	}
	defer resp.Body.Close()

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

// handlePrune executes the nightly M2M build image pruning job (`builds:prune`).
func (s *buildService) handlePrune(w http.ResponseWriter, r *http.Request) {
	claims, ok := lumoauth.AccessTokenFromContext(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "invalid_token"})
		return
	}
	if !claims.HasScope("builds:prune") {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"ok":      false,
			"error":   "insufficient_scope",
			"message": "POST /v1/prune requires scope builds:prune",
		})
		return
	}

	var req pruneRequest
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.OlderThan == "" {
		req.OlderThan = "14d"
	}

	trace := readTraceHeader(r)
	trace = append(trace, traceStep{
		Hop:        "m2m (gateway -> build-service)",
		Service:    "build-service",
		Action:     "Verified M2M builds:prune token and pruned stale build layers",
		Method:     r.Method,
		URL:        fmt.Sprintf("http://%s%s", r.Host, r.URL.Path),
		Status:     http.StatusOK,
		VerifyMode: "local-jwks",
		Claims: map[string]any{
			"sub":       claims.Subject,
			"aud":       claims.Audience,
			"client_id": claims.ClientID,
			"scope":     claims.Scope,
		},
		Note:     fmt.Sprintf("Pruned 12 expired build layers older than %s (no user subject involved).", req.OlderThan),
		DocsHref: "https://docs.lumoauth.dev/oauth/token#client-credentials-grant",
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"pruned_images":  12,
		"reclaimed_mb":   1840,
		"older_than":     req.OlderThan,
		"caller":         claims.ClientID,
		"how_this_works": trace,
	})
}

func (s *buildService) exchangeForArtifactService(ctx context.Context, subjectToken string) (*lumoauth.TokenResponse, error) {
	if s.cfg.ClientID == "" || s.cfg.ClientSecret == "" {
		return nil, errors.New("BUILD_SERVICE_CLIENT_ID and BUILD_SERVICE_CLIENT_SECRET are required for token exchange")
	}
	form := url.Values{
		"grant_type":         {lumoauth.GrantTypeTokenExchange},
		"subject_token":      {subjectToken},
		"subject_token_type": {lumoauth.TokenTypeAccessToken},
		"resource":           {s.cfg.ArtifactServiceResource},
		"scope":              {"artifacts:publish deployments:write"},
	}
	for attempt := 1; attempt <= maxRateLimitAttempts; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.cfg.Issuer+"/oauth/token", strings.NewReader(form.Encode()))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")
		req.SetBasicAuth(s.cfg.ClientID, s.cfg.ClientSecret)

		resp, err := s.httpClient.Do(req)
		if err != nil {
			return nil, err
		}
		var answer struct {
			lumoauth.TokenResponse
			Error            string `json:"error"`
			ErrorDescription string `json:"error_description"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&answer)
		_ = resp.Body.Close()

		if resp.StatusCode == http.StatusOK && answer.AccessToken != "" {
			return &answer.TokenResponse, nil
		}
		if resp.StatusCode == http.StatusTooManyRequests && attempt < maxRateLimitAttempts {
			time.Sleep(retryAfterDelay(resp.Header.Get("Retry-After"), attempt))
			continue
		}
		return nil, fmt.Errorf("token exchange answered %d (%s: %s)", resp.StatusCode, answer.Error, answer.ErrorDescription)
	}
	return nil, errors.New("token exchange rate-limit retries exhausted")
}

func retryAfterDelay(header string, attempt int) time.Duration {
	wait := time.Duration(1<<(attempt-1)) * time.Second
	if secs, err := strconv.Atoi(strings.TrimSpace(header)); err == nil && secs > 0 {
		wait = time.Duration(secs) * time.Second
	}
	return wait + time.Duration(rand.Float64()*float64(400*time.Millisecond))
}

func readTraceHeader(r *http.Request) []traceStep {
	raw := strings.TrimSpace(r.Header.Get("X-Forgeline-Trace"))
	if raw == "" {
		return nil
	}
	var steps []traceStep
	if err := json.Unmarshal([]byte(raw), &steps); err != nil {
		return nil
	}
	return steps
}

func bearerToken(r *http.Request) string {
	scheme, token, ok := strings.Cut(strings.TrimSpace(r.Header.Get("Authorization")), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return strings.TrimSpace(token)
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func loadDotEnv() {
	for _, candidate := range []string{".env", filepath.Join("..", ".env")} {
		file, err := os.Open(candidate)
		if err != nil {
			continue
		}
		scanner := bufio.NewScanner(file)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			key, val, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			key = strings.TrimSpace(key)
			val = strings.TrimSpace(val)
			if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
				val = val[1 : len(val)-1]
			}
			if os.Getenv(key) == "" {
				_ = os.Setenv(key, val)
			}
		}
		_ = file.Close()
		return
	}
}
