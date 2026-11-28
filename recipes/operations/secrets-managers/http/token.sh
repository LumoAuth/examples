#!/bin/sh
# Get a token with the client credentials that LumoAuth synced to your deploy
# target. LUMO_CLIENT_ID and LUMO_CLIENT_SECRET are the names that the sync
# writes. The script prints no part of the token.
#
#   sh operations/secrets-managers/http/token.sh
#
# The script needs curl and jq.
set -eu

ANSWER=$(curl --silent --show-error --fail-with-body \
  "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth/token" \
  --user "$LUMO_CLIENT_ID:$LUMO_CLIENT_SECRET" \
  --data grant_type=client_credentials) || {
  # An old secret, after a rotation, answers 401 invalid_client.
  printf '%s\n' "$ANSWER" >&2
  exit 1
}
printf '%s\n' "$ANSWER" | jq -r --arg id "$LUMO_CLIENT_ID" '"token for \($id): \(.token_type), expires in \(.expires_in) s"'
