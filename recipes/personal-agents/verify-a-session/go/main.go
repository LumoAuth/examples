// A Go API that personal agents call. LumoAuth verifies the Poppy-Session
// header of each request before the handler runs.
//
//	go run ./personal-agents/verify-a-session/go
//
// PUBLIC_ORIGIN is the address that agents call, for example
// https://shop.example.com. The client reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	// The application's client ID and secret: only client.Poppy uses them.
	client, err := lumoauth.New(lumoauth.WithClientCredentials(
		os.Getenv("LUMOAUTH_CLIENT_ID"), os.Getenv("LUMOAUTH_CLIENT_SECRET")))
	if err != nil {
		log.Fatal(err)
	}

	publicOrigin := os.Getenv("PUBLIC_ORIGIN")
	if publicOrigin == "" {
		publicOrigin = "http://localhost:3000"
	}
	// A refused request never reaches the handler: the agent receives the
	// response that LumoAuth worded, unchanged.
	readOrders, err := client.Poppy.Middleware(lumoauth.PoppyMiddlewareOptions{
		PublicOrigin:  publicOrigin,
		RequiredScope: []string{"orders:read"},
	})
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.Handle("GET /api/orders", readOrders(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		who, _ := lumoauth.PoppyFromContext(r.Context())
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{
			"agent":   who.ClientID,
			"user":    who.UserID,
			"session": who.Session.ID,
			"account": who.Account.Subject,
			"orders":  []any{},
		})
	})))

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}
	log.Println("Orders API ready")
	log.Fatal(http.ListenAndServe(":"+port, mux))
}
