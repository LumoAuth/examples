#!/bin/sh
# Read what one agent did, with the lumo CLI: list its rows of the audit log,
# read the refused action, find the person behind its registration, and
# export the rows as JSON.
#
#   sh agents/audit-trail/cli/trail.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI has its own names for the three values of the recipes.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"
FILE="${AUDIT_FILE:-expense-report-agent-audit.json}"

# 1. The rows in which the agent is the actor, from SINCE on, oldest first.
ROWS=$(lumo logs list --user "$AGENT_ID" --from "$SINCE" --limit 100 -o json)
echo "what the agent did:"
printf '%s\n' "$ROWS" | jq -r '.data | sort_by(.id)[] | "  \(.eventType)  \(.status)"'

# 2. A refusal names the action and the reason in its context. Only the
#    single row has the context.
REFUSED=$(printf '%s\n' "$ROWS" | jq -r '[.data[] | select(.eventType == "agent.capability_check_denied") | .id][0] // empty')
if [ -n "$REFUSED" ]; then
  lumo logs get "$REFUSED" -o json |
    jq -r '.data.context | "refused: \(.requested_action), reason \(.reason), decided by \(.decided_by)"'
fi

# 3. The row that registered the agent names the actor. For an API key, the
#    context names the person who created the key.
CREATED=$(lumo api GET /audit-logs --query targetId="$AGENT_ID" --query eventType=agent.created -o json | jq -r '.data[0].id // empty')
if [ -n "$CREATED" ]; then
  ENTRY=$(lumo logs get "$CREATED" -o json)
  PERSON=$(printf '%s\n' "$ENTRY" | jq -r '.data.context.actor_owner_id // .data.actorId')
  EMAIL=$(lumo users get "$PERSON" -o json | jq -r '.data.email')
  printf '%s\n' "$ENTRY" | jq -r --arg email "$EMAIL" '.data | "registered by: \(.actorType) \"\(.actorName)\", person \($email)"'
fi

# 4. The same rows as a file, with the context of each row. The export takes
#    the filters of the list.
lumo api GET /audit-logs/export --query format=json --query actorId="$AGENT_ID" --query from="$SINCE" -o json > "$FILE"
echo "exported: $(jq '.data | length' "$FILE") rows to $FILE"
