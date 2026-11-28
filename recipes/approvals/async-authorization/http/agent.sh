#!/bin/sh
# An agent that works in the background asks a named person to approve, with
# the backchannel flow (CIBA), and polls for the token. Needs curl and jq.
#
#   sh approvals/async-authorization/http/agent.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# The agent signs in with its ID and its secret.
AGENT_TOKEN=$(curl --silent --show-error --fail "$API/oauth/token" \
  --user "$AGENT_CLIENT_ID:$AGENT_CLIENT_SECRET" \
  --data "grant_type=client_credentials" | jq -r .access_token)

# The request names the person, a message for them, and the detail of the action.
REQUEST=$(curl --silent --show-error "$API/oauth/bc-authorize" \
  --header "Authorization: Bearer $AGENT_TOKEN" \
  --data-urlencode "login_hint=$USER_EMAIL" \
  --data-urlencode "binding_message=Send the Q3 report to the board list" \
  --data-urlencode 'authorization_details={"type": "email_access", "actions": ["send"], "identifier": "board@example.com"}' \
  --data-urlencode "requested_ttl=300")
AUTH_REQ_ID=$(printf '%s\n' "$REQUEST" | jq -r .auth_req_id)
INTERVAL=$(printf '%s\n' "$REQUEST" | jq -r .interval)
echo "request: sent to $USER_EMAIL, valid for $(printf '%s\n' "$REQUEST" | jq -r .expires_in) seconds"

# Poll the token endpoint until a person decides or the request ends.
while :; do
  sleep "$INTERVAL"
  ANSWER=$(curl --silent --show-error "$API/oauth/token" \
    --data "grant_type=urn:openid:params:grant-type:ciba" \
    --data "auth_req_id=$AUTH_REQ_ID" \
    --data-urlencode "client_id=$AGENT_CLIENT_ID" \
    --data-urlencode "client_secret=$AGENT_CLIENT_SECRET")
  ERROR=$(printf '%s\n' "$ANSWER" | jq -r '.error // empty')
  case "$ERROR" in
    authorization_pending) ;;
    slow_down) INTERVAL=$((INTERVAL + 5)) ;;
    *) break ;;
  esac
done

if [ -n "$ERROR" ]; then
  # access_denied: a person refused. expired_token: nobody decided in time.
  echo "decision: $ERROR"
  exit 1
fi

# The token is for exactly the approved detail. It names the person and the agent.
CLAIMS=$(printf '%s\n' "$ANSWER" | jq -r '.access_token | split(".")[1] | gsub("-"; "+") | gsub("_"; "/") | @base64d')
echo "decision: approved"
echo "token: valid for $(printf '%s\n' "$ANSWER" | jq -r .expires_in) seconds"
echo "detail: $(printf '%s\n' "$ANSWER" | jq -c '.authorization_details[0]')"
echo "subject: $(printf '%s\n' "$CLAIMS" | jq -r .sub)"
echo "actor: $(printf '%s\n' "$CLAIMS" | jq -r .permissions.act.sub)"
