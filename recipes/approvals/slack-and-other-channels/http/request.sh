#!/bin/sh
# An agent sends a request of high risk and waits for the decision. The agent
# does not know where the reviewers answer: in the portal or in a channel.
# Needs curl and jq.
#
#   sh approvals/slack-and-other-channels/http/request.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# The agent signs in with its ID and its secret.
AGENT_TOKEN=$(curl --silent --show-error --fail "$API/oauth/token" \
  --user "$LUMOAUTH_AGENT_CLIENT_ID:$LUMOAUTH_AGENT_CLIENT_SECRET" \
  --data "grant_type=client_credentials" | jq -r .access_token)

post() {
  curl --silent --show-error "$API$1" \
    --header "Authorization: Bearer $AGENT_TOKEN" \
    --header "Content-Type: application/json" \
    --data "$2"
}

TASK_ID=$(post /jit/task '{"name": "Remove invoices of 2015", "type": "retention"}' | jq -r .task_id)

# A delete is high risk, so it always waits for a person. LumoAuth posts it to
# every channel whose filter it passes.
REQUEST=$(post /jit/request "{
  \"task_id\": \"$TASK_ID\",
  \"authorization_details\": {\"type\": \"invoices\", \"actions\": [\"delete\"], \"identifier\": \"year-2015\"},
  \"justification\": \"The retention period of the invoices of 2015 has ended.\"
}")
REQUEST_ID=$(printf '%s\n' "$REQUEST" | jq -r .request_id)
STATUS=$(printf '%s\n' "$REQUEST" | jq -r .status)
echo "request: $STATUS, risk $(printf '%s\n' "$REQUEST" | jq -r .risk_level), decide before $(printf '%s\n' "$REQUEST" | jq -r .expires_at)"

# Ask for the status every 5 seconds until somebody decides or the request ends.
while [ "$STATUS" = "pending" ]; do
  sleep 5
  STATUS=$(curl --silent --show-error "$API/jit/request/$REQUEST_ID/status" \
    --header "Authorization: Bearer $AGENT_TOKEN" | jq -r .status)
done
echo "request: $STATUS"

if [ "$STATUS" = "approved" ]; then
  TOKEN=$(post "/jit/request/$REQUEST_ID/token" '{}')
  echo "token: $(printf '%s\n' "$TOKEN" | jq -r '.access_token[0:12]')… valid for $(printf '%s\n' "$TOKEN" | jq -r .expires_in) seconds"
fi

post "/jit/task/$TASK_ID/complete" '{}' > /dev/null
echo "task: completed"
