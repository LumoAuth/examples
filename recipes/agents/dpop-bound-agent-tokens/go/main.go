// An agent binds its token to a key that it creates at start, and proves
// with each call that it holds that key.
//
//	go run ./agents/dpop-bound-agent-tokens/go
package main

import (
	"context"
	"fmt"
	"log"
	"net/http"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	// 1. A new key for this process. It stays in memory and is never stored.
	signer, err := lumoauth.NewDPoPSigner()
	if err != nil {
		log.Fatal(err)
	}

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{DPoP: signer})
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()

	// 2. The token request carries a proof, so LumoAuth binds the token to the key.
	token, err := agent.Authenticate(ctx)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("token type: %s\n", agent.TokenType())
	fmt.Printf("key thumbprint: %s\n", signer.Thumbprint())

	// 3. A call with the token and a new proof. The proof names the method, the
	//    address and the token, so it is of no use for another call.
	url := fmt.Sprintf("%s/orgs/%s/api/v1/agents/me", agent.BaseURL(), agent.OrgID())
	withProof, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err := signer.AuthorizeRequest(withProof, token); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("with a proof: %d\n", status(withProof))

	// 4. The same token without a proof, as a thief would send it.
	withoutProof, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	withoutProof.Header.Set("Authorization", "Bearer "+token)
	fmt.Printf("without a proof: %d\n", status(withoutProof))
}

func status(req *http.Request) int {
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Fatal(err)
	}
	resp.Body.Close()
	return resp.StatusCode
}
