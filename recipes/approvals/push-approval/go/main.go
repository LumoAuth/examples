// Before a wire transfer, the agent asks a person on their phone and waits.
//
//	go run ./approvals/push-approval/go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	ctx := context.Background()

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}
	approver := os.Getenv("APPROVER_EMAIL")

	fmt.Printf("asking %s on the phone\n", approver)
	// The call waits until the person answers, for 90 seconds at most.
	approval, err := agent.Approvals.Require(ctx, lumoauth.ApprovalParams{
		TaskID:     "wire-INV-7741",
		Reason:     "Wire 4,500 USD to Northwind Labs for INV-7741",
		Impact:     lumoauth.ImpactHigh,
		OnBehalfOf: approver,
		// The phone shows each entry as a row.
		Meta: map[string]any{"amount": "4,500 USD", "vendor": "Northwind Labs", "invoice": "INV-7741"},
	}, nil)

	// Require returns an error for every answer that is not an approval.
	var refused *lumoauth.ApprovalError
	status := "approved"
	switch {
	case errors.Is(err, lumoauth.ErrApprovalNotDelivered) && errors.As(err, &refused):
		// The person has no phone with the LumoAuth app. Nothing waits for an answer.
		status = fmt.Sprintf("not delivered (%s)", refused.Reason)
	case errors.Is(err, lumoauth.ErrApprovalDenied), errors.Is(err, lumoauth.ErrApprovalTimeout):
		// "pending" after the wait means that nobody answered in time.
		status = approval.Status
	case err != nil:
		log.Fatal(err)
	}
	fmt.Printf("approval: %s\n", status)

	// Only "approved" lets the agent act. Every other answer stops it.
	if status == "approved" {
		fmt.Println("wire: sent")
	} else {
		fmt.Println("wire: not sent")
	}
}
