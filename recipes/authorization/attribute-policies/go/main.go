// Set attributes on a person and on three records, then ask LumoAuth which
// records the person may read.
//
//	go run ./authorization/attribute-policies/go
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func answer(allowed bool) string {
	if allowed {
		return "allowed"
	}
	return "denied"
}

func must(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

func main() {
	// These calls take the access token of a signed-in person, not an API key.
	client, err := lumoauth.New(lumoauth.WithAccessToken(os.Getenv("USER_ACCESS_TOKEN")))
	must(err)

	ctx := context.Background()
	department := os.Getenv("DEPARTMENT")
	if department == "" {
		department = "cardiology"
	}

	// The policies read stored values. An administrator sets them.
	me, err := client.Abac.MyAttributes(ctx)
	must(err)
	must(client.Abac.SetUserAttribute(ctx, me["user_id"].(string), "department", department))
	must(client.Abac.SetResourceAttribute(ctx, "record", "rec-1001", "record_department", "cardiology"))
	must(client.Abac.SetResourceAttribute(ctx, "record", "rec-2001", "record_department", "oncology"))
	must(client.Abac.SetResourceAttribute(ctx, "record", "rec-1002", "record_department", "cardiology"))
	must(client.Abac.SetResourceAttribute(ctx, "record", "rec-1002", "legal_hold", true))
	fmt.Printf("department of the caller: %s\n", department)

	records := []string{"rec-1001", "rec-2001", "rec-1002"}

	// The request names the resource and the action. The answer is about the caller.
	checks := []lumoauth.AbacCheckParams{}
	for _, resourceID := range records {
		check := lumoauth.AbacCheckParams{ResourceType: "record", ResourceID: resourceID, Action: "read"}
		decision, err := client.Abac.Check(ctx, check)
		must(err)
		fmt.Printf("read %s -> %s (%s)\n", resourceID, answer(decision.Allowed), decision.Reason)
		checks = append(checks, check)
	}

	// One request for the three records.
	decisions, err := client.Abac.CheckBulk(ctx, checks)
	must(err)
	answers := []string{}
	for _, decision := range decisions {
		answers = append(answers, decision.ResourceID+" "+answer(decision.Allowed))
	}
	fmt.Printf("bulk: %s\n", strings.Join(answers, ", "))
}
