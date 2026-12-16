// Forgeline build-service (Go, net/http).
//
//   - POST /v1/builds runs a build. It needs a token with the audience
//     BUILD_SERVICE_RESOURCE and the scope builds:run.
//   - POST /v1/prune removes old builds. It needs the same audience and the
//     scope builds:prune, which only the nightly job has.
//
// The service verifies tokens with the public keys of the organization. It
// holds no client secret and no API key.
package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

var olderThan = regexp.MustCompile(`^[0-9]{1,4}[hd]$`)

type traceStep struct {
	Hop        string         `json:"hop"`
	Service    string         `json:"service"`
	Action     string         `json:"action"`
	Method     string         `json:"method,omitempty"`
	URL        string         `json:"url,omitempty"`
	Status     int            `json:"status,omitempty"`
	VerifyMode string         `json:"verify_mode,omitempty"`
	Claims     map[string]any `json:"claims,omitempty"`
	DocsHref   string         `json:"docs_href,omitempty"`
}

func main() {
	port := envOr("PORT", "4101")
	org := envOr("LUMOAUTH_ORG_ID", "")
	resource := envOr("BUILD_SERVICE_RESOURCE", "https://build.forgeline.example.com")

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "service": "build-service", "configured": org != "", "audience": resource})
	})

	if org == "" {
		log.Print("LUMOAUTH_ORG_ID is missing: every protected route answers 503.")
		mux.HandleFunc("POST /v1/", func(w http.ResponseWriter, _ *http.Request) {
			writeError(w, http.StatusServiceUnavailable, "not_configured", "build-service is missing LUMOAUTH_ORG_ID.")
		})
	} else {
		// A token for another service has another audience and gets a 401 here.
		protect := lumoauth.RequireAccessToken(lumoauth.AccessTokenVerifyOptions{
			Issuer:   lumoauth.IssuerFor(envOr("LUMOAUTH_URL", "https://app.lumoauth.dev"), org),
			Resource: resource,
		})
		mux.Handle("POST /v1/builds", protect(requireScope("builds:run", handleBuild)))
		mux.Handle("POST /v1/prune", protect(requireScope("builds:prune", handlePrune)))
	}

	log.Printf("Forgeline build-service listening on http://localhost:%s (audience %s)", port, resource)
	server := &http.Server{Addr: ":" + port, Handler: http.MaxBytesHandler(mux, 16<<10), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}

func requireScope(scope string, next func(http.ResponseWriter, *http.Request, *lumoauth.AccessTokenClaims)) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, ok := lumoauth.AccessTokenFromContext(r.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "invalid_token", "Missing access token.")
			return
		}
		if !claims.HasScope(scope) {
			writeError(w, http.StatusForbidden, "insufficient_scope", "This route needs the scope "+scope+".")
			return
		}
		next(w, r, claims)
	})
}

func handleBuild(w http.ResponseWriter, r *http.Request, claims *lumoauth.AccessTokenClaims) {
	id := make([]byte, 6)
	if _, err := rand.Read(id); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "Could not create a build ID.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"build_id":       "bld_" + hex.EncodeToString(id),
		"how_this_works": []traceStep{verified(r, claims, "gateway -> build-service", "Verified the token and ran the build")},
	})
}

func handlePrune(w http.ResponseWriter, r *http.Request, claims *lumoauth.AccessTokenClaims) {
	var in struct {
		OlderThan string `json:"older_than"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || !olderThan.MatchString(in.OlderThan) {
		writeError(w, http.StatusBadRequest, "invalid_request", `older_than must look like "14d" or "12h".`)
		return
	}
	// Sample numbers: the example has no image store.
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"pruned_images":  12,
		"reclaimed_mb":   1840,
		"older_than":     in.OlderThan,
		"caller":         claims.ClientID,
		"how_this_works": []traceStep{verified(r, claims, "gateway -> build-service", "Verified the token of the nightly job and pruned builds")},
	})
}

func verified(r *http.Request, claims *lumoauth.AccessTokenClaims, hop, action string) traceStep {
	return traceStep{
		Hop: hop, Service: "build-service", Action: action,
		Method: r.Method, URL: "http://" + r.Host + r.URL.Path, Status: http.StatusOK,
		VerifyMode: "local JWKS",
		Claims: map[string]any{
			"sub": claims.Subject, "aud": claims.Audience, "client_id": claims.ClientID,
			"scope": claims.Scope, "exp": claims.Expires,
		},
		DocsHref: "https://docs.lumoauth.dev/oauth/resource-indicators",
	}
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"ok": false, "error": code, "message": message})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
