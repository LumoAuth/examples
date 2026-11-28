// An agent gets a token for one MCP server and calls its tools.
//
//	go run ./mcp-clients/an-agent-calls-a-tool/go
//
// Start an MCP server first, in another terminal.
package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

var mcpURL = "http://localhost:3000/mcp"

// call sends one JSON-RPC request. The Go SDK has no MCP client, so the
// agent speaks the stateless form of MCP over HTTP: one POST for each call.
func call(token, method string, params any) (*http.Response, map[string]any) {
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	request, _ := http.NewRequest(http.MethodPost, mcpURL, bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json, text/event-stream")
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		log.Fatal(err)
	}
	defer response.Body.Close()
	raw, _ := io.ReadAll(response.Body)
	// A server may answer with JSON or with a stream of events. In a stream,
	// the answer is the data of the event.
	text := string(raw)
	if i := strings.LastIndex(text, "data: "); i >= 0 {
		text = strings.TrimSpace(text[i+len("data: "):])
	}
	var message map[string]any
	json.Unmarshal([]byte(text), &message)
	return response, message
}

func toolText(message map[string]any) (string, bool) {
	result, _ := message["result"].(map[string]any)
	content, _ := result["content"].([]any)
	isError, _ := result["isError"].(bool)
	if len(content) == 0 {
		return fmt.Sprint(message["error"]), true
	}
	return content[0].(map[string]any)["text"].(string), isError
}

func main() {
	ctx := context.Background()
	if value := os.Getenv("MCP_URL"); value != "" {
		mcpURL = value
	}

	// 1. Without a token, the server answers 401 and says where its metadata is.
	response, _ := call("", "tools/list", map[string]any{})
	fmt.Printf("no token: %d %s\n", response.StatusCode, response.Header.Get("WWW-Authenticate"))

	// 2. The agent asks LumoAuth for a token for this server. The address is
	//    the resource of the request, and it becomes the audience of the token.
	//    Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}
	token, err := agent.MCPToken(ctx, mcpURL)
	if err != nil {
		log.Fatal(err)
	}
	payload, _ := base64.RawURLEncoding.DecodeString(strings.Split(token, ".")[1])
	var claims struct {
		Aud any `json:"aud"`
	}
	json.Unmarshal(payload, &claims)
	fmt.Printf("token: audience %v\n", claims.Aud)

	// 3. The agent calls a tool with the token.
	_, who := call(token, "tools/call", map[string]any{"name": "whoami", "arguments": map[string]any{}})
	text, _ := toolText(who)
	fmt.Printf("whoami: %s\n", text)

	// 4. A refund needs a scope that the agent's capabilities do not cover.
	_, refund := call(token, "tools/call", map[string]any{"name": "refund", "arguments": map[string]any{"invoiceId": "INV-1001"}})
	text, refused := toolText(refund)
	if refused {
		text = "refused: " + text
	}
	fmt.Printf("refund: %s\n", text)
}
