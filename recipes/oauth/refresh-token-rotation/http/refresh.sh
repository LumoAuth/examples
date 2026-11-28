#!/bin/sh
# Sign in once, then use the refresh token twice: the second use is refused.
#
#   sh oauth/refresh-token-rotation/http/refresh.sh
#
# The script needs curl, openssl and jq.
set -eu

OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"
REDIRECT_URI="${REDIRECT_URI:-http://localhost:3000/callback}"

# 1. Sign in with the authorization code flow and PKCE. Nothing has to listen
#    at the redirect address: the browser shows an error page, and its address
#    bar holds the code.
VERIFIER=$(openssl rand -hex 32)
CHALLENGE=$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 | tr '+/' '-_' | tr -d '=')
echo "Open this address in a browser and sign in:"
echo "$OAUTH/authorize?response_type=code&client_id=$CLIENT_ID&redirect_uri=$REDIRECT_URI&scope=openid&state=recipe&code_challenge=$CHALLENGE&code_challenge_method=S256"
echo "Then paste the address that the browser ends on:"
read -r CALLBACK
CODE=$(printf '%s' "$CALLBACK" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')

FIRST=$(curl --silent --show-error "$OAUTH/token" \
  --data "grant_type=authorization_code" \
  --data "client_id=$CLIENT_ID" \
  --data "code=$CODE" \
  --data-urlencode "redirect_uri=$REDIRECT_URI" \
  --data "code_verifier=$VERIFIER" | jq -r .refresh_token)

# 2. Refresh. The answer holds a new access token and a new refresh token.
refresh() {
  curl --silent --show-error "$OAUTH/token" \
    --data "grant_type=refresh_token" \
    --data "client_id=$CLIENT_ID" \
    --data "refresh_token=$1"
}
ANSWER=$(refresh "$FIRST")
SECOND=$(printf '%s' "$ANSWER" | jq -r .refresh_token)
printf '%s' "$ANSWER" | jq -c '{token_type, expires_in, scope, new_refresh_token: (.refresh_token != null)}'

# 3. The first refresh token again: refused. LumoAuth also ends the sign-in.
refresh "$FIRST"
echo

# 4. So the newest refresh token is refused too. The person signs in again.
refresh "$SECOND"
echo
