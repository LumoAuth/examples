#!/bin/sh
# An agent asks a person for a permission that it lacks, for one task.
# Needs curl and jq.
#
#   sh approvals/just-in-time-permission/http/agent.sh
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# The agent signs in with its ID and its secret.
AGENT_TOKEN=$(curl --silent --show-error --fail "$API/oauth/token" \
  --user "$AGENT_CLIENT_ID:$AGENT_CLIENT_SECRET" \
  --data "grant_type=client_credentials" | jq -r .access_token)

post() {
  curl --silent --show-error "$API$1" \
    --header "Authorization: Bearer $AGENT_TOKEN" \
    --header "Content-Type: application/json" \
    --data "$2"
}

# A task is the frame of the permission: the token works for this task only.
TASK_ID=$(post /jit/task '{"name": "Pay invoice INV-7741", "type": "finance"}' | jq -r .task_id)
echo "task: $TASK_ID"

# The agent may read invoices. Approval is outside its capabilities, so a
# person decides.
echo "request: waiting for a person"
REQUEST=$(post /jit/request "{
  \"task_id\": \"$TASK_ID\",
  \"authorization_details\": {\"type\": \"invoices\", \"actions\": [\"approve\"], \"identifier\": \"INV-7741\"},
  \"justification\": \"The vendor Northwind Labs asked for payment of INV-7741.\",
  \"requested_ttl\": 300
}")
REQUEST_ID=$(printf '%s\n' "$REQUEST" | jq -r .request_id)
STATUS=$(printf '%s\n' "$REQUEST" | jq -r .status)

# Ask for the status every 5 seconds, for 5 minutes at most.
TRIES=0
while [ "$STATUS" = "pending" ] && [ "$TRIES" -lt 60 ]; do
  sleep 5
  TRIES=$((TRIES + 1))
  STATUS=$(curl --silent --show-error "$API/jit/request/$REQUEST_ID/status" \
    --header "Authorization: Bearer $AGENT_TOKEN" | jq -r .status)
done
echo "request: $STATUS"

if [ "$STATUS" = "approved" ]; then
  # The token carries exactly the approved detail. Send it to the API that approves invoices.
  TOKEN=$(post "/jit/request/$REQUEST_ID/token" '{}')
  echo "token: $(printf '%s\n' "$TOKEN" | jq -r '.access_token[0:12]')… valid for $(printf '%s\n' "$TOKEN" | jq -r .expires_in) seconds"
fi

# The end of the task ends the permission: LumoAuth revokes the token.
post "/jit/task/$TASK_ID/complete" '{}' > /dev/null
echo "task: completed"
