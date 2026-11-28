#!/bin/sh
# Service A (Acme Orders) exchanges the token of a person who signed in for a
# narrower token for the inventory API, with curl.
#
#   sh oauth/token-exchange/http/exchange.sh
#
# The script needs curl, openssl and jq.
set -eu

OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"
REDIRECT_URI="${REDIRECT_URI:-http://localhost:3000/callback}"

# 1. The person signs in to Acme Orders. Nothing has to listen at the redirect
#    address: the browser shows an error page, and its address bar holds the code.
VERIFIER=$(openssl rand -hex 32)
CHALLENGE=$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 | tr '+/' '-_' | tr -d '=')
echo "Open this address in a browser and sign in:"
echo "$OAUTH/authorize?response_type=code&client_id=$CLIENT_ID&redirect_uri=$REDIRECT_URI&scope=openid%20profile%20inventory:read&state=recipe&code_challenge=$CHALLENGE&code_challenge_method=S256"
echo "Then paste the address that the browser ends on:"
read -r CALLBACK
CODE=$(printf '%s' "$CALLBACK" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')

PERSON_TOKEN=$(curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=authorization_code" \
  --data "code=$CODE" \
  --data-urlencode "redirect_uri=$REDIRECT_URI" \
  --data "code_verifier=$VERIFIER" | jq -r .access_token)

# 2. Acme Orders exchanges the token. It authenticates with its own secret,
#    names the API in `resource`, and asks for one scope only.
ANSWER=$(curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=urn:ietf:params:oauth:grant-type:token-exchange" \
  --data-urlencode "subject_token=$PERSON_TOKEN" \
  --data "subject_token_type=urn:ietf:params:oauth:token-type:access_token" \
  --data-urlencode "resource=https://inventory.example.com" \
  --data "scope=inventory:read")
printf '%s' "$ANSWER" | jq -c '{issued_token_type, token_type, scope, expires_in}'

# 3. Both tokens, as introspection describes them. Only Acme Orders, the
#    application that holds them, may introspect them.
introspect() {
  curl --silent --show-error "$OAUTH/introspect" \
    --user "$CLIENT_ID:$CLIENT_SECRET" \
    --data-urlencode "token=$1" | jq -c '{active, sub, aud, client_id, scope}'
}
introspect "$PERSON_TOKEN"
introspect "$(printf '%s' "$ANSWER" | jq -r .access_token)"

# 4. A scope that the application does not hold is refused.
curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=urn:ietf:params:oauth:grant-type:token-exchange" \
  --data-urlencode "subject_token=$PERSON_TOKEN" \
  --data "subject_token_type=urn:ietf:params:oauth:token-type:access_token" \
  --data "scope=inventory:write"
echo
