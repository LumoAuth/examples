// Starts the Reports API, then calls it with a token for this API, with a
// token for another API, and with no token.
//
//	go run ./oauth/verify-access-tokens/go
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
)

var issuer = os.Getenv("LUMOAUTH_URL") + "/orgs/" + os.Getenv("LUMOAUTH_ORG_ID") + "/api/v1"

// A client asks for a token for one API: `resource` becomes the audience.
func tokenFor(resource string) string {
	form := url.Values{"grant_type": {"client_credentials"}, "scope": {"reports:read"}, "resource": {resource}}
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
	return answer.AccessToken
}

func request(label, method, address, token string) {
	request, _ := http.NewRequest(method, address, nil)
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		log.Fatal(err)
	}
	defer response.Body.Close()
	// A refused request has `error` and `error_description` in its body.
	text := ""
	if response.StatusCode < 400 {
		body, _ := io.ReadAll(response.Body)
		text = string(body)
	}
	fmt.Println(strings.TrimSpace(fmt.Sprintf("%s -> %d %s", label, response.StatusCode, text)))
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "4000"
	}
	listener, err := net.Listen("tcp", "localhost:"+port)
	if err != nil {
		log.Fatal(err)
	}
	go http.Serve(listener, newAPI(issuer))

	address := "http://localhost:" + port + "/reports"
	mine := tokenFor(apiResource())
	other := tokenFor("https://billing.example.com")
	request("GET /reports, token for this API", "GET", address, mine)
	request("POST /reports, the same token", "POST", address, mine)
	request("GET /reports, token for another API", "GET", address, other)
	request("GET /reports, no token", "GET", address, "")
}
