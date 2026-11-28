#!/bin/sh
# Before each action, the agent asks LumoAuth whether it may do it, with curl.
#
#   sh agents/ask-before-acting/http/ask.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# The agent gets its own access token with the client credentials grant.
TOKEN=$(curl --silent --show-error "$API/oauth/token" \
  --user "$AGENT_CLIENT_ID:$AGENT_CLIENT_SECRET" \
  --data "grant_type=client_credentials" |
  sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')

for ACTION in invoices:read invoices:refund; do
  # The context describes this one action. LumoAuth passes it to your rules.
  curl --silent --show-error "$API/agents/ask" \
    --header "Authorization: Bearer $TOKEN" \
    --header "Content-Type: application/json" \
    --data "{\"action\": \"$ACTION\", \"context\": {\"invoice\": \"INV-7741\", \"amount\": 120}}"
  echo
done
