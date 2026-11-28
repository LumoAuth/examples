#!/bin/sh
# Read what one agent did, with curl: list its rows of the audit log, read
# the refused action, find the person behind its registration, and export
# the rows as JSON.
#
#   sh agents/audit-trail/http/trail.sh
#
# The script needs curl and jq.
set -eu

ADMIN="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin"
FILE="${AUDIT_FILE:-expense-report-agent-audit.json}"
get() { curl --silent --show-error --fail-with-body --get --header "X-API-Key: $LUMOAUTH_API_KEY" "$@"; }

# 1. The rows in which the agent is the actor, from SINCE on, oldest first.
ROWS=$(get "$ADMIN/audit-logs" --data-urlencode "actorId=$AGENT_ID" --data-urlencode "startDate=$SINCE" --data limit=100)
echo "what the agent did:"
printf '%s\n' "$ROWS" | jq -r '.data | sort_by(.id)[] | "  \(.eventType)  \(.status)"'

# 2. A refusal names the action and the reason in its context. Only the
#    single row has the context.
REFUSED=$(printf '%s\n' "$ROWS" | jq -r '[.data[] | select(.eventType == "agent.capability_check_denied") | .id][0] // empty')
if [ -n "$REFUSED" ]; then
  get "$ADMIN/audit-logs/$REFUSED" |
    jq -r '.data.context | "refused: \(.requested_action), reason \(.reason), decided by \(.decided_by)"'
fi

# 3. The row that registered the agent names the actor. For an API key, the
#    context names the person who created the key.
CREATED=$(get "$ADMIN/audit-logs" --data-urlencode "targetId=$AGENT_ID" --data eventType=agent.created | jq -r '.data[0].id // empty')
if [ -n "$CREATED" ]; then
  ENTRY=$(get "$ADMIN/audit-logs/$CREATED")
  PERSON=$(printf '%s\n' "$ENTRY" | jq -r '.data.context.actor_owner_id // .data.actorId')
  EMAIL=$(get "$ADMIN/users/$PERSON" | jq -r '.data.email')
  printf '%s\n' "$ENTRY" | jq -r --arg email "$EMAIL" '.data | "registered by: \(.actorType) \"\(.actorName)\", person \($email)"'
fi

# 4. The same rows as a file, with the context of each row. The export takes
#    the filters of the list.
get "$ADMIN/audit-logs/export" --data format=json --data-urlencode "actorId=$AGENT_ID" --data-urlencode "startDate=$SINCE" --output "$FILE"
echo "exported: $(jq '.data | length' "$FILE") rows to $FILE"
