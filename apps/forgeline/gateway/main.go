// Forgeline Gateway (Go, net/http) — entry point for CLI and nightly M2M traffic.
//
// Responsibilities:
//  1. Verify incoming Bearer tokens:
//     - JWT tokens (3 dot-separated segments): verified locally against the
//       organization's JWKS via lumoauth.VerifyAccessToken (zero per-request network call).
//     - Opaque tokens: checked at POST /oauth/introspect (RFC 7662) with HTTP
//       Basic client authentication and a 30-second cache bounded by token expiry.
//  2. Exchange developer tokens via RFC 8693 (POST /oauth/token with HTTP Basic
//     authentication) using RFC 8707 resource=BUILD_SERVICE_RESOURCE and narrower
//     scopes, keeping the developer's `sub`, then forward to build-service.
//  3. Forward nightly cleanup calls (client_credentials, scope builds:prune)
//     to build-service's POST /v1/prune.
package main

import (
	"bufio"
	"bytes"
	"context"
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
	"sync"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const (
	defaultBaseURL       = "https://app.lumoauth.dev"
	defaultPort          = "4100"
	defaultBuildURL      = "http://localhost:4101"
	defaultGatewayRes    = "https://gateway.forgeline.example.com"
	defaultBuildRes      = "https://build.forgeline.example.com"
	introspectCacheTTL   = 30 * time.Second
	maxRateLimitAttempts = 5
)

type config struct {
	Port                 string
	BaseURL              string
	OrgID                string
	Issuer               string
	CLIClientID          string
	GatewayClientID      string
	GatewayClientSecret  string
	CleanupClientID      string
	GatewayResource      string
	BuildServiceResource string
	BuildServiceURL      string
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

type verifiedCaller struct {
	Subject    string
	ClientID   string
	Audience   []string
	Scopes     []string
	ExpiresAt  int64
	VerifyMode string
}

type introspectionAnswer struct {
	Active   bool                   `json:"active"`
	Scope    string                 `json:"scope,omitempty"`
	ClientID string                 `json:"client_id,omitempty"`
	Subject  string                 `json:"sub,omitempty"`
	Expires  int64                  `json:"exp,omitempty"`
	Audience lumoauth.AudienceClaim `json:"aud,omitempty"`
}

type introspectCacheEntry struct {
	info  *introspectionAnswer
	until time.Time
}

type gateway struct {
	cfg        config
	httpClient *http.Client

	cacheMu         sync.RWMutex
	introspectCache map[string]introspectCacheEntry
}

func loadConfig() config {
	baseURL := strings.TrimRight(envOr("LUMOAUTH_URL", defaultBaseURL), "/")
	orgID := strings.TrimSpace(os.Getenv("LUMOAUTH_ORG_ID"))
	issuer := ""
	if orgID != "" {
		issuer = lumoauth.IssuerFor(baseURL, orgID)
	}
	return config{
		Port:                 envOr("PORT", envOr("GATEWAY_PORT", defaultPort)),
		BaseURL:              baseURL,
		OrgID:                orgID,
		Issuer:               issuer,
		CLIClientID:          strings.TrimSpace(os.Getenv("FORGE_CLI_CLIENT_ID")),
		GatewayClientID:      strings.TrimSpace(os.Getenv("GATEWAY_CLIENT_ID")),
		GatewayClientSecret:  strings.TrimSpace(os.Getenv("GATEWAY_CLIENT_SECRET")),
		CleanupClientID:      strings.TrimSpace(os.Getenv("CLEANUP_CLIENT_ID")),
		GatewayResource:      envOr("GATEWAY_RESOURCE", defaultGatewayRes),
		BuildServiceResource: envOr("BUILD_SERVICE_RESOURCE", defaultBuildRes),
		BuildServiceURL:      strings.TrimRight(envOr("BUILD_SERVICE_URL", defaultBuildURL), "/"),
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
			missing = append(missing, map[string]string{
				"name":      name,
				"hint":      hint,
				"portalUrl": portal(path),
			})
		}
	}
	check("LUMOAUTH_ORG_ID", c.OrgID, "Sandbox organization slug", "")
	check("GATEWAY_CLIENT_ID", c.GatewayClientID, "Confidential Gateway application ID", "/applications")
	check("GATEWAY_CLIENT_SECRET", c.GatewayClientSecret, "Confidential Gateway client secret", "/applications")
	return missing
}

func main() {
	loadDotEnv()
	cfg := loadConfig()

	gw := &gateway{
		cfg:             cfg,
		httpClient:      &http.Client{Timeout: 20 * time.Second},
		introspectCache: map[string]introspectCacheEntry{},
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", gw.handleHealth)
	mux.HandleFunc("GET /config-check", gw.handleHealth)
	mux.HandleFunc("POST /v1/deploy", gw.handleDeploy)
	mux.HandleFunc("POST /v1/cleanup", gw.handleCleanup)

	addr := ":" + cfg.Port
	log.Printf("Forgeline gateway listening on http://localhost%s (build-service -> %s)", addr, cfg.BuildServiceURL)
	log.Fatal(http.ListenAndServe(addr, mux))
}

func (g *gateway) handleHealth(w http.ResponseWriter, r *http.Request) {
	missing := g.cfg.missingSettings()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                   true,
		"service":              "gateway",
		"configured":           len(missing) == 0,
		"missing":              missing,
		"buildServiceUrl":      g.cfg.BuildServiceURL,
		"buildServiceResource": g.cfg.BuildServiceResource,
	})
}

func (g *gateway) handleDeploy(w http.ResponseWriter, r *http.Request) {
	if missing := g.cfg.missingSettings(); len(missing) > 0 {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"ok":      false,
			"error":   "not_configured",
			"message": "Gateway is missing required LumoAuth settings.",
			"missing": missing,
		})
		return
	}

	rawToken := bearerToken(r)
	if rawToken == "" {
		w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer resource="%s"`, g.cfg.GatewayResource))
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"ok":      false,
			"error":   "invalid_token",
			"message": "Missing Bearer access token.",
		})
		return
	}

	// Accept tokens audienced at the CLI client, the Gateway client, or the logical Gateway resource URI.
	acceptedAudiences := nonEmptyUnique(g.cfg.GatewayResource, g.cfg.GatewayClientID, g.cfg.CLIClientID)
	caller, err := g.verifyIncomingToken(r.Context(), rawToken, acceptedAudiences)
	if err != nil {
		w.Header().Set("WWW-Authenticate", `Bearer error="invalid_token"`)
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"ok":      false,
			"error":   "invalid_token",
			"message": err.Error(),
		})
		return
	}
	if !hasScope(caller.Scopes, "builds:run") {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"ok":      false,
			"error":   "insufficient_scope",
			"message": "Missing required scope: builds:run",
		})
		return
	}

	trace := []traceStep{
		{
			Hop:        "hop-0 (cli -> gateway)",
			Service:    "gateway",
			Action:     "Verified incoming developer access token",
			Method:     r.Method,
			URL:        fmt.Sprintf("http://%s%s", r.Host, r.URL.Path),
			Status:     http.StatusOK,
			VerifyMode: caller.VerifyMode,
			Claims: map[string]any{
				"sub":       caller.Subject,
				"aud":       caller.Audience,
				"client_id": caller.ClientID,
				"scope":     strings.Join(caller.Scopes, " "),
				"exp":       caller.ExpiresAt,
			},
			DocsHref: docsForVerifyMode(caller.VerifyMode),
		},
	}

	// Exchange the developer token via RFC 8693 for a build-service audience token (RFC 8707).
	exchanged, err := g.exchangeToken(r.Context(), rawToken, g.cfg.BuildServiceResource, []string{
		"builds:run", "artifacts:publish", "deployments:write",
	})
	if err != nil {
		trace = append(trace, traceStep{
			Hop:      "hop-1 (gateway -> lumoauth)",
			Service:  "gateway",
			Action:   "RFC 8693 token exchange for build-service failed",
			Method:   "POST",
			URL:      g.cfg.Issuer + "/oauth/token",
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
		Hop:      "hop-1 (gateway -> lumoauth)",
		Service:  "gateway",
		Action:   "Exchanged developer token for build-service (RFC 8693 + RFC 8707)",
		Method:   "POST",
		URL:      g.cfg.Issuer + "/oauth/token",
		Status:   http.StatusOK,
		Note:     fmt.Sprintf("resource=%s scope=%s issued_token_type=%s", g.cfg.BuildServiceResource, exchanged.Scope, exchanged.IssuedTokenType),
		DocsHref: "https://docs.lumoauth.dev/oauth/resource-indicators",
	})

	body, _ := io.ReadAll(r.Body)
	g.forward(w, r.Context(), g.cfg.BuildServiceURL+"/v1/builds", body, exchanged.AccessToken, trace)
}

func (g *gateway) handleCleanup(w http.ResponseWriter, r *http.Request) {
	if missing := g.cfg.missingSettings(); len(missing) > 0 {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"ok":      false,
			"error":   "not_configured",
			"message": "Gateway is missing required LumoAuth settings.",
			"missing": missing,
		})
		return
	}

	rawToken := bearerToken(r)
	if rawToken == "" {
		w.Header().Set("WWW-Authenticate", `Bearer error="invalid_token"`)
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"ok":      false,
			"error":   "invalid_token",
			"message": "Missing Bearer access token.",
		})
		return
	}

	acceptedAudiences := nonEmptyUnique(g.cfg.BuildServiceResource, g.cfg.CleanupClientID)
	caller, err := g.verifyIncomingToken(r.Context(), rawToken, acceptedAudiences)
	if err != nil {
		w.Header().Set("WWW-Authenticate", `Bearer error="invalid_token"`)
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"ok":      false,
			"error":   "invalid_token",
			"message": err.Error(),
		})
		return
	}
	if !hasScope(caller.Scopes, "builds:prune") {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"ok":      false,
			"error":   "insufficient_scope",
			"message": "Missing required scope: builds:prune",
		})
		return
	}

	trace := []traceStep{
		{
			Hop:        "m2m (nightly-job -> gateway)",
			Service:    "gateway",
			Action:     "Verified nightly M2M client_credentials token",
			Method:     r.Method,
			URL:        fmt.Sprintf("http://%s%s", r.Host, r.URL.Path),
			Status:     http.StatusOK,
			VerifyMode: caller.VerifyMode,
			Claims: map[string]any{
				"sub":       caller.Subject,
				"aud":       caller.Audience,
				"client_id": caller.ClientID,
				"scope":     strings.Join(caller.Scopes, " "),
			},
			DocsHref: "https://docs.lumoauth.dev/oauth/token#client-credentials-grant",
		},
	}

	body, _ := io.ReadAll(r.Body)
	g.forward(w, r.Context(), g.cfg.BuildServiceURL+"/v1/prune", body, rawToken, trace)
}

// verifyIncomingToken verifies a JWT locally against the organization JWKS or
// checks an opaque token at POST /oauth/introspect with a 30-second cache.
func (g *gateway) verifyIncomingToken(ctx context.Context, token string, audiences []string) (*verifiedCaller, error) {
	if strings.Count(token, ".") == 2 {
		var lastErr error
		for _, aud := range audiences {
			claims, err := lumoauth.VerifyAccessToken(ctx, token, lumoauth.AccessTokenVerifyOptions{
				Issuer:   g.cfg.Issuer,
				Resource: aud,
			})
			if err == nil {
				return &verifiedCaller{
					Subject:    claims.Subject,
					ClientID:   claims.ClientID,
					Audience:   claims.Audience,
					Scopes:     claims.Scopes(),
					ExpiresAt:  claims.Expires,
					VerifyMode: "local-jwks",
				}, nil
			}
			lastErr = err
		}
		return nil, fmt.Errorf("JWT verification failed: %v", lastErr)
	}

	// Opaque token path: RFC 7662 introspection with bounded caching.
	info, source, err := g.introspectOpaque(ctx, token)
	if err != nil {
		return nil, fmt.Errorf("token introspection failed: %w", err)
	}
	if !info.Active {
		return nil, errors.New("opaque token is not active")
	}
	return &verifiedCaller{
		Subject:    info.Subject,
		ClientID:   info.ClientID,
		Audience:   info.Audience,
		Scopes:     strings.Fields(info.Scope),
		ExpiresAt:  info.Expires,
		VerifyMode: "introspection (" + source + ")",
	}, nil
}

func (g *gateway) introspectOpaque(ctx context.Context, token string) (*introspectionAnswer, string, error) {
	g.cacheMu.RLock()
	if hit, ok := g.introspectCache[token]; ok && time.Now().Before(hit.until) {
		g.cacheMu.RUnlock()
		return hit.info, "cached", nil
	}
	g.cacheMu.RUnlock()

	form := url.Values{
		"token":           {token},
		"token_type_hint": {"access_token"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.cfg.Issuer+"/oauth/introspect", strings.NewReader(form.Encode()))
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	req.SetBasicAuth(g.cfg.GatewayClientID, g.cfg.GatewayClientSecret)

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		return nil, "", fmt.Errorf("introspection endpoint answered %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var info introspectionAnswer
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return nil, "", err
	}
	if info.Active {
		until := time.Now().Add(introspectCacheTTL)
		if info.Expires > 0 {
			expTime := time.Unix(info.Expires, 0)
			if expTime.Before(until) {
				until = expTime
			}
		}
		g.cacheMu.Lock()
		g.introspectCache[token] = introspectCacheEntry{info: &info, until: until}
		g.cacheMu.Unlock()
	}
	return &info, "lumoauth", nil
}

// exchangeToken performs a confidential-client RFC 8693 token exchange with
// HTTP Basic authentication and 429 Retry-After backoff.
func (g *gateway) exchangeToken(ctx context.Context, subjectToken, resource string, scopes []string) (*lumoauth.TokenResponse, error) {
	form := url.Values{
		"grant_type":         {lumoauth.GrantTypeTokenExchange},
		"subject_token":      {subjectToken},
		"subject_token_type": {lumoauth.TokenTypeAccessToken},
		"resource":           {resource},
		"scope":              {strings.Join(scopes, " ")},
	}
	for attempt := 1; attempt <= maxRateLimitAttempts; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.cfg.Issuer+"/oauth/token", strings.NewReader(form.Encode()))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")
		req.SetBasicAuth(g.cfg.GatewayClientID, g.cfg.GatewayClientSecret)

		resp, err := g.httpClient.Do(req)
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

func (g *gateway) forward(w http.ResponseWriter, ctx context.Context, targetURL string, body []byte, token string, trace []traceStep) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(body))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "request_build_failed", "message": err.Error()})
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if encodedTrace, err := json.Marshal(trace); err == nil {
		req.Header.Set("X-Forgeline-Trace", string(encodedTrace))
	}

	resp, err := g.httpClient.Do(req)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"ok":             false,
			"error":          "upstream_unreachable",
			"message":        fmt.Sprintf("Could not reach %s: %v", targetURL, err),
			"how_this_works": trace,
		})
		return
	}
	defer resp.Body.Close()

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func retryAfterDelay(header string, attempt int) time.Duration {
	wait := time.Duration(1<<(attempt-1)) * time.Second
	if secs, err := strconv.Atoi(strings.TrimSpace(header)); err == nil && secs > 0 {
		wait = time.Duration(secs) * time.Second
	}
	return wait + time.Duration(rand.Float64()*float64(400*time.Millisecond))
}

func docsForVerifyMode(mode string) string {
	if strings.HasPrefix(mode, "introspection") {
		return "https://docs.lumoauth.dev/oauth/introspect"
	}
	return "https://docs.lumoauth.dev/oauth/resource-indicators"
}

func bearerToken(r *http.Request) string {
	scheme, token, ok := strings.Cut(strings.TrimSpace(r.Header.Get("Authorization")), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return strings.TrimSpace(token)
}

func hasScope(scopes []string, want string) bool {
	for _, s := range scopes {
		if s == want {
			return true
		}
	}
	return false
}

func nonEmptyUnique(values ...string) []string {
	seen := map[string]struct{}{}
	var out []string
	for _, v := range values {
		v = strings.TrimSpace(v)
		if v == "" {
			continue
		}
		if _, ok := seen[v]; !ok {
			seen[v] = struct{}{}
			out = append(out, v)
		}
	}
	return out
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
