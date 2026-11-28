// An API with net/http and three routes: one for everybody, one for a valid
// access token, and one that needs the permission documents.edit.
//
//	go run ./authorization/protect-routes/go
package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	issuer := lumoauth.IssuerFor(os.Getenv("LUMOAUTH_URL"), os.Getenv("LUMOAUTH_ORG_ID"))
	// The address of this API. A token is valid here only when its `aud` names it.
	audience := envOr("API_AUDIENCE", "http://localhost:3001")
	permission := envOr("PERMISSION", "documents.edit")

	// The middleware checks the signature with the key set of the
	// organization, and the issuer, the audience and the expiry. It answers
	// 401 otherwise, and puts the claims into the context of the request.
	requireToken := lumoauth.RequireAccessToken(lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: audience})

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY. The API key
	// asks LumoAuth about the person that the token names.
	lumo, err := lumoauth.New()
	if err != nil {
		log.Fatal(err)
	}

	// Answers 403 when the person does not hold the permission. The check
	// runs before the handler.
	requirePermission := func(slug string) func(http.Handler) http.Handler {
		return func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				claims, _ := lumoauth.AccessTokenFromContext(r.Context())
				allowed, err := lumo.Permissions.Check(r.Context(), slug, &lumoauth.CheckOptions{UserID: claims.Subject})
				if err != nil {
					http.Error(w, "the permission check failed", http.StatusBadGateway)
					return
				}
				if !allowed {
					writeJSON(w, http.StatusForbidden, map[string]any{"error": "forbidden", "permission": slug})
					return
				}
				next.ServeHTTP(w, r)
			})
		}
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /public", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"message": "Hello, everybody."})
	})
	mux.Handle("GET /me", requireToken(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, _ := lumoauth.AccessTokenFromContext(r.Context())
		writeJSON(w, http.StatusOK, map[string]any{"sub": claims.Subject})
	})))
	mux.Handle("PUT /documents/{id}", requireToken(requirePermission(permission)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"document": r.PathValue("id"), "saved": true})
	}))))

	addr := ":" + envOr("PORT", "3001")
	log.Printf("API on http://localhost%s", addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}

func envOr(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
