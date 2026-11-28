// Ask for a token for one API, then show which API accepts it.
//
//	go run ./oauth/resource-indicators/go
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const (
	orders  = "https://orders.example.com"
	billing = "https://billing.example.com"
)

func main() {
	issuer := os.Getenv("LUMOAUTH_URL") + "/orgs/" + os.Getenv("LUMOAUTH_ORG_ID") + "/api/v1"

	// The client names the API in the token request. The SDK has no parameter
	// for `resource` in this grant, so the request is a plain POST.
	form := url.Values{"grant_type": {"client_credentials"}, "scope": {"orders:read"}, "resource": {orders}}
	request, _ := http.NewRequest("POST", issuer+"/oauth/token", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.SetBasicAuth(os.Getenv("CLIENT_ID"), os.Getenv("CLIENT_SECRET"))
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		log.Fatal(err)
	}
	defer response.Body.Close()
	var answer struct {
		AccessToken string `json:"access_token"`
	}
	if json.NewDecoder(response.Body).Decode(&answer); answer.AccessToken == "" {
		log.Fatalf("The token request failed: %s", response.Status)
	}
	fmt.Printf("requested resource: %s\n", orders)

	// Each API verifies the token with its own identifier as the audience.
	for _, api := range [][2]string{{"orders API", orders}, {"billing API", billing}} {
		claims, err := lumoauth.VerifyAccessToken(context.Background(), answer.AccessToken, lumoauth.AccessTokenVerifyOptions{Issuer: issuer, Resource: api[1]})
		if err != nil {
			fmt.Printf("%s: refused\n", api[0])
			continue
		}
		fmt.Printf("%s: accepted, audience %s\n", api[0], strings.Join(claims.Audience, " "))
	}
}
