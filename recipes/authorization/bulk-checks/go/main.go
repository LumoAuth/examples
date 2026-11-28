// Ask about every button of a toolbar with one request, then ask two
// compound questions.
//
//	go run ./authorization/bulk-checks/go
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

func main() {
	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
	client, err := lumoauth.New()
	if err != nil {
		log.Fatal(err)
	}

	// One permission for each button: view, edit, delete, share.
	permissions := os.Getenv("PERMISSIONS")
	if permissions == "" {
		permissions = "documents.view,documents.edit,documents.delete,documents.share"
	}
	buttons := strings.Split(permissions, ",")
	// The key asks about another person, so it names that person as the subject.
	subject := &lumoauth.CheckOptions{UserID: os.Getenv("EDITOR_USER_ID")}

	// One request for the whole toolbar.
	ctx := context.Background()
	bulk, err := client.Permissions.CheckBulk(ctx, buttons, subject)
	if err != nil {
		log.Fatal(err)
	}
	for _, permission := range buttons {
		show := "hide"
		if bulk.Results[permission] {
			show = "show"
		}
		fmt.Printf("%s -> %s\n", permission, show)
	}

	// "Any of" and "all of", each with one request.
	editOrDelete := []string{buttons[1], buttons[2]}
	anyOf, err := client.Permissions.CheckAny(ctx, editOrDelete, subject)
	if err != nil {
		log.Fatal(err)
	}
	allOf, err := client.Permissions.CheckAll(ctx, editOrDelete, subject)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("any of %s -> %s\n", strings.Join(editOrDelete, ", "), answer(anyOf))
	fmt.Printf("all of %s -> %s\n", strings.Join(editOrDelete, ", "), answer(allOf))
}
