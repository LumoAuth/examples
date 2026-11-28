// A workload exchanges the token of its platform for a LumoAuth token of the
// agent. In a pod, the manifest sets the variables and mounts the token file.
//
//	go run ./agents/kubernetes-and-cloud-workloads/go
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
)

func main() {
	agentID := os.Getenv("AGENT_ID")
	api := fmt.Sprintf("%s/orgs/%s/api/v1", os.Getenv("LUMOAUTH_URL"), os.Getenv("LUMOAUTH_ORG_ID"))

	// 1. Read the token of the platform. On Kubernetes it is a file that the
	//    kubelet renews. On another platform, only this step changes.
	tokenFile := os.Getenv("WORKLOAD_TOKEN_FILE")
	if tokenFile == "" {
		tokenFile = "/var/run/secrets/lumoauth/token"
	}
	platformToken, err := os.ReadFile(tokenFile)
	if err != nil {
		log.Fatal(err)
	}

	// 2. Send it to the attestation endpoint of the agent. LumoAuth checks the
	//    signature of the cluster, the audience, the namespace and the service account.
	//    The SDK has no call for this endpoint, so this is a plain request.
	body, _ := json.Marshal(map[string]string{"attestation_token": strings.TrimSpace(string(platformToken))})
	answer, err := http.Post(api+"/agents/"+agentID+"/attest", "application/json", bytes.NewReader(body))
	if err != nil {
		log.Fatal(err)
	}
	defer answer.Body.Close()
	var token struct {
		AccessToken string `json:"access_token"`
		TokenType   string `json:"token_type"`
		ExpiresIn   int    `json:"expires_in"`
		Scope       string `json:"scope"`
		Identity    struct {
			Subject string `json:"subject"`
		} `json:"identity"`
		Error string `json:"error"`
	}
	if err := json.NewDecoder(answer.Body).Decode(&token); err != nil {
		log.Fatal(err)
	}
	if answer.StatusCode != http.StatusOK {
		// The answer never says which check failed. The audit log of the organization does.
		fmt.Printf("refused: %s\n", token.Error)
		os.Exit(1)
	}
	fmt.Printf("workload: %s\n", token.Identity.Subject)
	fmt.Printf("token: %s, valid for %d seconds\n", token.TokenType, token.ExpiresIn)
	fmt.Printf("scope: %s\n", token.Scope)

	// 3. Use the token like the token of any other agent.
	request, _ := http.NewRequest(http.MethodGet, api+"/agents/me", nil)
	request.Header.Set("Authorization", "Bearer "+token.AccessToken)
	me, err := http.DefaultClient.Do(request)
	if err != nil {
		log.Fatal(err)
	}
	defer me.Body.Close()
	var identity struct {
		Identity struct {
			AgentID string `json:"agent_id"`
			Status  string `json:"status"`
		} `json:"identity"`
	}
	if err := json.NewDecoder(me.Body).Decode(&identity); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("agent: %s (%s)\n", identity.Identity.AgentID, identity.Identity.Status)
}
