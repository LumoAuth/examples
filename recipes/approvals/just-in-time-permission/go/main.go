// An agent asks a person for a permission that it lacks, for one task.
//
//	go run ./approvals/just-in-time-permission/go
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
	jit, err := lumoauth.NewJITContext(agent)
	if err != nil {
		log.Fatal(err)
	}

	// A task is the frame of the permission: the token works for this task only.
	task, err := jit.CreateTask(ctx, lumoauth.CreateTaskParams{Name: "Pay invoice INV-7741", Type: "finance"})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("task: %s\n", task.TaskID)

	// The agent may read invoices. Approval is outside its capabilities, so a
	// person decides. The call waits for the decision, for 5 minutes at most.
	fmt.Println("request: waiting for a person")
	request, err := jit.RequestPermission(ctx,
		map[string]any{"type": "invoices", "actions": []string{"approve"}, "identifier": "INV-7741"},
		&lumoauth.RequestPermissionOptions{Justification: "The vendor Northwind Labs asked for payment of INV-7741."},
	)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("request: %s\n", request.Status)

	if request.Approved() {
		// The token carries exactly the approved detail. Send it to the API that approves invoices.
		token, err := jit.Token(ctx, request.RequestID)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Printf("token: %s… valid for %v seconds\n", token[:12], request.Raw["granted_ttl"])
	}

	// The end of the task ends the permission: LumoAuth revokes the token.
	if err := jit.CompleteTask(ctx); err != nil {
		log.Fatal(err)
	}
	fmt.Println("task: completed")
}
