#!/bin/sh
# Register an MCP server in LumoAuth with curl, then read its security posture
# and the metadata that an MCP client reads.
#
#   sh mcp-servers/register/http/register.sh
#
# It needs curl and jq. The API key needs the scopes admin:agents:read and
# admin:agents:write.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
# The resource URI is the exact address that clients connect to.
RESOURCE="${MCP_RESOURCE_URI:-http://localhost:3000/mcp}"

admin() {
  curl --silent --show-error --header "X-API-Key: $LUMOAUTH_API_KEY" --header "Content-Type: application/json" "$@"
}

# 1. Register the server, unless an earlier run did. The resource URI cannot
#    change later, and it is unique in the organization.
SERVER_ID=$(admin "$API/admin/mcp/servers?limit=100" | jq -r --arg uri "$RESOURCE" '.data[] | select(.resource_uri == $uri) | .server_id')
if [ -z "$SERVER_ID" ]; then
  SERVER_ID=$(admin "$API/admin/mcp/servers" --data @- <<JSON | jq -r '.data.server_id'
{
  "name": "Invoices",
  "description": "Reads and refunds invoices.",
  "resource_uri": "$RESOURCE",
  "endpoint_url": "$RESOURCE",
  "scopes_supported": ["invoices:read", "invoices:refund"],
  "basic_scopes": ["invoices:read"],
  "scope_descriptions": {"invoices:read": "Read invoices.", "invoices:refund": "Refund an invoice."},
  "require_dpop": false,
  "token_lifetime": 3600
}
JSON
)
fi
echo "server: $SERVER_ID"

# 2. The security posture: one result for each check.
admin "$API/admin/mcp/servers/$SERVER_ID" | jq -r '.data.posture
  | "posture: \(.label), \(.passes) of \(.applicable) checks pass",
    (.checks[] | select(.status != "pass") | "  \(.status): \(.label)")'

# 3. The metadata that a client reads. It is public: no API key.
curl --silent --show-error "$API/.well-known/oauth-protected-resource/mcp/$SERVER_ID" | jq -r '
  "resource: \(.resource)",
  "authorization server: \(.authorization_servers[0])",
  "scopes: \(.scopes_supported | join(" "))"'
