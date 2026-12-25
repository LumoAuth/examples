#!/bin/sh
# An agent sends three requests. A rule approves the first one at once, and
# the other two wait for a person. Needs curl and jq.
#
#   sh approvals/auto-approve-rules/http/requests.sh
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

TASK_ID=$(post /jit/task '{"name": "Correct invoice INV-7741", "type": "finance"}' | jq -r .task_id)

# Sends one request and prints the answer. The answer comes at once: this
# script does not wait for a person.
request() {
  post /jit/request "{
    \"task_id\": \"$TASK_ID\",
    \"authorization_details\": {\"type\": \"invoices\", \"actions\": $1, \"identifier\": \"INV-7741\"},
    \"justification\": \"The total of INV-7741 is wrong.\"
  }" | jq -r --argjson actions "$1" '"invoices \($actions | join(",")): \(.status), risk \(.risk_level)"'
}

# The rule names the action "write": approved with no person.
request '["write"]'
# The rule must cover every action of a request. It does not name "read".
request '["read", "write"]'
# A delete is high risk. No rule approves it.
request '["delete"]'

# The end of the task also closes the two requests that still wait.
post "/jit/task/$TASK_ID/complete" '{}' > /dev/null
echo "task: completed"
