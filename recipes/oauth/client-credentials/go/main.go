// A backend service gets a token of its own, and another service verifies it.
//
//	go run ./oauth/client-credentials/go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

var (
	clientID     = os.Getenv("CLIENT_ID")
	clientSecret = os.Getenv("CLIENT_SECRET")

	// The calling service keeps the token until one minute before expiry, then asks again.
	cachedToken string
	expiresAt   time.Time
)

func getToken(ctx context.Context, client *lumoauth.Client) string {
	if cachedToken != "" && time.Now().Before(expiresAt.Add(-time.Minute)) {
		return cachedToken
	}
	answer, err := client.Auth.ClientCredentials(ctx, clientID, clientSecret, "reports:read")
	if err != nil {
		log.Fatal(err)
	}
	cachedToken = answer.AccessToken
	expiresAt = time.Now().Add(time.Duration(answer.ExpiresIn) * time.Second)
	fmt.Printf("token: scope %s, expires in %d s\n", answer.Scope, answer.ExpiresIn)
	return cachedToken
}

func main() {
	// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
	client, err := lumoauth.New(lumoauth.WithClientCredentials(clientID, clientSecret))
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()

	token := getToken(ctx, client)
	if getToken(ctx, client) == token {
		fmt.Println("second call: the cached token")
	} else {
		fmt.Println("second call: a new token")
	}

	// The receiving service: it checks the signature, the issuer, the expiry
	// and the audience with the published keys. Without a `resource` in the
	// token request, the audience is the client ID of the caller.
	issuer, err := client.Issuer()
	if err != nil {
		log.Fatal(err)
	}
	claims, err := lumoauth.VerifyAccessToken(ctx, token, lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: clientID})
	if err != nil {
		log.Fatal(err)
	}
	if !claims.HasScope("reports:read") {
		log.Fatal("The token lacks reports:read.")
	}
	fmt.Printf("verified: client %s, scope %s\n", claims.ClientID, claims.Scope)

	// The application may not request this scope, so the server refuses.
	_, err = client.Auth.ClientCredentials(ctx, clientID, clientSecret, "reports:write")
	var apiError *lumoauth.APIError
	if errors.As(err, &apiError) {
		fmt.Printf("reports:write -> refused (%s)\n", apiError.Code)
	} else if err != nil {
		log.Fatal(err)
	} else {
		fmt.Println("reports:write -> granted")
	}
}
