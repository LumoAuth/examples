#!/bin/sh
# A partner app registers itself as an OAuth client, reads its registration
# back, and meets two refusals, with curl.
#
#   sh oauth/dynamic-client-registration/http/register.sh
#
# The script needs curl and jq.
set -eu

REGISTER="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/connect/register"

register() {
  curl --silent --show-error "$REGISTER" \
    --header "Content-Type: application/json" \
    --write-out '\n%{http_code}' \
    "$@"
}

# 1. The app posts its name and redirect URIs, with the initial access token.
#    A web client registers https redirect URIs only.
ANSWER=$(register \
  --header "Authorization: Bearer $INITIAL_ACCESS_TOKEN" \
  --data '{
    "client_name": "Northwind Calendar sync",
    "application_type": "web",
    "redirect_uris": ["https://calendar.northwind.example/oauth/callback"],
    "scope": "openid profile email"
  }')
BODY=$(printf '%s' "$ANSWER" | sed '$d')
echo "registered: HTTP $(printf '%s' "$ANSWER" | tail -n 1)"
printf '%s' "$BODY" | jq -c '{client_id, token_endpoint_auth_method, grant_types, scope, client_secret: (.client_secret != null), registration_access_token: (.registration_access_token != null)}'

# 2. It keeps the secret and the registration access token, and reads its
#    registration back from the address that the answer names.
curl --silent --show-error "$(printf '%s' "$BODY" | jq -r .registration_client_uri)" \
  --header "Authorization: Bearer $(printf '%s' "$BODY" | jq -r .registration_access_token)" \
  | jq -c '{client_name, redirect_uris, client_secret: (.client_secret != null)}'

# 3. A web client with an http redirect URI is refused.
register \
  --header "Authorization: Bearer $INITIAL_ACCESS_TOKEN" \
  --data '{"client_name": "Northwind test", "redirect_uris": ["http://calendar.northwind.example/oauth/callback"]}' \
  | tr '\n' ' '
echo

# 4. Without the initial access token, nobody may register.
register --data '{"client_name": "Unknown app", "redirect_uris": ["https://unknown.example/callback"]}' | tr '\n' ' '
echo
