// The agent reads its capabilities once, then checks each tool without a
// network call.
//
//	go run ./agents/local-capability-checks/go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	ctx := context.Background()

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}

	// The only request of the program. The agent keeps the answer.
	capabilities, err := agent.Capabilities(ctx)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("capabilities: %s\n", strings.Join(capabilities, ", "))

	tools := []struct{ name, capability string }{
		{"refund_invoice", "invoices:refund"},
		{"read_customer", "customers:read"},
		{"delete_customer", "customers:delete"},
	}
	for _, tool := range tools {
		// RequireCapability matches as the server does: invoices:* covers invoices:refund.
		err := agent.RequireCapability(ctx, tool.capability)
		switch {
		case err == nil:
			fmt.Printf("%s: ran\n", tool.name)
		case errors.Is(err, lumoauth.ErrPermissionDenied):
			fmt.Printf("%s: refused\n", tool.name)
		default:
			log.Fatal(err)
		}
	}
}
