// An agent gets an AAuth token for one API and signs a request with its own
// key. The API, which AAuth calls the resource, verifies the token and the
// signature. One program plays both parts, so that you can read the whole
// exchange in one file.
//
//	go run ./agents/aauth-signed-requests/go
package main

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const keyID = "key-1"

var (
	agentID    = env("AAUTH_AGENT", "https://supplier-lookup.example.com")
	resourceID = env("AAUTH_RESOURCE", "https://suppliers.example.com")
	ctx        = context.Background()
)

func main() {
	// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
	agent, err := lumoauth.NewAAuthClient(lumoauth.AAuthConfig{
		AgentIdentifier: agentID,
		PrivateKeyPEM:   os.Getenv("LUMOAUTH_AGENT_PRIVATE_KEY"),
		Kid:             keyID,
	})
	check(err)
	thumbprint, err := agent.PublicJWKThumbprint()
	check(err)

	// 3. The agent sends both tokens to LumoAuth in a signed request, and
	//    receives an auth token for this resource. The token carries its key.
	//    The scope of the auth token comes from the resource token.
	authorization, err := agent.RequestAuthToken(ctx, lumoauth.AuthTokenParams{
		AgentToken:    agentToken(agent),
		ResourceToken: resourceToken(agent.Issuer(), agentID, thumbprint),
	})
	check(err)
	if authorization.AuthorizationRequired {
		log.Fatal(`A person must approve first. See "Before you start".`)
	}
	fmt.Printf("auth token: %s, valid for %d seconds\n", authorization.TokenType, authorization.ExpiresIn)

	// 4. The agent signs one request: the method, the address, the digest of
	//    the body and the Authorization header.
	url := resourceID + "/v1/suppliers/search"
	body := []byte(`{"name":"Northwind Labs"}`)
	bearer := "Bearer " + authorization.AuthToken
	headers, err := agent.SignRequest("POST", url, lumoauth.SignOptions{Body: body, Authorization: bearer})
	check(err)
	headers["Authorization"] = bearer
	fmt.Println("signed:", strings.ReplaceAll(regexp.MustCompile(`\(([^)]*)\)`).FindStringSubmatch(headers["Signature-Input"])[1], `"`, ""))

	fmt.Println("request as signed:", verifyRequest(agent.Issuer(), "POST", url, headers, body))

	// 6. Somebody changes the body on the way. The signature still covers the
	//    old digest, so the resource refuses the request.
	changed := bytes.Replace(body, []byte("Northwind Labs"), []byte("Northwind Labz"), 1)
	fmt.Println("request after a change:", verifyRequest(agent.Issuer(), "POST", url, headers, changed))
}

// ----- The agent -----

//  1. The agent token says which key signs the requests of the agent. The
//     agent signs this JWT itself, with a key of its registered key set.
func agentToken(agent *lumoauth.AAuthClient) string {
	jwk, err := agent.PublicJWK()
	check(err)
	now := time.Now().Unix()
	header := map[string]any{"typ": "agent+jwt", "alg": "EdDSA", "kid": keyID}
	claims := map[string]any{
		"iss": agentID,
		"sub": agentID + "/session/main",
		"aud": agent.Issuer(),
		"iat": now,
		"exp": now + 300,
		"jti": rand.Text(),
		"cnf": map[string]any{"jwk": jwk},
	}
	input := segment(header) + "." + segment(claims)
	key, err := lumoauth.LoadPrivateKey(os.Getenv("LUMOAUTH_AGENT_PRIVATE_KEY"))
	check(err)
	signature, err := key.Sign(rand.Reader, []byte(input), crypto.Hash(0))
	check(err)
	return input + "." + base64.RawURLEncoding.EncodeToString(signature)
}

// ----- The resource -----

//  2. The resource asks LumoAuth for a resource token. The token names the
//     agent, the key of the agent and the scope that the resource allows.
//     The resource signs this request with its own key.
func resourceToken(issuer, agentIdentifier, agentKeyThumbprint string) string {
	url := issuer + "/aauth/resource/token"
	body, _ := json.Marshal(map[string]string{
		"resource":  resourceID,
		"agent":     agentIdentifier,
		"agent_jkt": agentKeyThumbprint,
		"scope":     "suppliers:read",
	})
	headers, err := lumoauth.SignRequest(os.Getenv("RESOURCE_PRIVATE_KEY"), "POST", url, lumoauth.SignOptions{Body: body})
	check(err)
	request, _ := http.NewRequest("POST", url, bytes.NewReader(body))
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	answer, err := http.DefaultClient.Do(request)
	check(err)
	defer answer.Body.Close()
	var result struct {
		ResourceToken string `json:"resource_token"`
	}
	if answer.StatusCode != http.StatusOK {
		log.Fatalf("The resource token was refused: %s", answer.Status)
	}
	check(json.NewDecoder(answer.Body).Decode(&result))
	return result.ResourceToken
}

//  5. The resource verifies a request. It checks the auth token, the digest
//     of the body, and that the key of the token signed this request.
func verifyRequest(issuer, method, url string, headers map[string]string, body []byte) string {
	token := strings.TrimPrefix(headers["Authorization"], "Bearer ")
	claims, err := lumoauth.VerifyAuthToken(ctx, token, lumoauth.VerifyOptions{Issuer: issuer, Resource: resourceID})
	if err != nil {
		return "refused: " + err.Error()
	}

	if headers["Content-Digest"] != lumoauth.ContentDigestSHA256(body) {
		return "refused: the body does not match its digest"
	}

	// The signature must cover the parts that matter, and it must be recent.
	match := regexp.MustCompile(`^sig1=\(([^)]*)\);created=(\d+);nonce="[^"]+"$`).FindStringSubmatch(headers["Signature-Input"])
	if match == nil {
		return "refused: the signature input has an unknown form"
	}
	components := strings.Fields(strings.ReplaceAll(match[1], `"`, ""))
	for _, name := range []string{"@method", "@authority", "@path", "content-digest", "authorization"} {
		if !slices.Contains(components, name) {
			return "refused: the signature does not cover " + name
		}
	}
	created, _ := strconv.ParseInt(match[2], 10, 64)
	if math.Abs(float64(time.Now().Unix()-created)) > 60 {
		return "refused: the signature is too old"
	}

	// The SDK rebuilds the text that the agent signed, from the request as
	// it arrived, and checks it with the key of the token.
	request, _ := http.NewRequest(method, url, bytes.NewReader(body))
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	if err := claims.VerifyProofOfPossession(request, body); err != nil {
		return "refused: the signature does not fit the key of the token"
	}

	return fmt.Sprintf("accepted, agent %s, scope %s", claims.Agent, claims.Scope)
}

func segment(value any) string {
	data, _ := json.Marshal(value)
	return base64.RawURLEncoding.EncodeToString(data)
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
