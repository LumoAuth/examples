// An agent exchanges the token of a person for a token in which it acts for
// that person.
//
//	go run ./delegation/act-for-a-user/go
package main

import (
	"context"
	"fmt"
	"log"
	"os"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	ctx := context.Background()
	calendarAPI := os.Getenv("CALENDAR_API_URL")
	if calendarAPI == "" {
		calendarAPI = "https://calendar.example.com"
	}

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}
	chain := lumoauth.NewDelegationChain(agent, "")

	// The token that your app received when the person signed in and allowed calendar:read.
	if err := chain.SetUserToken("jordan", os.Getenv("USER_ACCESS_TOKEN")); err != nil {
		log.Fatal(err)
	}

	// The person is the subject, the agent is the actor. The scope can only
	// shrink, and the resource names the API that will receive the token.
	token, err := chain.ExchangeForResource(ctx, "jordan", calendarAPI, "calendar:read")
	if err != nil {
		log.Fatal(err)
	}

	// What the calendar API reads after it has verified the token.
	subject, err := lumoauth.TokenSubject(token)
	if err != nil {
		log.Fatal(err)
	}
	actors, err := chain.ActorChain(token)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("subject: %s (the person)\n", subject)
	fmt.Printf("actor: %s (the agent)\n", actors[0])
}
