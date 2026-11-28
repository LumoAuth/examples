// Service A (Acme Orders) receives the token of a person who signed in, and
// exchanges it for a narrower token for service B (the inventory API).
// Service B verifies the new token: it names the same person.
//
//	go run ./oauth/token-exchange/go
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const inventory = "https://inventory.example.com"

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

	// 1. The person signs in to Acme Orders with the authorization code flow.
	verifier, state := random(32), random(8)
	challenge := sha256.Sum256([]byte(verifier))
	authorizeURL, _ := lumo.Auth.AuthorizationURL(lumoauth.AuthorizationURLParams{
		ClientID: clientID, RedirectURI: redirectURI, Scope: "openid profile inventory:read", State: state,
		CodeChallenge: base64.RawURLEncoding.EncodeToString(challenge[:]),
	})
	fmt.Printf("Open this address in a browser and sign in:\n%s\n\n", authorizeURL)
	tokens, err := lumo.Auth.ExchangeCode(ctx, lumoauth.ExchangeCodeParams{
		Code: waitForCode(redirectURI, state), RedirectURI: redirectURI, ClientID: clientID, ClientSecret: clientSecret, CodeVerifier: verifier,
	})
	if err != nil {
		log.Fatal(err)
	}
	person, err := lumoauth.VerifyAccessToken(ctx, tokens.AccessToken, lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: clientID})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Acme Orders: signed in, token for %s, scope %s\n", strings.Join(person.Audience, " "), person.Scope)

	// 2. Acme Orders exchanges the token. It names the API in `resource` and
	//    asks for one scope only. The SDKs send an exchange without client
	//    authentication, for agents; an application sends its secret, so this
	//    request is a plain POST.
	form := url.Values{
		"grant_type":         {"urn:ietf:params:oauth:grant-type:token-exchange"},
		"subject_token":      {tokens.AccessToken},
		"subject_token_type": {"urn:ietf:params:oauth:token-type:access_token"},
		"resource":           {inventory},
		"scope":              {"inventory:read"},
	}
	request, _ := http.NewRequest("POST", issuer+"/oauth/token", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.SetBasicAuth(clientID, clientSecret)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		log.Fatal(err)
	}
	defer response.Body.Close()
	var exchanged struct {
		AccessToken     string `json:"access_token"`
		IssuedTokenType string `json:"issued_token_type"`
		Error           string `json:"error_description"`
	}
	if json.NewDecoder(response.Body).Decode(&exchanged); exchanged.AccessToken == "" {
		log.Fatalf("The exchange failed: %s %s", response.Status, exchanged.Error)
	}
	fmt.Printf("exchanged: %s\n", exchanged.IssuedTokenType)

	// 3. The inventory API verifies the token with its own address as audience.
	claims, err := lumoauth.VerifyAccessToken(ctx, exchanged.AccessToken, lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: inventory})
	if err != nil {
		log.Fatal(err)
	}
	same, client := "no", claims.ClientID
	if claims.Subject == person.Subject {
		same = "yes"
	}
	if client == clientID {
		client = "Acme Orders"
	}
	fmt.Printf("inventory API: accepted, scope %s, same person: %s, client %s\n", claims.Scope, same, client)

	// 4. The token of Acme Orders itself does not work at the inventory API.
	if _, err := lumoauth.VerifyAccessToken(ctx, tokens.AccessToken, lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: inventory}); err != nil {
		fmt.Println("inventory API with the token of Acme Orders: refused")
	} else {
		fmt.Println("inventory API with the token of Acme Orders: accepted")
	}
}

// waitForCode answers one request at the redirect address and returns its code.
func waitForCode(redirectURI, state string) string {
	address, _ := url.Parse(redirectURI)
	codes := make(chan string)
	server := &http.Server{Addr: address.Host, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "Signed in. You can close this tab.")
		if r.URL.Query().Get("state") != state {
			log.Fatalf("Unexpected callback: %s", r.URL)
		}
		codes <- r.URL.Query().Get("code")
	})}
	go server.ListenAndServe()
	code := <-codes
	server.Close()
	return code
}

func random(size int) string {
	bytes := make([]byte, size)
	rand.Read(bytes)
	return base64.RawURLEncoding.EncodeToString(bytes)
}
