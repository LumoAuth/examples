#!/bin/sh
# Push the authorization request from the server, then send the browser to
# LumoAuth with a reference to it, with curl.
#
#   sh oauth/pushed-authorization-requests/http/par.sh
#
# The script needs curl, openssl and jq.
set -eu

OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"
REDIRECT_URI="${REDIRECT_URI:-http://localhost:3000/callback}"
VERIFIER=$(openssl rand -hex 32)
CHALLENGE=$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 | tr '+/' '-_' | tr -d '=')

# 1. The server posts the request to the PAR endpoint, with the client secret.
ANSWER=$(curl --silent --show-error "$OAUTH/par" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "response_type=code" \
  --data "client_id=$CLIENT_ID" \
  --data-urlencode "redirect_uri=$REDIRECT_URI" \
  --data-urlencode "scope=openid profile" \
  --data "state=recipe" \
  --data "code_challenge=$CHALLENGE" \
  --data "code_challenge_method=S256")
printf '%s' "$ANSWER" | jq -c '{expires_in, request_uri: (.request_uri | sub(":[^:]*$"; ":…"))}'
REQUEST_URI=$(printf '%s' "$ANSWER" | jq -r .request_uri)

# 2. The browser carries the client ID and the reference, nothing else.
#    Nothing has to listen at the redirect address: the browser shows an
#    error page, and its address bar holds the code.
ADDRESS="$OAUTH/authorize?client_id=$CLIENT_ID&request_uri=$REQUEST_URI"
echo "Open this address in a browser and sign in:"
echo "$ADDRESS"
echo "Then paste the address that the browser ends on:"
read -r CALLBACK
CODE=$(printf '%s' "$CALLBACK" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')

# 3. The rest is the authorization code flow.
curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=authorization_code" \
  --data "code=$CODE" \
  --data-urlencode "redirect_uri=$REDIRECT_URI" \
  --data "code_verifier=$VERIFIER" | jq -c '{token_type, scope, expires_in}'

# 4. The reference works once: LumoAuth answers the same address with an error page.
curl --silent --output /dev/null --write-out "the same address again: HTTP %{http_code}\n" "$ADDRESS"

# 5. The application requires PAR, so the parameters in the address are refused.
echo "Open this address in the same browser:"
echo "$OAUTH/authorize?response_type=code&client_id=$CLIENT_ID&redirect_uri=$REDIRECT_URI&scope=openid%20profile&state=recipe&code_challenge=$CHALLENGE&code_challenge_method=S256"
echo "Then paste the address that the browser ends on:"
read -r CALLBACK
printf '%s\n' "$CALLBACK" | sed -n 's/.*[?&]\(error=[^&]*\).*/\1/p'
