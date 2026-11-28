#!/bin/sh
# Sign in from a command-line tool with the device flow, with curl and jq.
# The tool shows a code, the person approves it in a browser on any device,
# and the tool receives the tokens.
#
#   sh sign-in/device-flow/http/device.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
TOKEN_FILE="${TOKEN_FILE:-device-tokens.json}"

# Keeps the tokens in a file that only this user can read.
save() { (umask 077 && printf '%s' "$1" > "$TOKEN_FILE"); }

# 1. Ask for a device code and show the person where to approve it.
DEVICE="$(curl --silent --show-error "$API/oauth/device_authorization" \
  --data-urlencode "client_id=$LUMOAUTH_CLIENT_ID" \
  --data-urlencode "scope=openid profile email")"
DEVICE_CODE="$(printf '%s' "$DEVICE" | jq -r '.device_code // empty')"
if [ -z "$DEVICE_CODE" ]; then
  echo "device_authorization: $(printf '%s' "$DEVICE" | jq -r .error)"
  exit 1
fi
echo "Open $(printf '%s' "$DEVICE" | jq -r .verification_uri) and enter the code $(printf '%s' "$DEVICE" | jq -r .user_code)"
echo "Or open $(printf '%s' "$DEVICE" | jq -r .verification_uri_complete)"

# 2. Ask the token endpoint until the person has decided. LumoAuth answers
#    authorization_pending until then, and slow_down when the tool asks too often.
INTERVAL="$(printf '%s' "$DEVICE" | jq -r '.interval // 5')"
echo "Waiting for approval. The code expires in $(printf '%s' "$DEVICE" | jq -r .expires_in) seconds."
while :; do
  sleep "$INTERVAL"
  TOKENS="$(curl --silent --show-error "$API/oauth/token" \
    --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:device_code" \
    --data-urlencode "device_code=$DEVICE_CODE" \
    --data-urlencode "client_id=$LUMOAUTH_CLIENT_ID")"
  ERROR="$(printf '%s' "$TOKENS" | jq -r '.error // empty')"
  case "$ERROR" in
    "") break ;;
    authorization_pending) ;;
    slow_down)
      INTERVAL=$((INTERVAL + 5))
      echo "slow_down: asking every $INTERVAL seconds now" ;;
    *)
      # access_denied: the person chose Deny. expired_token: nobody decided in time.
      echo "Sign-in ended: $ERROR"
      exit 1 ;;
  esac
done

# 3. Keep the tokens.
save "$TOKENS"
echo "Approved. The access token expires in $(printf '%s' "$TOKENS" | jq -r .expires_in) seconds. Tokens saved in $TOKEN_FILE"

# 4. Read the profile with the access token, and get a new access token with
#    the refresh token when the old one expires.
EMAIL="$(curl --silent --show-error "$API/oauth/userinfo" \
  --header "Authorization: Bearer $(printf '%s' "$TOKENS" | jq -r .access_token)" | jq -r .email)"
echo "Signed in as $EMAIL"

REFRESH_TOKEN="$(printf '%s' "$TOKENS" | jq -r .refresh_token)"
REFRESHED="$(curl --silent --show-error --fail-with-body "$API/oauth/token" \
  --data-urlencode "grant_type=refresh_token" \
  --data-urlencode "refresh_token=$REFRESH_TOKEN" \
  --data-urlencode "client_id=$LUMOAUTH_CLIENT_ID")"
save "$REFRESHED"
CHANGED=no
[ "$(printf '%s' "$REFRESHED" | jq -r .refresh_token)" != "$REFRESH_TOKEN" ] && CHANGED=yes
echo "Refreshed. New access token for $(printf '%s' "$REFRESHED" | jq -r .expires_in) seconds, new refresh token: $CHANGED"
