// Point the SDK at the custom domain of your organization, and compare its
// addresses with the discovery document that LumoAuth serves there.
//
//	go run ./sign-in/custom-domain/go
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	// One option. With a custom domain, no address carries /orgs/<organization>,
	// and the base URL and the organization are not used. Without one, the SDK
	// uses the platform address. New also reads LUMOAUTH_API_KEY: the client
	// needs a credential, and this program sends no request with it.
	client, err := lumoauth.New(lumoauth.WithCustomDomain(os.Getenv("LUMOAUTH_CUSTOM_DOMAIN")))
	if err != nil {
		log.Fatal(err)
	}

	issuer, err := client.Issuer()
	if err != nil {
		log.Fatal(err)
	}
	url, err := client.Auth.AuthorizationURL(lumoauth.AuthorizationURLParams{
		ClientID:    os.Getenv("LUMOAUTH_CLIENT_ID"),
		RedirectURI: "http://localhost:3000/auth/callback",
	})
	if err != nil {
		log.Fatal(err)
	}
	signIn, _, _ := strings.Cut(url, "?")
	fmt.Printf("Issuer: %s\n", issuer)
	fmt.Printf("Sign-in address: %s\n", signIn)

	// The issuer names the place of the discovery document, on both kinds of address.
	discovery := issuer + "/.well-known/openid-configuration"
	resp, err := http.Get(discovery)
	if err != nil {
		log.Fatal(err)
	}
	defer resp.Body.Close()
	var metadata struct {
		Issuer                string `json:"issuer"`
		AuthorizationEndpoint string `json:"authorization_endpoint"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&metadata); err != nil {
		log.Fatal(err)
	}
	yes := map[bool]string{true: "yes", false: "no"}
	fmt.Printf("Discovery document: %s\n", discovery)
	fmt.Printf("Same issuer in the discovery document: %s\n", yes[metadata.Issuer == issuer])
	fmt.Printf("Same sign-in address in the discovery document: %s\n", yes[metadata.AuthorizationEndpoint == signIn])
}
