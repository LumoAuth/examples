// Sign in from a command-line tool with the device flow. The tool shows a
// code, the person approves it in a browser on any device, and the tool
// receives the tokens.
//
//	go run ./sign-in/device-flow/go
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

var api = os.Getenv("LUMOAUTH_URL") + "/orgs/" + os.Getenv("LUMOAUTH_ORG_ID") + "/api/v1"

// post sends a form and decodes the JSON answer. The SDK has no call for the
// device grant, so the first two requests are plain HTTP.
func post(path string, form url.Values, out any) (bool, error) {
	resp, err := http.PostForm(api+path, form)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusOK, json.NewDecoder(resp.Body).Decode(out)
}

// save keeps the tokens in a file that only this user can read.
func save(file string, tokens *lumoauth.TokenResponse) {
	data, _ := json.Marshal(tokens)
	if err := os.WriteFile(file, data, 0o600); err != nil {
		log.Fatal(err)
	}
}

func main() {
	clientID := os.Getenv("LUMOAUTH_CLIENT_ID")
	tokenFile := os.Getenv("TOKEN_FILE")
	if tokenFile == "" {
		tokenFile = "device-tokens.json"
	}

	// 1. Ask for a device code and show the person where to approve it.
	var device struct {
		DeviceCode              string `json:"device_code"`
		UserCode                string `json:"user_code"`
		VerificationURI         string `json:"verification_uri"`
		VerificationURIComplete string `json:"verification_uri_complete"`
		ExpiresIn               int    `json:"expires_in"`
		Interval                int    `json:"interval"`
		Error                   string `json:"error"`
	}
	ok, err := post("/oauth/device_authorization", url.Values{"client_id": {clientID}, "scope": {"openid profile email"}}, &device)
	if err != nil || !ok {
		log.Fatalf("device_authorization: %v %s", err, device.Error)
	}
	fmt.Printf("Open %s and enter the code %s\n", device.VerificationURI, device.UserCode)
	fmt.Printf("Or open %s\n", device.VerificationURIComplete)

	// 2. Ask the token endpoint until the person has decided. LumoAuth answers
	//    authorization_pending until then, and slow_down when the tool asks too often.
	interval := device.Interval
	if interval == 0 {
		interval = 5
	}
	fmt.Printf("Waiting for approval. The code expires in %d seconds.\n", device.ExpiresIn)
	var tokens struct {
		lumoauth.TokenResponse
		Error string `json:"error"`
	}
	for {
		time.Sleep(time.Duration(interval) * time.Second)
		ok, err := post("/oauth/token", url.Values{
			"grant_type":  {"urn:ietf:params:oauth:grant-type:device_code"},
			"device_code": {device.DeviceCode},
			"client_id":   {clientID},
		}, &tokens)
		if err != nil {
			log.Fatal(err)
		}
		if ok {
			break
		}
		if tokens.Error == "slow_down" {
			interval += 5
			fmt.Printf("slow_down: asking every %d seconds now\n", interval)
		} else if tokens.Error != "authorization_pending" {
			// access_denied: the person chose Deny. expired_token: nobody decided in time.
			fmt.Printf("Sign-in ended: %s\n", tokens.Error)
			os.Exit(1)
		}
	}

	// 3. Keep the tokens.
	save(tokenFile, &tokens.TokenResponse)
	fmt.Printf("Approved. The access token expires in %d seconds. Tokens saved in %s\n", tokens.ExpiresIn, tokenFile)

	// 4. The SDK reads the profile with the new access token, and gets a new
	//    access token with the refresh token when the old one expires.
	client, err := lumoauth.New(lumoauth.WithAccessToken(tokens.AccessToken))
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()
	user, err := client.Auth.UserInfo(ctx, "")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Signed in as %s\n", user.Email)

	refreshed, err := client.Auth.RefreshToken(ctx, lumoauth.RefreshTokenParams{RefreshToken: tokens.RefreshToken, ClientID: clientID})
	if err != nil {
		log.Fatal(err)
	}
	save(tokenFile, refreshed)
	changed := "no"
	if refreshed.RefreshToken != tokens.RefreshToken {
		changed = "yes"
	}
	fmt.Printf("Refreshed. New access token for %d seconds, new refresh token: %s\n", refreshed.ExpiresIn, changed)
}
