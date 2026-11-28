#!/bin/sh
# A support desk asks a customer to confirm a call on another device, and
# polls the token endpoint until the customer has answered, with curl.
#
#   sh oauth/ciba/http/ciba.sh
#
# The script needs curl and jq.
set -eu

OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"
# The customer on the phone line. The desk knows the address, not a session.
CUSTOMER_EMAIL="${CUSTOMER_EMAIL:-maya.chen@example.com}"

# 1. Start the request. Both sides read the same binding message: the agent
#    of the desk says it on the phone, and the customer sees it on the device.
START=$(curl --silent --show-error "$OAUTH/bc-authorize" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data-urlencode "scope=openid profile email" \
  --data-urlencode "login_hint=$CUSTOMER_EMAIL" \
  --data-urlencode "binding_message=Support call 4821")
printf '%s' "$START" | jq -c 'if .error then {error, error_description} else {auth_req_id: (.auth_req_id[0:8] + "…"), expires_in, interval} end'
AUTH_REQ_ID=$(printf '%s' "$START" | jq -r .auth_req_id)
INTERVAL=$(printf '%s' "$START" | jq -r '.interval // 5')

# 2. Poll the token endpoint, never faster than the interval.
while :; do
  sleep "$INTERVAL"
  ANSWER=$(curl --silent --show-error "$OAUTH/token" \
    --user "$CLIENT_ID:$CLIENT_SECRET" \
    --data "grant_type=urn:openid:params:grant-type:ciba" \
    --data "auth_req_id=$AUTH_REQ_ID")
  ERROR=$(printf '%s' "$ANSWER" | jq -r '.error // empty')
  case "$ERROR" in
    authorization_pending) echo "waiting for the customer" ;;
    slow_down) INTERVAL=$((INTERVAL + 5)); echo "slow_down: polling every $INTERVAL s" ;;
    "")
      # 3. The customer approved: the desk now holds tokens for that person.
      printf '%s' "$ANSWER" | jq -c '{token_type, expires_in, scope, id_token: (.id_token != null)}'
      break ;;
    *)
      # access_denied (the customer refused) or expired_token (no answer in time).
      printf '%s' "$ANSWER" | jq -c '{error, error_description}'
      break ;;
  esac
done
