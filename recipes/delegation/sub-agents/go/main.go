// A parent agent acts for a person, and hands part of the work to a
// sub-agent with fewer rights. The token of the sub-agent records the chain.
//
//	go run ./delegation/sub-agents/go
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
	ctx := context.Background()

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	planner, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}
	finder, err := lumoauth.NewAgent(lumoauth.AgentConfig{
		ClientID:     os.Getenv("SUB_AGENT_CLIENT_ID"),
		ClientSecret: os.Getenv("SUB_AGENT_CLIENT_SECRET"),
	})
	if err != nil {
		log.Fatal(err)
	}

	// The parent acts for the person, with both scopes that the person allowed.
	chain := lumoauth.NewDelegationChain(planner, "")
	if err := chain.SetUserToken("jordan", os.Getenv("USER_ACCESS_TOKEN")); err != nil {
		log.Fatal(err)
	}
	if _, err := chain.Exchange(ctx, "jordan", "calendar:read", "calendar:write"); err != nil {
		log.Fatal(err)
	}

	// The sub-agent sends its own token to the parent. The parent passes on
	// only the scope that the work needs.
	finderToken, err := finder.AccessToken(ctx)
	if err != nil {
		log.Fatal(err)
	}
	token, err := chain.DelegateToSubAgent(ctx, "jordan", finderToken, "calendar:read")
	if err != nil {
		log.Fatal(err)
	}
	subject, err := lumoauth.TokenSubject(token)
	if err != nil {
		log.Fatal(err)
	}
	actors, err := chain.ActorChain(token)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("subject: %s (the person)\n", subject)
	// The actors, from the agent that acts now back to the first one.
	fmt.Printf("chain: %s\n", strings.Join(actors, ", "))

	// More than the sub-agent may do, or more than the parent holds: LumoAuth refuses.
	for _, scope := range []string{"calendar:write", "contacts:read"} {
		_, err := chain.DelegateToSubAgent(ctx, "jordan", finderToken, scope)
		if apiErr, ok := lumoauth.AsAPIError(err); ok {
			fmt.Printf("%s for the sub-agent: refused (%s)\n", scope, apiErr.Code)
		} else if err != nil {
			log.Fatal(err)
		} else {
			fmt.Printf("%s for the sub-agent: granted\n", scope)
		}
	}
}
