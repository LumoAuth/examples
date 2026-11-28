#!/bin/sh
# The MCP server asks LumoAuth whether one agent may run one tool, with curl.
#
#   sh agents/fine-grained-tool-access/http/authorize.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# The application of the MCP server itself gets a client credentials token.
# The request has no `resource` parameter.
TOKEN=$(curl --silent --show-error "$API/oauth/token" \
  --user "$LUMOAUTH_MCP_CLIENT_ID:$LUMOAUTH_MCP_CLIENT_SECRET" \
  --data "grant_type=client_credentials" \
  --data "scope=mcp:authorize" |
  sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')

for TOOL in refund_invoice delete_invoice; do
  # The answer is 200 for an allowed call and 403 for a refused one.
  curl --silent --show-error "$API/mcp/servers/$MCP_SERVER_ID/tools/authorize" \
    --header "Authorization: Bearer $TOKEN" \
    --header "Content-Type: application/json" \
    --data "{\"subject\": {\"type\": \"agent\", \"id\": \"$AGENT_ID\"}, \"tool\": \"$TOOL\"}"
  echo
done
