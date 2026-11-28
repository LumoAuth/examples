// The Reports API. It verifies the access token of each request with the
// published keys of the organization: no call to LumoAuth for each request.
package main

import (
	"encoding/json"
	"net/http"
	"os"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// The identifier of this API. The token must name it as its audience.
func apiResource() string {
	if resource := os.Getenv("API_RESOURCE"); resource != "" {
		return resource
	}
	return "https://reports.example.com"
}

// What the API learned from the token: who calls, with which scopes, whether
// the caller is an agent, and who acts for the subject (the `act` claim).
type caller struct {
	Subject string   `json:"subject"`
	Scopes  []string `json:"scopes"`
	Agent   bool     `json:"agent"`
	Actors  []string `json:"actors"`
}

// The handler of a route. The middleware has verified the token: the
// handler checks the scope of the route and reads the claims.
func reports(scope string, status int) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, _ := lumoauth.AccessTokenFromContext(r.Context())
		w.Header().Set("Content-Type", "application/json")
		if !claims.HasScope(scope) {
			w.WriteHeader(http.StatusForbidden)
			json.NewEncoder(w).Encode(map[string]string{"error": "insufficient_scope", "error_description": "Missing: " + scope})
			return
		}
		actors := claims.ActorChain()
		if actors == nil {
			actors = []string{}
		}
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(caller{Subject: claims.Subject, Scopes: claims.Scopes(), Agent: claims.IsAgent, Actors: actors})
	})
}

func newAPI(issuer string) http.Handler {
	// The middleware reads the discovery document once and caches the key
	// set. A token with a key ID that it has not seen makes it fetch the
	// keys again.
	protect := lumoauth.RequireAccessToken(lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: apiResource()})

	mux := http.NewServeMux()
	mux.Handle("GET /reports", protect(reports("reports:read", http.StatusOK)))
	mux.Handle("POST /reports", protect(reports("reports:write", http.StatusCreated)))
	return mux
}
