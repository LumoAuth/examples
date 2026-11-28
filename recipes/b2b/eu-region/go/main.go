// Points the agent SDK at the EU region, gets a token, and checks its issuer.
//
//	go run ./b2b/eu-region/go
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	// The EU region has its own address. An organization exists in one region
	// only, so the address and the organization belong together. The client
	// for your backend takes the same address: lumoauth.New(lumoauth.WithBaseURL(baseURL)).
	baseURL := os.Getenv("LUMOAUTH_URL")
	if baseURL == "" {
		baseURL = "https://eu.app.lumoauth.dev"
	}

	// Reads LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{BaseURL: baseURL})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("server: %s\n", baseURL)

	// The issuer of the token names the region that signed it. The program
	// only reads the claim: the API that receives the token checks the signature.
	token, err := agent.Authenticate(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		log.Fatal("the token is not a JWT")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		log.Fatal(err)
	}
	var claims struct {
		Iss string `json:"iss"`
	}
	if err := json.Unmarshal(payload, &claims); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("issuer: %s\n", claims.Iss)
}
