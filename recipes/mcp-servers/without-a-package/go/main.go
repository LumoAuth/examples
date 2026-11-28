// An MCP server with no LumoAuth package: Go's net/http and the JWT library
// lestrrat-go/jwx. It serves the metadata, answers with the 401 challenge,
// verifies each token and checks the scope of each tool.
//
//	go run ./mcp-servers/without-a-package/go
//
// It listens on http://localhost:3000/mcp, the resource URI of the registration.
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

	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jws"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

type tool struct {
	scope  string
	schema map[string]any
	run    func(args map[string]any) string
}

var tools = map[string]tool{
	"list_invoices": {"invoices:read", map[string]any{"type": "object", "properties": map[string]any{}},
		func(map[string]any) string { return "INV-1001 Northwind Labs 1200, INV-1002 Acme 300" }},
	"refund": {"invoices:refund", map[string]any{"type": "object", "properties": map[string]any{"invoice_id": map[string]any{"type": "string"}}, "required": []string{"invoice_id"}},
		func(args map[string]any) string { return fmt.Sprintf("Refunded %v", args["invoice_id"]) }},
}

func getJSON(target string, into any) {
	response, err := http.Get(target)
	if err != nil {
		log.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		log.Fatalf("%s answered %d", target, response.StatusCode)
	}
	if err := json.NewDecoder(response.Body).Decode(into); err != nil {
		log.Fatal(err)
	}
}

// covered compares scopes exactly. LumoAuth adds one rule: a granted scope
// that ends in ":*" covers the scopes under it.
func covered(needed string, granted []string) bool {
	for _, g := range granted {
		if g == needed || (strings.HasSuffix(g, ":*") && g != ":*" && strings.HasPrefix(needed, strings.TrimSuffix(g, "*"))) {
			return true
		}
	}
	return false
}

func main() {
	ctx := context.Background()
	lumoauthURL := strings.TrimRight(os.Getenv("LUMOAUTH_URL"), "/")
	if lumoauthURL == "" {
		lumoauthURL = "https://app.lumoauth.dev"
	}
	issuer := lumoauthURL + "/orgs/" + os.Getenv("LUMOAUTH_ORG_ID") + "/api/v1"

	// 1. LumoAuth publishes the metadata of the registration. This server
	//    serves the same document at its own address, where MCP clients look for it.
	var metadata map[string]any
	getJSON(issuer+"/.well-known/oauth-protected-resource/mcp/"+os.Getenv("LUMOAUTH_MCP_SERVER_ID"), &metadata)
	resourceURI := metadata["resource"].(string)
	resource, _ := url.Parse(resourceURI)
	metadataPath := "/.well-known/oauth-protected-resource" + resource.Path
	metadataURL := resource.Scheme + "://" + resource.Host + metadataPath
	var basic []string
	for _, s := range metadata["scopes_supported"].([]any) {
		basic = append(basic, s.(string))
	}

	// The issuer's own metadata names the key set. Never build that path yourself.
	issuerURL, _ := url.Parse(issuer)
	var server struct {
		Issuer  string `json:"issuer"`
		JWKSURI string `json:"jwks_uri"`
	}
	getJSON(issuerURL.Scheme+"://"+issuerURL.Host+"/.well-known/oauth-authorization-server"+issuerURL.Path, &server)
	if server.Issuer != issuer {
		log.Fatalf("The metadata names the issuer %s, not %s.", server.Issuer, issuer)
	}
	cache := jwk.NewCache(ctx)
	if err := cache.Register(server.JWKSURI); err != nil {
		log.Fatal(err)
	}
	keys := jwk.NewCachedSet(cache, server.JWKSURI)

	send := func(w http.ResponseWriter, status int, body any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(body)
	}

	// 2. A request without a valid token gets 401, with the address of the metadata.
	challenge := func(w http.ResponseWriter, status int, errorCode, description, scope string) {
		var parts []string
		if errorCode != "" {
			parts = append(parts, fmt.Sprintf(`error="%s"`, errorCode))
		}
		if description != "" {
			parts = append(parts, fmt.Sprintf(`error_description="%s"`, description))
		}
		if scope == "" {
			scope = strings.Join(basic, " ")
		}
		parts = append(parts, fmt.Sprintf(`resource_metadata="%s"`, metadataURL), fmt.Sprintf(`scope="%s"`, scope))
		w.Header().Set("WWW-Authenticate", "Bearer "+strings.Join(parts, ", "))
		if errorCode == "" {
			errorCode = "invalid_request"
		}
		send(w, status, map[string]string{"error": errorCode})
	}

	// 3. The token check: signature from the key set, type, issuer, audience, expiry.
	verify := func(token string) (jwt.Token, error) {
		message, err := jws.Parse([]byte(token))
		if err != nil {
			return nil, err
		}
		if message.Signatures()[0].ProtectedHeaders().Type() != "at+jwt" {
			return nil, fmt.Errorf("not an access token")
		}
		return jwt.Parse([]byte(token), jwt.WithKeySet(keys), jwt.WithValidate(true),
			jwt.WithIssuer(issuer), jwt.WithAudience(resourceURI))
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET "+metadataPath, func(w http.ResponseWriter, r *http.Request) { send(w, http.StatusOK, metadata) })
	mux.HandleFunc(resource.Path, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			send(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
			return
		}
		// A browser page of another site must not reach a server on your machine.
		if origin := r.Header.Get("Origin"); origin != "" && origin != resource.Scheme+"://"+resource.Host {
			send(w, http.StatusForbidden, map[string]string{"error": "origin_not_allowed"})
			return
		}
		bearer, found := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !found || bearer == "" {
			challenge(w, http.StatusUnauthorized, "", "", "")
			return
		}
		claims, err := verify(bearer)
		if err != nil {
			challenge(w, http.StatusUnauthorized, "invalid_token", "the token is not valid for this server", "")
			return
		}

		var message struct {
			ID     any    `json:"id"`
			Method string `json:"method"`
			Params struct {
				ProtocolVersion string         `json:"protocolVersion"`
				Name            string         `json:"name"`
				Arguments       map[string]any `json:"arguments"`
			} `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&message); err != nil {
			send(w, http.StatusBadRequest, map[string]string{"error": "parse_error"})
			return
		}
		if message.ID == nil {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		reply := func(result any) {
			send(w, http.StatusOK, map[string]any{"jsonrpc": "2.0", "id": message.ID, "result": result})
		}
		fail := func(code int, text string) {
			send(w, http.StatusOK, map[string]any{"jsonrpc": "2.0", "id": message.ID, "error": map[string]any{"code": code, "message": text}})
		}

		switch message.Method {
		case "initialize":
			reply(map[string]any{
				"protocolVersion": message.Params.ProtocolVersion,
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]any{"name": "invoices", "version": "1.0.0"},
			})
		case "tools/list":
			list := []map[string]any{}
			for _, name := range []string{"list_invoices", "refund"} {
				list = append(list, map[string]any{"name": name, "inputSchema": tools[name].schema})
			}
			reply(map[string]any{"tools": list})
		case "tools/call":
			t, ok := tools[message.Params.Name]
			if !ok {
				fail(-32602, "Unknown tool")
				return
			}
			// 4. The scope of the tool. A valid token without it gets 403, which
			//    names the scope, so that the client can ask the person for it.
			scope, _ := claims.Get("scope")
			text, _ := scope.(string)
			if !covered(t.scope, strings.Fields(text)) {
				challenge(w, http.StatusForbidden, "insufficient_scope", "", t.scope)
				return
			}
			reply(map[string]any{"content": []map[string]any{{"type": "text", "text": t.run(message.Params.Arguments)}}})
		default:
			fail(-32601, "Method not found")
		}
	})

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}
	log.Fatal(http.ListenAndServe("localhost:"+port, mux))
}
