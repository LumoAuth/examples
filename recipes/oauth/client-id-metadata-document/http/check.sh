#!/bin/sh
# An administrator checks a client ID metadata document the way LumoAuth
# will read it at sign-in, with curl. Nothing is registered.
#
#   sh oauth/client-id-metadata-document/http/check.sh
#
# The API key needs the scope admin:clients:read. The script needs curl and jq.
set -eu

curl --silent --show-error "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/clients/cimd/check" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" \
  --header "Content-Type: application/json" \
  --data "{\"client_id\": \"$CLIENT_ID\", \"refresh\": true}" \
  | jq '.data'
