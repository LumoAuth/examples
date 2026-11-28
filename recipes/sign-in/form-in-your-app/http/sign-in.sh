#!/bin/sh
# Sign a person in with an email and a password that your own form collected,
# with curl and openssl.
#
#   sh sign-in/form-in-your-app/http/sign-in.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
REDIRECT_URI="${REDIRECT_URI:-http://localhost:3000/auth/callback}"
# curl keeps the session cookie in this file, as a browser would keep it.
COOKIES="$(mktemp)"
trap 'rm -f "$COOKIES"' EXIT

# 1. Send what the form collected. The answer is a status and a session
#    cookie, never a token.
LOGIN="$(curl --silent --show-error "$API/oauth/login/json" \
  --cookie-jar "$COOKIES" \
  --header "Content-Type: application/json" \
  --data "{\"email\": \"$USER_EMAIL\", \"password\": \"$USER_PASSWORD\"}")"
STATUS="$(printf '%s' "$LOGIN" | sed -n 's/.*"status" *: *"\([^"]*\)".*/\1/p')"
echo "login: $STATUS"
[ "$STATUS" = "complete" ] || exit 1

# 2. Start the normal sign-in with PKCE. The session exists, so LumoAuth
#    answers with the code and shows no sign-in page.
VERIFIER="$(openssl rand -hex 32)"
CHALLENGE="$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
STATE="$(openssl rand -hex 16)"
CALLBACK="$(curl --silent --show-error --output /dev/null --write-out '%{redirect_url}' \
  --cookie "$COOKIES" --get "$API/oauth/authorize" \
  --data-urlencode "response_type=code" \
  --data-urlencode "client_id=$LUMOAUTH_CLIENT_ID" \
  --data-urlencode "redirect_uri=$REDIRECT_URI" \
  --data-urlencode "scope=openid profile email" \
  --data-urlencode "code_challenge=$CHALLENGE" \
  --data-urlencode "code_challenge_method=S256" \
  --data-urlencode "state=$STATE")"
CODE="$(printf '%s' "$CALLBACK" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')"
case "$CALLBACK" in
  *"state=$STATE"*) ;;
  *) CODE="" ;;
esac
if [ -z "$CODE" ]; then
  # The first sign-in of a person to an application shows the consent page.
  echo "authorize: no code. LumoAuth shows a page that needs a browser, for example the consent page." >&2
  exit 1
fi
echo "authorize: code received, no sign-in page"

# 3. Exchange the code for tokens, as the callback page of a browser app does.
TOKENS="$(curl --silent --show-error "$API/oauth/token" \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=$CODE" \
  --data-urlencode "redirect_uri=$REDIRECT_URI" \
  --data-urlencode "client_id=$LUMOAUTH_CLIENT_ID" \
  --data-urlencode "code_verifier=$VERIFIER")"
ACCESS_TOKEN="$(printf '%s' "$TOKENS" | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
EMAIL="$(curl --silent --show-error "$API/oauth/userinfo" --header "Authorization: Bearer $ACCESS_TOKEN" \
  | sed -n 's/.*"email" *: *"\([^"]*\)".*/\1/p')"
echo "signed in as $EMAIL"
