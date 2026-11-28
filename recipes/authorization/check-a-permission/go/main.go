// Ask LumoAuth whether a person holds a permission.
//
//	go run ./authorization/check-a-permission/go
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
	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
	client, err := lumoauth.New()
	if err != nil {
		log.Fatal(err)
	}

	permission := os.Getenv("PERMISSION")
	if permission == "" {
		permission = "documents.edit"
	}

	ctx := context.Background()
	for _, who := range []string{"EDITOR", "READER"} {
		// The key asks about another person, so it names that person as the subject.
		allowed, err := client.Permissions.Check(ctx, permission, &lumoauth.CheckOptions{UserID: os.Getenv(who + "_USER_ID")})
		if err != nil {
			log.Fatal(err)
		}
		answer := "denied"
		if allowed {
			answer = "allowed"
		}
		fmt.Printf("%s: %s -> %s\n", strings.ToLower(who), permission, answer)
	}
}
