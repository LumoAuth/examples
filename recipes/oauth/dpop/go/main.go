// Starts the Ledger API, gets a token that is bound to a key, and calls the
// API with it. Then it plays a thief: a copied request and a stolen token.
//
//	go run ./oauth/dpop/go
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	issuer := os.Getenv("LUMOAUTH_URL") + "/orgs/" + os.Getenv("LUMOAUTH_ORG_ID") + "/api/v1"
	port := os.Getenv("PORT")
	if port == "" {
		port = "4000"
	}
	listener, err := net.Listen("tcp", "localhost:"+port)
	if err != nil {
		log.Fatal(err)
	}
	go http.Serve(listener, newLedgerAPI(issuer))
	ledger := "http://localhost:" + port + "/balance"

	// 1. The client makes a key pair. The private key never leaves the client.
	signer, err := lumoauth.NewDPoPSigner()
	if err != nil {
		log.Fatal(err)
	}

	// send makes a request with a new proof. A refusal with a DPoP-Nonce
	// header asks for a nonce: RememberNonce stores it, and the request
	// goes once more with a new proof.
	send := func(build func() *http.Request) (*http.Response, int) {
		response := do(build())
		if response.StatusCode >= 400 && signer.RememberNonce(response) {
			response.Body.Close()
			return do(build()), 2
		}
		return response, 1
	}

	// 2. The token request carries a proof. The SDK call for client
	//    credentials has no `resource`, so the request is a plain POST with
	//    the SDK's proof.
	form := url.Values{
		"grant_type":    {"client_credentials"},
		"client_id":     {os.Getenv("CLIENT_ID")},
		"client_secret": {os.Getenv("CLIENT_SECRET")},
		"scope":         {"ledger:read"},
		"resource":      {"https://ledger.example.com"},
	}
	response, _ := send(func() *http.Request {
		request, _ := http.NewRequest("POST", issuer+"/oauth/token", strings.NewReader(form.Encode()))
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		proof, err := signer.Proof("POST", issuer+"/oauth/token")
		if err != nil {
			log.Fatal(err)
		}
		request.Header.Set(lumoauth.DPoPHeader, proof)
		return request
	})
	var tokens struct {
		AccessToken string `json:"access_token"`
		TokenType   string `json:"token_type"`
	}
	json.NewDecoder(response.Body).Decode(&tokens)
	if tokens.AccessToken == "" {
		log.Fatalf("The token request failed: %s", response.Status)
	}
	token := tokens.AccessToken
	// The token names the key by its thumbprint, in the claim cnf.jkt.
	var claims struct {
		Cnf struct {
			JKT string `json:"jkt"`
		} `json:"cnf"`
	}
	jwtPayload(token, &claims)
	fmt.Printf("token: %s, bound to this key: %s\n", tokens.TokenType, yesNo(claims.Cnf.JKT == signer.Thumbprint()))

	// 3. Each call carries a new proof with the hash of the token. The API
	//    asks for a nonce first, and send() tries again with it.
	call := func() *http.Request {
		request, _ := http.NewRequest("GET", ledger, nil)
		if err := signer.AuthorizeRequest(request, token); err != nil {
			log.Fatal(err)
		}
		return request
	}
	balance, attempts := send(call)
	fmt.Printf("API: %d after %d requests, the first one got use_dpop_nonce\n", balance.StatusCode, attempts)

	// 4. A proof works once: whoever copies the request cannot send it again.
	copied := call()
	first := do(copied)
	again := do(copied.Clone(copied.Context()))
	fmt.Printf("the same request twice: %d, then %d %s\n", first.StatusCode, again.StatusCode, errorOf(again))

	// 5. A stolen token is of no use without the private key.
	thief, _ := lumoauth.NewDPoPSigner()
	thief.SetNonce(ledger, signer.Nonce(ledger))
	stolen, _ := http.NewRequest("GET", ledger, nil)
	thief.AuthorizeRequest(stolen, token)
	answer := do(stolen)
	fmt.Printf("the token with a proof of another key: %d %s\n", answer.StatusCode, errorOf(answer))
	bearer, _ := http.NewRequest("GET", ledger, nil)
	bearer.Header.Set("Authorization", "Bearer "+token)
	answer = do(bearer)
	fmt.Printf("the token without a proof: %d %s\n", answer.StatusCode, errorOf(answer))
}

func do(request *http.Request) *http.Response {
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		log.Fatal(err)
	}
	return response
}

// errorOf reads the `error` of a refusal.
func errorOf(response *http.Response) string {
	defer response.Body.Close()
	var body struct {
		Error string `json:"error"`
	}
	json.NewDecoder(response.Body).Decode(&body)
	return body.Error
}

func yesNo(value bool) string {
	if value {
		return "yes"
	}
	return "no"
}
