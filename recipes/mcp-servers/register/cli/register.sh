#!/bin/sh
# Register an MCP server in LumoAuth with the lumo CLI, then read its security
# posture and the metadata that an MCP client reads.
#
#   sh mcp-servers/register/cli/register.sh
#
# It needs the lumo CLI and jq. Sign in with `lumo login`, or set LUMO_API_KEY
# and LUMO_ORG. The API key needs the scopes admin:agents:read and
# admin:agents:write.
set -eu

# The resource URI is the exact address that clients connect to.
RESOURCE="${MCP_RESOURCE_URI:-http://localhost:3000/mcp}"

# 1. Register the server, unless an earlier run did. The CLI has no command
#    that registers a server, so `lumo api` calls the Admin API.
SERVER_ID=$(lumo api GET /mcp/servers --query limit=100 -o json | jq -r --arg uri "$RESOURCE" '.data[] | select(.resource_uri == $uri) | .server_id')
if [ -z "$SERVER_ID" ]; then
  SERVER_ID=$(lumo api POST /mcp/servers -o json --data "{
    \"name\": \"Invoices\",
    \"description\": \"Reads and refunds invoices.\",
    \"resource_uri\": \"$RESOURCE\",
    \"endpoint_url\": \"$RESOURCE\",
    \"scopes_supported\": [\"invoices:read\", \"invoices:refund\"],
    \"basic_scopes\": [\"invoices:read\"],
    \"scope_descriptions\": {\"invoices:read\": \"Read invoices.\", \"invoices:refund\": \"Refund an invoice.\"},
    \"require_dpop\": false,
    \"token_lifetime\": 3600
  }" | jq -r '.data.server_id')
fi
echo "server: $SERVER_ID"

# 2. The security posture: one result for each check.
lumo api GET "/mcp/servers/$SERVER_ID" -o json | jq -r '.data.posture
  | "posture: \(.label), \(.passes) of \(.applicable) checks pass",
    (.checks[] | select(.status != "pass") | "  \(.status): \(.label)")'

# 3. The metadata that a client reads.
lumo mcp discovery "$SERVER_ID" | jq -r '
  "resource: \(.resource)",
  "authorization server: \(.authorization_servers[0])",
  "scopes: \(.scopes_supported | join(" "))"'
