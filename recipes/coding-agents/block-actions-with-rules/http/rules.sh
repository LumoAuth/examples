#!/bin/sh
# Put the rules of rules.json at the top of the list of your organization,
# with curl. Rules that other people made stay in the list, below them.
#
#   sh coding-agents/block-actions-with-rules/http/rules.sh
#
# The script needs curl and jq.
set -eu

ENDPOINT="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/tether/rules"
WANTED="$(dirname "$0")/../rules.json"

# 1. Read the list. A rule that is not in the request is deleted, so the
#    script always starts from the list that is stored.
STORED=$(curl --silent --show-error --fail-with-body "$ENDPOINT" --header "X-API-Key: $LUMOAUTH_API_KEY")

# 2. Keep the ID of a rule that is there already, and send the version that
#    you read. When somebody changed the rules in the meantime, LumoAuth
#    answers 409 and stores nothing. Then run the script again.
printf '%s' "$STORED" | jq --slurpfile wanted "$WANTED" '
    (.data.list | map({(.name): .id}) | add // {}) as $ids
    | ($wanted[0] | map(.name)) as $names
    | {version: .data.version,
       list: (($wanted[0] | map(. + {id: $ids[.name]})) + (.data.list | map(select(.name as $n | $names | index($n) | not))))}' |
  curl --silent --show-error --fail-with-body --request PUT "$ENDPOINT" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    --data @- |
  jq -r 'if .data then "rules: \(.data.list | length)", (.data.list[] | "  \(.effect): \(.name)") else .message end'
