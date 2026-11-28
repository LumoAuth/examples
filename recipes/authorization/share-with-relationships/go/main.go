// Ask LumoAuth who is related to a document, and list everyone who can view it.
//
//	go run ./authorization/share-with-relationships/go
package main

import (
	"context"
	"fmt"
	"log"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// The answer of expand is a tree. Its leaves hold the subjects.
func subjects(node lumoauth.ZanzibarUsersetNode, found []string) []string {
	for _, subject := range node.Subjects {
		known := false
		for _, other := range found {
			known = known || other == subject
		}
		if !known {
			found = append(found, subject)
		}
	}
	for _, child := range node.Children {
		found = subjects(child, found)
	}
	return found
}

func main() {
	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
	client, err := lumoauth.New()
	if err != nil {
		log.Fatal(err)
	}

	ctx := context.Background()
	document := "document:q4-report"

	for _, question := range [][2]string{
		{"user:maya", "editor"}, // Maya is the owner. An owner is also an editor.
		{"user:noah", "viewer"}, // Noah is an editor. An editor is also a viewer.
		{"user:noah", "owner"},
		{"user:priya", "viewer"}, // Priya is a viewer of the folder of the document.
		{"user:priya", "editor"},
	} {
		subject, relation := question[0], question[1]
		allowed, err := client.Zanzibar.Check(ctx, document, relation, subject)
		if err != nil {
			log.Fatal(err)
		}
		answer := "denied"
		if allowed {
			answer = "allowed"
		}
		fmt.Printf("%s %s of %s -> %s\n", subject, relation, document, answer)
	}

	tree, err := client.Zanzibar.Expand(ctx, document, "viewer")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("can view %s: %s\n", document, strings.Join(subjects(*tree, nil), ", "))
}
