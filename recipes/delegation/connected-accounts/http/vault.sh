#!/bin/sh
# An agent gets a token for the outside account of one person from the Token
# Vault, and calls the outside API with it. Needs curl and jq.
#
#   sh delegation/connected-accounts/http/vault.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# The agent signs in with its own ID and secret. It never holds the
# credentials of the person.
AGENT_TOKEN=$(curl --silent --show-error "$API/oauth/token" \
  --user "$AGENT_CLIENT_ID:$AGENT_CLIENT_SECRET" \
  --data grant_type=client_credentials | jq -r .access_token)

# The connections that this agent may use.
curl --silent --show-error "$API/agents/me/connections" \
  --header "Authorization: Bearer $AGENT_TOKEN" |
  jq -r '.connections[] | "connection: \(.name) (\(.provider)), \(.linked_users) linked"'

# A short-lived token of the connection, for one person. LumoAuth keeps the
# refresh token, and refreshes the access token when needed.
answer=$(curl --silent --show-error --request POST "$API/agents/me/connections/$CONNECTION_ID/token" \
  --header "Authorization: Bearer $AGENT_TOKEN" \
  --header "Content-Type: application/json" \
  --data "$(jq -n --arg user "$PERSON" '{user_id: $user}')")
token=$(printf '%s' "$answer" | jq -r '.access_token // empty')
if [ -z "$token" ]; then
  echo "token for $PERSON: refused ($(printf '%s' "$answer" | jq -r .error))"
  exit 1
fi
echo "token for $PERSON: expires $(printf '%s' "$answer" | jq -r .expires_at)"

# The agent calls the outside API with the token of the person. Gitea answers
# with a list. Google answers with an object that holds one.
outside=$(curl --silent --show-error --fail "$OUTSIDE_API_URL" --header "Authorization: Bearer $token")
path=$(printf '%s' "$OUTSIDE_API_URL" | sed 's|^https://[^/]*||; s|?.*||')
echo "$path: $(printf '%s' "$outside" | jq 'if type == "array" then . else .items end | length') items"
