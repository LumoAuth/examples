#!/bin/sh
# Ask LumoAuth whether a token is active, and revoke the token, with curl.
#
#   sh oauth/introspection-and-revocation/http/tokens.sh
set -eu

OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"

# A token to work with. The application gets one for itself.
TOKEN=$(curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=client_credentials" \
  --data "scope=reports:read" |
  sed 's/.*"access_token":"\([^"]*\)".*/\1/')

# Introspection. The caller authenticates as the application that the token
# was issued to. An active token comes back with its scope, subject and expiry.
curl --silent --show-error "$OAUTH/introspect" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "token=$TOKEN"
echo

# Revocation. The answer is 200 with an empty body, also for an unknown token.
curl --silent --show-error --output /dev/null --write-out "revoke: %{http_code}\n" "$OAUTH/revoke" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "token=$TOKEN" \
  --data "token_type_hint=access_token"

# The same question again: the token is not active any more.
curl --silent --show-error "$OAUTH/introspect" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "token=$TOKEN"
echo
