// Ask a person to approve one payment, not payments in general. The access
// token then carries that payment, and the payments API reads it.
//
//	go run ./oauth/authorization-details/go
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// payment is the request for one invoice, with the given actions.
func payment(invoice string, actions ...string) []map[string]any {
	return []map[string]any{{"type": "payment_initiation", "actions": actions, "identifier": invoice}}
}

func main() {
	ctx := context.Background()
	clientID, clientSecret := os.Getenv("CLIENT_ID"), os.Getenv("CLIENT_SECRET")
	redirectURI := os.Getenv("REDIRECT_URI")
	if redirectURI == "" {
		redirectURI = "http://localhost:3000/callback"
	}
	// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
	lumo, err := lumoauth.New(lumoauth.WithClientCredentials(clientID, clientSecret))
	if err != nil {
		log.Fatal(err)
	}
	issuer, _ := lumo.Issuer()

	verifier, state := random(32), random(16)
	challenge := sha256.Sum256([]byte(verifier))
	authorizeURL := func(details []map[string]any) string {
		address, err := lumo.Auth.AuthorizationURL(lumoauth.AuthorizationURLParams{
			ClientID: clientID, RedirectURI: redirectURI, Scope: "openid", State: state,
			CodeChallenge:        base64.RawURLEncoding.EncodeToString(challenge[:]),
			AuthorizationDetails: details,
		})
		if err != nil {
			log.Fatal(err)
		}
		return address
	}

	// The payments API. It verifies the token, then looks for a detail that
	// covers exactly this action on exactly this invoice.
	paymentsAPI := func(token, action, invoice string) {
		claims, err := lumoauth.VerifyAccessToken(ctx, token, lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: clientID})
		if err != nil {
			log.Fatal(err)
		}
		answer := "refused"
		for _, d := range claims.AuthorizationDetails {
			if d["type"] == "payment_initiation" && d["identifier"] == invoice && contains(d["actions"], action) {
				answer = "allowed"
			}
		}
		fmt.Printf("payments API: %s %s -> %s\n", action, invoice, answer)
	}

	// 1. The type does not list the action "refund". LumoAuth refuses the request
	//    before anybody signs in, and sends the error to the redirect address.
	noRedirect := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	early, err := noRedirect.Get(authorizeURL(payment("INV-2048", "refund")))
	if err != nil {
		log.Fatal(err)
	}
	early.Body.Close()
	location, err := early.Location()
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("asking for a refund: %s\n", location.Query().Get("error"))

	// 2. The person signs in and approves this one payment.
	fmt.Printf("Open this address in a browser, sign in and approve:\n%s\n\n", authorizeURL(payment("INV-2048", "initiate", "status")))
	tokens, err := lumo.Auth.ExchangeCode(ctx, lumoauth.ExchangeCodeParams{
		Code: waitForCode(redirectURI, state), RedirectURI: redirectURI, ClientID: clientID, ClientSecret: clientSecret, CodeVerifier: verifier,
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("approved: %s\n", text(tokens.AuthorizationDetails))

	// 3. The payments API reads the details from the access token.
	paymentsAPI(tokens.AccessToken, "initiate", "INV-2048")
	paymentsAPI(tokens.AccessToken, "initiate", "INV-9999")

	// 4. A token request may ask for less. This token can only read the status.
	narrowed, err := lumo.Auth.RefreshToken(ctx, lumoauth.RefreshTokenParams{
		RefreshToken: tokens.RefreshToken, ClientID: clientID, ClientSecret: clientSecret,
		AuthorizationDetails: payment("INV-2048", "status"),
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("a token for less: %s\n", text(narrowed.AuthorizationDetails))
	paymentsAPI(narrowed.AccessToken, "initiate", "INV-2048")

	// 5. It can never ask for more than the person approved.
	_, err = lumo.Auth.RefreshToken(ctx, lumoauth.RefreshTokenParams{
		RefreshToken: narrowed.RefreshToken, ClientID: clientID, ClientSecret: clientSecret,
		AuthorizationDetails: payment("INV-9999", "initiate", "status"),
	})
	if err == nil {
		fmt.Println("a token for another invoice: issued")
	} else {
		fmt.Printf("a token for another invoice: %s\n", lumoauth.ErrorCode(err))
	}
}

// waitForCode answers one request at the redirect address and returns its code.
func waitForCode(redirectURI, state string) string {
	address, err := url.Parse(redirectURI)
	if err != nil {
		log.Fatal(err)
	}
	codes := make(chan string)
	server := &http.Server{Addr: address.Host, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "Done. You can close this tab.")
		query := r.URL.Query()
		if query.Get("state") != state || query.Get("code") == "" {
			log.Fatalf("No code: %s", query.Get("error"))
		}
		codes <- query.Get("code")
	})}
	go server.ListenAndServe()
	code := <-codes
	server.Shutdown(context.Background())
	return code
}

func text(details []map[string]any) string {
	var parts []string
	for _, d := range details {
		var actions []string
		list, _ := d["actions"].([]any)
		for _, action := range list {
			actions = append(actions, fmt.Sprint(action))
		}
		parts = append(parts, fmt.Sprintf("%s %s on %s", d["type"], strings.Join(actions, ", "), d["identifier"]))
	}
	if len(parts) == 0 {
		return "nothing"
	}
	return strings.Join(parts, "; ")
}

func contains(list any, value string) bool {
	items, _ := list.([]any)
	for _, item := range items {
		if item == value {
			return true
		}
	}
	return false
}

func random(size int) string {
	bytes := make([]byte, size)
	rand.Read(bytes)
	return base64.RawURLEncoding.EncodeToString(bytes)
}
