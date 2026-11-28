// Before each action, the agent asks LumoAuth whether it may do it.
//
//	go run ./agents/ask-before-acting/go
package main

import (
	"context"
	"fmt"
	"log"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	ctx := context.Background()

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}

	invoice := map[string]any{"invoice": "INV-7741", "amount": 120}

	for _, action := range []string{"invoices:read", "invoices:refund"} {
		// The context describes this one action. LumoAuth passes it to your rules.
		answer, err := agent.Ask(ctx, action, invoice)
		if err != nil {
			log.Fatal(err)
		}
		verdict := "denied"
		if answer.Allowed {
			verdict = "allowed"
		}
		// Raw holds every field of the answer, also the ones without a typed field.
		fmt.Printf("%s: %s, decided by %v\n", action, verdict, answer.Raw["decided_by"])
		fmt.Printf("  reason: %s\n", answer.Reason)
		if !answer.Allowed {
			// The agent stops here. It can show the reason to the person.
			fmt.Printf("  audit ID: %s\n", answer.AuditID)
		}
	}
}
