// An application asks for a token with a signed assertion in place of its
// client secret. Then it shows assertions that LumoAuth refuses.
//
//	go run ./oauth/private-key-jwt/go
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	issuer := lumoauth.IssuerFor(os.Getenv("LUMOAUTH_URL"), os.Getenv("LUMOAUTH_ORG_ID"))
	clientID := os.Getenv("CLIENT_ID")

	// The signer holds the private key. The key ID tells LumoAuth which of
	// the registered public keys verifies the signature.
	signer, err := lumoauth.LoadClientAssertionSigner(os.Getenv("CLIENT_PRIVATE_KEY"), lumoauth.ClientAssertionOptions{KeyID: os.Getenv("CLIENT_KEY_ID")})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("key: %s, kid %s\n", signer.Algorithm(), signer.KeyID())

	// The client credentials grant, with the assertion in place of the
	// secret. The SDK has the call on a client that holds an API key, a
	// token or a secret; this application holds a key only, so it is a
	// plain POST.
	tokenRequest := func(assertion string) (int, map[string]any) {
		response, err := http.PostForm(issuer+"/oauth/token", url.Values{
			"grant_type":            {"client_credentials"},
			"client_id":             {clientID},
			"client_assertion_type": {lumoauth.ClientAssertionType},
			"client_assertion":      {assertion},
			"scope":                 {"payroll:read"},
		})
		if err != nil {
			log.Fatal(err)
		}
		defer response.Body.Close()
		var body map[string]any
		json.NewDecoder(response.Body).Decode(&body)
		return response.StatusCode, body
	}
	status := func(assertion string) string {
		code, body := tokenRequest(assertion)
		if code == http.StatusOK {
			return "200"
		}
		return fmt.Sprintf("%d %v", code, body["error"])
	}
	sign := func(signer *lumoauth.ClientAssertionSigner, audience string) string {
		assertion, err := signer.Assertion(clientID, audience)
		if err != nil {
			log.Fatal(err)
		}
		return assertion
	}

	// 1. A new assertion for each request: iss and sub are the client ID,
	//    aud is the issuer, and it is valid for 60 seconds.
	assertion := sign(signer, issuer)
	code, token := tokenRequest(assertion)
	if code != http.StatusOK {
		log.Fatalf("The token request failed: %d %v", code, token["error_description"])
	}
	fmt.Printf("token: %v, scope %v, no secret sent\n", token["token_type"], token["scope"])

	// 2. An assertion works once. A copy of it is refused.
	fmt.Printf("the same assertion again: %s\n", status(assertion))

	// 3. The audience is the issuer alone. An assertion for the address of
	//    the token endpoint is refused, so it cannot be replayed at another server.
	fmt.Printf("an assertion for the token endpoint: %s\n", status(sign(signer, issuer+"/oauth/token")))

	// 4. A key that is not registered for the application is refused.
	other, err := lumoauth.GenerateClientAssertionSigner("RS256", os.Getenv("CLIENT_KEY_ID"))
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("an assertion signed with another key: %s\n", status(sign(other, issuer)))
}
