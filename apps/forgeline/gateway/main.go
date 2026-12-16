// Forgeline gateway (Go, net/http): the one service that holds OAuth client
// credentials.
//
//  1. Sign-in for the CLI. The gateway starts the device authorization grant
//     (RFC 8628), redeems the device code and the refresh token, and revokes
//     them (RFC 7009). It adds its client secret, so the CLI needs none, and
//     the tokens are issued to the gateway.
//  2. POST /v1/deploy. The gateway verifies the developer's token with the
//     keys of the organization, and asks the introspection endpoint (RFC 7662)
//     whether the token was revoked. Then it exchanges the token (RFC 8693)
//     once for each service: one audience (RFC 8707) and one scope each time.
//  3. POST /v1/cleanup. The nightly job sends its own token from the client
//     credentials grant, and the gateway passes it on to build-service.
//
// LumoAuth exchanges a token only for the client that the token was issued to.
// A service that receives a token for its own audience cannot exchange it
// again, so the gateway makes every exchange.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const (
	introspectCacheTTL   = 30 * time.Second
	maxCacheEntries      = 10_000
	maxRateLimitAttempts = 5
	maxBodyBytes         = 16 << 10
	deviceCodeGrant      = "urn:ietf:params:oauth:grant-type:device_code"
	signInScopes         = "openid profile email builds:run artifacts:publish deployments:write"
)

var (
	serviceName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	gitRef      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`)
)

type config struct {
	Port, BaseURL, OrgID, Issuer                    string
	ClientID, ClientSecret, CleanupClientID         string
	BuildResource, ArtifactResource, DeployResource string
	BuildURL, ArtifactURL, DeployURL                string
}

// traceStep is one line of the "How this works" output of the CLI.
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

type introspection struct {
	Active   bool   `json:"active"`
	ClientID string `json:"client_id,omitempty"`
	Subject  string `json:"sub,omitempty"`
	Expires  int64  `json:"exp,omitempty"`
}

type cacheEntry struct {
	info  introspection
	until time.Time
}

type gateway struct {
	cfg  config
	http *http.Client
	lumo *lumoauth.Client

	mu    sync.Mutex
	cache map[[sha256.Size]byte]cacheEntry
}

func loadConfig() config {
	c := config{
		Port:             envOr("PORT", "4100"),
		BaseURL:          strings.TrimRight(envOr("LUMOAUTH_URL", "https://app.lumoauth.dev"), "/"),
		OrgID:            envOr("LUMOAUTH_ORG_ID", ""),
		ClientID:         envOr("GATEWAY_CLIENT_ID", ""),
		ClientSecret:     envOr("GATEWAY_CLIENT_SECRET", ""),
		CleanupClientID:  envOr("CLEANUP_CLIENT_ID", ""),
		BuildResource:    envOr("BUILD_SERVICE_RESOURCE", "https://build.forgeline.example.com"),
		ArtifactResource: envOr("ARTIFACT_SERVICE_RESOURCE", "https://artifacts.forgeline.example.com"),
		DeployResource:   envOr("DEPLOY_SERVICE_RESOURCE", "https://deploy.forgeline.example.com"),
		BuildURL:         strings.TrimRight(envOr("BUILD_SERVICE_URL", "http://localhost:4101"), "/"),
		ArtifactURL:      strings.TrimRight(envOr("ARTIFACT_SERVICE_URL", "http://localhost:4102"), "/"),
		DeployURL:        strings.TrimRight(envOr("DEPLOY_SERVICE_URL", "http://localhost:4103"), "/"),
	}
	if c.OrgID != "" {
		c.Issuer = lumoauth.IssuerFor(c.BaseURL, c.OrgID)
	}
	return c
}

func (c config) missing() []string {
	var names []string
	for _, s := range []struct{ name, value string }{
		{"LUMOAUTH_ORG_ID", c.OrgID},
		{"GATEWAY_CLIENT_ID", c.ClientID},
		{"GATEWAY_CLIENT_SECRET", c.ClientSecret},
		{"CLEANUP_CLIENT_ID", c.CleanupClientID},
	} {
		if s.value == "" {
			names = append(names, s.name)
		}
	}
	return names
}

func main() {
	cfg := loadConfig()
	g := &gateway{
		cfg:   cfg,
		http:  &http.Client{Timeout: 20 * time.Second},
		cache: map[[sha256.Size]byte]cacheEntry{},
	}
	if len(cfg.missing()) == 0 {
		client, err := lumoauth.New(
			lumoauth.WithBaseURL(cfg.BaseURL),
			lumoauth.WithOrgID(cfg.OrgID),
			lumoauth.WithClientCredentials(cfg.ClientID, cfg.ClientSecret),
		)
		if err != nil {
			log.Fatalf("LumoAuth client: %v", err)
		}
		g.lumo = client
	} else {
		log.Printf("Missing settings: %s. Run `npm run seed` and copy the printed values into .env.", strings.Join(cfg.missing(), ", "))
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", g.handleHealth)
	mux.HandleFunc("POST /v1/login/device", g.configured(g.handleDeviceStart))
	mux.HandleFunc("POST /v1/login/token", g.configured(g.handleDeviceToken))
	mux.HandleFunc("POST /v1/login/refresh", g.configured(g.handleRefresh))
	mux.HandleFunc("POST /v1/logout", g.configured(g.handleLogout))
	mux.HandleFunc("POST /v1/deploy", g.configured(g.handleDeploy))
	mux.HandleFunc("POST /v1/cleanup", g.configured(g.handleCleanup))

	log.Printf("Forgeline gateway listening on http://localhost:%s", cfg.Port)
	server := &http.Server{Addr: ":" + cfg.Port, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}

func (g *gateway) configured(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if names := g.cfg.missing(); len(names) > 0 {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{
				"error":   "not_configured",
				"message": "The gateway is missing settings: " + strings.Join(names, ", "),
			})
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
		next(w, r)
	}
}

func (g *gateway) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"service":    "gateway",
		"configured": len(g.cfg.missing()) == 0,
		"missing":    g.cfg.missing(),
	})
}

// ---------------------------------------------------------------------------
// Sign-in for the CLI: device code, refresh token, revocation
// ---------------------------------------------------------------------------

func (g *gateway) handleDeviceStart(w http.ResponseWriter, r *http.Request) {
	g.relayForm(w, r, "/oauth/device_authorization", url.Values{"scope": {signInScopes}})
}

func (g *gateway) handleDeviceToken(w http.ResponseWriter, r *http.Request) {
	var in struct {
		DeviceCode string `json:"device_code"`
	}
	if json.NewDecoder(r.Body).Decode(&in) != nil || in.DeviceCode == "" {
		writeError(w, http.StatusBadRequest, "invalid_request", "Send device_code.")
		return
	}
	g.relayForm(w, r, "/oauth/token", url.Values{"grant_type": {deviceCodeGrant}, "device_code": {in.DeviceCode}})
}

func (g *gateway) handleRefresh(w http.ResponseWriter, r *http.Request) {
	var in struct {
		RefreshToken string `json:"refresh_token"`
	}
	if json.NewDecoder(r.Body).Decode(&in) != nil || in.RefreshToken == "" {
		writeError(w, http.StatusBadRequest, "invalid_request", "Send refresh_token.")
		return
	}
	g.relayForm(w, r, "/oauth/token", url.Values{"grant_type": {"refresh_token"}, "refresh_token": {in.RefreshToken}})
}

// handleLogout revokes the refresh token. LumoAuth then ends every access token
// of the same sign-in, the exchanged ones included.
func (g *gateway) handleLogout(w http.ResponseWriter, r *http.Request) {
	var in struct {
		RefreshToken string `json:"refresh_token"`
	}
	if json.NewDecoder(r.Body).Decode(&in) != nil || in.RefreshToken == "" {
		writeError(w, http.StatusBadRequest, "invalid_request", "Send refresh_token.")
		return
	}
	err := g.lumo.Auth.Revoke(r.Context(), lumoauth.RevokeParams{
		Token:         in.RefreshToken,
		TokenTypeHint: "refresh_token",
		ClientID:      g.cfg.ClientID,
		ClientSecret:  g.cfg.ClientSecret,
	})
	if err != nil {
		writeError(w, http.StatusBadGateway, "revocation_failed", err.Error())
		return
	}
	g.mu.Lock()
	clear(g.cache)
	g.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "url": g.cfg.Issuer + "/oauth/revoke"})
}

// relayForm posts a form to LumoAuth with the client secret of the gateway and
// hands the answer to the CLI, errors such as authorization_pending included.
func (g *gateway) relayForm(w http.ResponseWriter, r *http.Request, path string, form url.Values) {
	resp, err := g.postForm(r.Context(), path, form)
	if err != nil {
		writeError(w, http.StatusBadGateway, "lumoauth_unreachable", err.Error())
		return
	}
	defer resp.Body.Close()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if wait := resp.Header.Get("Retry-After"); wait != "" {
		w.Header().Set("Retry-After", wait)
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func (g *gateway) postForm(ctx context.Context, path string, form url.Values) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.cfg.Issuer+path, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	req.SetBasicAuth(g.cfg.ClientID, g.cfg.ClientSecret)
	return g.http.Do(req)
}

// ---------------------------------------------------------------------------
// POST /v1/deploy: one exchange and one call for each service
// ---------------------------------------------------------------------------

func (g *gateway) handleDeploy(w http.ResponseWriter, r *http.Request) {
	token := bearerToken(r)
	if token == "" {
		unauthorized(w, "Missing Bearer access token.")
		return
	}
	// Without a `resource` parameter, the audience of a token is the client
	// that it was issued to: the gateway.
	claims, err := lumoauth.VerifyAccessToken(r.Context(), token, lumoauth.AccessTokenVerifyOptions{
		Issuer:   g.cfg.Issuer,
		Resource: g.cfg.ClientID,
	})
	if err != nil {
		unauthorized(w, "The access token is not valid for the gateway.")
		return
	}
	active, source, err := g.introspect(r.Context(), token)
	if err != nil {
		writeError(w, http.StatusBadGateway, "introspection_failed", err.Error())
		return
	}
	if !active.Active {
		unauthorized(w, "The access token was revoked or has expired.")
		return
	}
	for _, scope := range []string{"builds:run", "artifacts:publish", "deployments:write"} {
		if !claims.HasScope(scope) {
			writeError(w, http.StatusForbidden, "insufficient_scope", "The access token lacks the scope "+scope+".")
			return
		}
	}

	var in struct {
		Environment string `json:"environment"`
		Service     string `json:"service"`
		Ref         string `json:"ref"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Send a JSON body.")
		return
	}
	if in.Environment != "staging" && in.Environment != "production" {
		writeError(w, http.StatusBadRequest, "invalid_environment", `environment must be "staging" or "production".`)
		return
	}
	if !serviceName.MatchString(in.Service) || !gitRef.MatchString(in.Ref) {
		writeError(w, http.StatusBadRequest, "invalid_request", "service or ref has characters that are not allowed.")
		return
	}

	trace := []traceStep{{
		Hop:        "cli -> gateway",
		Service:    "gateway",
		Action:     "Verified the developer's access token",
		Method:     r.Method,
		URL:        "http://" + r.Host + r.URL.Path,
		Status:     http.StatusOK,
		VerifyMode: "local JWKS, then introspection (" + source + ")",
		Claims: map[string]any{
			"sub": claims.Subject, "aud": claims.Audience, "client_id": claims.ClientID,
			"scope": claims.Scope, "exp": claims.Expires,
		},
		DocsHref: "https://docs.lumoauth.dev/oauth/introspect",
	}}

	steps := []struct{ name, resource, scope, url string }{
		{"build-service", g.cfg.BuildResource, "builds:run", g.cfg.BuildURL + "/v1/builds"},
		{"artifact-service", g.cfg.ArtifactResource, "artifacts:publish", g.cfg.ArtifactURL + "/v1/artifacts"},
		{"deploy-service", g.cfg.DeployResource, "deployments:write", g.cfg.DeployURL + "/v1/deployments"},
	}
	// Each service adds its result, and the next one receives it.
	job := map[string]any{"environment": in.Environment, "service": in.Service, "ref": in.Ref}

	for _, step := range steps {
		exchanged, err := g.exchange(r.Context(), token, step.resource, step.scope)
		if err != nil {
			trace = append(trace, traceStep{
				Hop: "gateway -> lumoauth", Service: "gateway",
				Action: "Token exchange for " + step.name + " failed",
				Method: "POST", URL: g.cfg.Issuer + "/oauth/token", Note: err.Error(),
				DocsHref: "https://docs.lumoauth.dev/oauth/token#token-exchange-grant",
			})
			writeJSON(w, http.StatusBadGateway, map[string]any{
				"ok": false, "error": "token_exchange_failed", "message": err.Error(), "how_this_works": trace,
			})
			return
		}
		trace = append(trace, traceStep{
			Hop: "gateway -> lumoauth", Service: "gateway",
			Action: "Exchanged the developer's token for " + step.name,
			Method: "POST", URL: g.cfg.Issuer + "/oauth/token", Status: http.StatusOK,
			Note:     fmt.Sprintf("resource=%s scope=%s expires_in=%d", step.resource, exchanged.Scope, exchanged.ExpiresIn),
			DocsHref: "https://docs.lumoauth.dev/oauth/token#token-exchange-grant",
		})

		status, answer, err := g.callService(r.Context(), step.url, exchanged.AccessToken, job)
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{
				"ok": false, "error": "upstream_unreachable",
				"message": fmt.Sprintf("Could not reach %s: %v", step.name, err), "how_this_works": trace,
			})
			return
		}
		var part struct {
			Trace []traceStep `json:"how_this_works"`
		}
		raw, _ := json.Marshal(answer)
		_ = json.Unmarshal(raw, &part)
		trace = append(trace, part.Trace...)

		if status != http.StatusOK || step.name == "deploy-service" {
			answer["how_this_works"] = trace
			writeJSON(w, status, answer)
			return
		}
		for _, key := range []string{"build_id", "artifact_digest", "image_ref"} {
			if v, ok := answer[key]; ok {
				job[key] = v
			}
		}
	}
}

// exchange trades the developer's token for one that names a single service
// as its audience and carries a single scope. `sub` stays the developer.
func (g *gateway) exchange(ctx context.Context, subjectToken, resource, scope string) (*lumoauth.TokenResponse, error) {
	form := url.Values{
		"grant_type":         {lumoauth.GrantTypeTokenExchange},
		"subject_token":      {subjectToken},
		"subject_token_type": {lumoauth.TokenTypeAccessToken},
		"resource":           {resource},
		"scope":              {scope},
	}
	for attempt := 1; ; attempt++ {
		resp, err := g.postForm(ctx, "/oauth/token", form)
		if err != nil {
			return nil, err
		}
		var answer struct {
			lumoauth.TokenResponse
			Error            string `json:"error"`
			ErrorDescription string `json:"error_description"`
		}
		err = json.NewDecoder(resp.Body).Decode(&answer)
		_ = resp.Body.Close()
		if resp.StatusCode == http.StatusOK && err == nil && answer.AccessToken != "" {
			return &answer.TokenResponse, nil
		}
		if resp.StatusCode != http.StatusTooManyRequests || attempt == maxRateLimitAttempts {
			return nil, fmt.Errorf("the token endpoint answered %d (%s: %s)", resp.StatusCode, answer.Error, answer.ErrorDescription)
		}
		wait := time.Duration(1<<(attempt-1)) * time.Second
		if seconds, err := strconv.Atoi(resp.Header.Get("Retry-After")); err == nil && seconds > 0 {
			wait = time.Duration(seconds) * time.Second
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(wait + time.Duration(rand.IntN(400))*time.Millisecond):
		}
	}
}

func (g *gateway) callService(ctx context.Context, target, token string, body any) (int, map[string]any, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return 0, nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(payload))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := g.http.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	answer := map[string]any{}
	if err := json.NewDecoder(resp.Body).Decode(&answer); err != nil {
		return 0, nil, errors.New("the answer is not JSON")
	}
	return resp.StatusCode, answer, nil
}

// introspect asks LumoAuth whether a token is still active, and keeps the
// answer for 30 seconds. The cache key is a hash, so no token stays in memory.
func (g *gateway) introspect(ctx context.Context, token string) (introspection, string, error) {
	key := sha256.Sum256([]byte(token))
	g.mu.Lock()
	hit, ok := g.cache[key]
	g.mu.Unlock()
	if ok && time.Now().Before(hit.until) {
		return hit.info, "cached", nil
	}

	resp, err := g.postForm(ctx, "/oauth/introspect", url.Values{"token": {token}, "token_type_hint": {"access_token"}})
	if err != nil {
		return introspection{}, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return introspection{}, "", fmt.Errorf("the introspection endpoint answered %d", resp.StatusCode)
	}
	var info introspection
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return introspection{}, "", err
	}
	if info.Active {
		until := time.Now().Add(introspectCacheTTL)
		if expires := time.Unix(info.Expires, 0); info.Expires > 0 && expires.Before(until) {
			until = expires
		}
		g.mu.Lock()
		if len(g.cache) >= maxCacheEntries {
			clear(g.cache)
		}
		g.cache[key] = cacheEntry{info: info, until: until}
		g.mu.Unlock()
	}
	return info, "LumoAuth", nil
}

// ---------------------------------------------------------------------------
// POST /v1/cleanup: the nightly job
// ---------------------------------------------------------------------------

func (g *gateway) handleCleanup(w http.ResponseWriter, r *http.Request) {
	token := bearerToken(r)
	if token == "" {
		unauthorized(w, "Missing Bearer access token.")
		return
	}
	claims, err := lumoauth.VerifyAccessToken(r.Context(), token, lumoauth.AccessTokenVerifyOptions{
		Issuer:   g.cfg.Issuer,
		Resource: g.cfg.BuildResource,
	})
	if err != nil {
		unauthorized(w, "The access token is not valid for build-service.")
		return
	}
	if claims.ClientID != g.cfg.CleanupClientID || !claims.HasScope("builds:prune") {
		writeError(w, http.StatusForbidden, "insufficient_scope", "Only the nightly cleanup application may call this route, with the scope builds:prune.")
		return
	}
	var in map[string]any
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Send a JSON body.")
		return
	}
	status, answer, err := g.callService(r.Context(), g.cfg.BuildURL+"/v1/prune", token, map[string]any{"older_than": in["older_than"]})
	if err != nil {
		writeError(w, http.StatusBadGateway, "upstream_unreachable", err.Error())
		return
	}
	writeJSON(w, status, answer)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func bearerToken(r *http.Request) string {
	scheme, token, ok := strings.Cut(strings.TrimSpace(r.Header.Get("Authorization")), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return strings.TrimSpace(token)
}

func unauthorized(w http.ResponseWriter, message string) {
	w.Header().Set("WWW-Authenticate", `Bearer error="invalid_token"`)
	writeError(w, http.StatusUnauthorized, "invalid_token", message)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"ok": false, "error": code, "message": message})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
