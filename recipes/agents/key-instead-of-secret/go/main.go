// An agent signs in with a private key in place of a secret.
//
//	go run ./agents/key-instead-of-secret/go
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	// The signer holds the private key. The key ID tells LumoAuth which of the
	// registered public keys verifies the signature.
	signer, err := lumoauth.LoadClientAssertionSigner(os.Getenv("AGENT_PRIVATE_KEY"),
		lumoauth.ClientAssertionOptions{KeyID: os.Getenv("AGENT_KEY_ID")})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("key: %s (%s)\n", signer.KeyID(), signer.Algorithm())

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and AGENT_CLIENT_ID.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{PrivateKey: signer})
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()

	// For each token request the agent signs a new assertion, a JWT that is
	// valid for 60 seconds and for one use. No secret is sent.
	if _, err := agent.Authenticate(ctx); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("token scope: %s\n", strings.Join(agent.TokenScopes(), " "))

	// The token works like the token of any other agent.
	me, err := agent.Identity(ctx, false)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("agent: %v (%v)\n", me.Identity["agent_id"], me.Identity["status"])
}
