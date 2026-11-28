#!/bin/sh
# Ask for a token for one API, and read its audience, with curl.
#
#   sh oauth/resource-indicators/http/audience.sh
#
# The script needs curl and jq.
set -eu

OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"

# The client names the API in the token request.
TOKEN=$(curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=client_credentials" \
  --data "scope=orders:read" \
  --data-urlencode "resource=https://orders.example.com" | jq -r .access_token)

# The token carries that address as its audience. Introspection shows it.
curl --silent --show-error "$OAUTH/introspect" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "token=$TOKEN" | jq -c '{active, aud, scope}'

# An address that cannot name an API is refused with invalid_target.
curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=client_credentials" \
  --data-urlencode "resource=orders"
echo
