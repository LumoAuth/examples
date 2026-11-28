// A receiver for security events from LumoAuth, with net/http.
//
//	go run ./agents/security-events/go
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"sync"

	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jws"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

const (
	sessionRevoked = "https://schemas.openid.net/secevent/caep/event-type/session-revoked"
	verification   = "https://schemas.openid.net/secevent/ssf/event-type/verification"
)

var (
	mu sync.Mutex
	// What this service keeps for each caller. The key is the `sub` of the
	// caller's access token: agent_<agent ID> for an agent.
	sessions = map[string]any{}
	// The IDs of the events that arrived. LumoAuth sends an event again with the same `jti`.
	seen = map[string]bool{}
)

func main() {
	ctx := context.Background()

	base := os.Getenv("LUMOAUTH_URL")
	if base == "" {
		base = "https://app.lumoauth.dev"
	}
	// LumoAuth signs each event with the signing key of your organization.
	issuer := base + "/orgs/" + os.Getenv("LUMOAUTH_ORG_ID") + "/api/v1"
	jwksURL := issuer + "/.well-known/jwks.json"
	keys := jwk.NewCache(ctx)
	if err := keys.Register(jwksURL); err != nil {
		log.Fatal(err)
	}
	expectedAuthorization := []byte("Bearer " + os.Getenv("SSF_BEARER_TOKEN"))

	http.HandleFunc("POST /security-events", func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), expectedAuthorization) != 1 {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}

		body, _ := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
		event, err := verify(r.Context(), keys, jwksURL, body, issuer)
		if err != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			json.NewEncoder(w).Encode(map[string]string{"err": "invalid_request", "description": err.Error()})
			return
		}

		mu.Lock()
		defer mu.Unlock()
		if !seen[event.JwtID()] {
			seen[event.JwtID()] = true
			events, _ := event.Get("events")
			for eventType, details := range events.(map[string]any) {
				switch eventType {
				case sessionRevoked:
					// For an agent, sub_id is {"format": "iss_sub", "iss": …, "sub": …}.
					subID, _ := event.Get("sub_id")
					subject, _ := subID.(map[string]any)["sub"].(string)
					if subject == "" {
						subject, _ = subID.(map[string]any)["id"].(string)
					}
					delete(sessions, subject)
					fmt.Printf("session-revoked: dropped everything for %s\n", subject)
				case verification:
					fmt.Printf("verification: state %v\n", details.(map[string]any)["state"])
				}
			}
		}

		// 202 says that the event is stored. LumoAuth sends it again after any other answer.
		w.WriteHeader(http.StatusAccepted)
	})

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}
	fmt.Printf("Waiting for security events on http://localhost:%s/security-events\n", port)
	log.Fatal(http.ListenAndServe(":"+port, nil))
}

// verify checks the signature, the issuer, the audience and the type of a
// security event token.
func verify(ctx context.Context, keys *jwk.Cache, jwksURL string, token []byte, issuer string) (jwt.Token, error) {
	// The `typ` check refuses an access token that somebody sends as an event.
	message, err := jws.Parse(token)
	if err != nil {
		return nil, err
	}
	if len(message.Signatures()) != 1 || message.Signatures()[0].ProtectedHeaders().Type() != "secevent+jwt" {
		return nil, fmt.Errorf("the token is not a security event token")
	}

	set, err := keys.Get(ctx, jwksURL)
	if err != nil {
		return nil, err
	}
	return jwt.Parse(token,
		jwt.WithKeySet(set),
		jwt.WithIssuer(issuer),
		jwt.WithAudience(os.Getenv("SSF_AUDIENCE")),
	)
}
