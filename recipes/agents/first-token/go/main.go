// An agent gets a token with its client ID and secret, and reads its own
// identity.
//
//	go run ./agents/first-token/go
package main

import (
	"context"
	"fmt"
	"log"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()

	// The agent asks for no scope, so the token carries all of its capabilities.
	if _, err := agent.Authenticate(ctx); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("token scope: %s\n", strings.Join(agent.TokenScopes(), " "))

	// The agent asks who it is, with its own token.
	me, err := agent.Identity(ctx, false)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("agent: %v (%v) in %v\n", me.Identity["agent_id"], me.Identity["status"], me.Identity["tenant"])
	fmt.Printf("capabilities: %s\n", strings.Join(me.Capabilities, " "))

	// The budget holds the limits of the agent and its usage. An agent stops
	// here when a limit is reached, because the next call would get 429.
	budget, err := agent.Budget(ctx)
	if err != nil {
		log.Fatal(err)
	}
	spent := "no"
	if budget.Exhausted() {
		spent = "yes"
	}
	fmt.Printf("budget spent: %s\n", spent)
}
