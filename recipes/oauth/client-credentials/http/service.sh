#!/bin/sh
# A backend service gets a token of its own, with curl.
#
#   sh oauth/client-credentials/http/service.sh
set -eu

TOKEN_URL="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth/token"

# The service sends its own credentials and the scope of the job.
# The answer holds access_token, token_type, expires_in and scope.
curl --silent --show-error "$TOKEN_URL" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=client_credentials" \
  --data "scope=reports:read" |
  sed 's/"access_token":"[^"]*"/"access_token":"..."/'
echo

# The application may not request this scope, so the server refuses.
curl --silent --show-error "$TOKEN_URL" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=client_credentials" \
  --data "scope=reports:write"
echo
