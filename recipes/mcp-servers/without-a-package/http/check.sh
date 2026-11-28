#!/bin/sh
# Calls an MCP server three ways with curl: without a token, with the token of
# an agent, and for a tool that the token does not cover. It works against
# each server of this recipe.
#
#   sh mcp-servers/without-a-package/http/check.sh
#
# Start a server first, in another terminal. Needs curl and jq.
set -eu

MCP_URL="${MCP_URL:-http://localhost:3000/mcp}"
API="${LUMOAUTH_URL:-https://app.lumoauth.dev}/orgs/$LUMOAUTH_ORG_ID/api/v1"

# 1. Without a token, the server answers 401 and says where its metadata is.
headers=$(curl -s -o /dev/null -D - -X POST "$MCP_URL" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | tr -d '\r')
status=$(printf '%s\n' "$headers" | head -n 1 | cut -d ' ' -f 2)
challenge=$(printf '%s\n' "$headers" | sed -n 's/^[Ww][Ww][Ww]-[Aa]uthenticate: //p')
echo "no token: $status $challenge"

# The metadata names the resource. A token must be issued for exactly that resource.
metadata_url=$(printf '%s' "$challenge" | sed 's/.*resource_metadata="\([^"]*\)".*/\1/')
resource=$(curl -s "$metadata_url" | jq -r .resource)

# 2. A test token of the agent from the Admin API. An agent that runs by itself
#    asks the token endpoint with its own credential instead.
token=$(curl -s -X POST "$API/admin/agents/$MCP_AGENT_ID/token" \
  -H "X-API-Key: $LUMOAUTH_API_KEY" -H 'Content-Type: application/json' \
  -d "{\"resource\":\"$resource\",\"expiresIn\":300}" | jq -r .data.accessToken)

# One JSON-RPC request with the token. More curl options may follow the body.
rpc() {
  body=$1
  shift
  curl -s -X POST "$MCP_URL" -H "Authorization: Bearer $token" \
    -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$body" "$@"
}

echo "tools: $(rpc '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | jq -r '[.result.tools[].name] | sort | join(", ")')"
echo "list_invoices: $(rpc '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_invoices","arguments":{}}}' | jq -r '.result.content[0].text')"

# 3. The agent holds invoices:read only. The refund needs invoices:refund, so
#    the server answers 403 and names the missing scope.
refund=$(rpc '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"refund","arguments":{"invoice_id":"INV-1001"}}}' -o /dev/null -D - | tr -d '\r')
echo "refund: $(printf '%s\n' "$refund" | head -n 1 | cut -d ' ' -f 2) $(printf '%s\n' "$refund" | sed -n 's/^[Ww][Ww][Ww]-[Aa]uthenticate: //p')"
