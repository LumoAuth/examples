#!/bin/sh
# Read what the coding agents did, with curl: first the actions that a rule
# blocked, then every event of the last days, for another system.
#
#   sh coding-agents/read-the-activity/http/export.sh
#
# The script needs curl and jq.
set -eu

ENDPOINT="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/tether/events"
FILE="${EXPORT_FILE:-coding-agent-events.ndjson}"
FROM=$(jq -nr --argjson days "${DAYS:-7}" 'now - $days * 86400 | strftime("%Y-%m-%d")')
ALL=$(mktemp)
trap 'rm -f "$ALL" "$ALL.new"' EXIT

# One call to the API. On a refusal, it prints the reason and stops. A key that
# is not valid gets error_description, every other refusal a message.
call() {
  ANSWER=$(curl --silent --show-error --fail-with-body --header "X-API-Key: $LUMOAUTH_API_KEY" "$@") ||
    { printf '%s' "$ANSWER" | jq -r '.message // .error_description' >&2; exit 1; }
  printf '%s' "$ANSWER"
}

# Every event that matches the filter, newest first, one JSON object for each line.
events() {
  CURSOR=""
  while :; do
    PAGE=$(call --get "$ENDPOINT" \
      --data "limit=100" --data "from=$FROM" "$@" \
      ${CURSOR:+--data-urlencode "cursor=$CURSOR"})
    printf '%s' "$PAGE" | jq -c '.data[]'
    CURSOR=$(printf '%s' "$PAGE" | jq -r '.next_cursor // empty')
    [ -n "$CURSOR" ] || break
  done
}

# 1. Filter: the actions that a rule stopped. Without a sign-in on that
#    account, LumoAuth knows only the name of the account.
echo "blocked since $FROM:"
events --data "outcome=blocked" > "$ALL"
jq -r '"  \(.hostname), \(if .person.proven then .person.email else "\(.person.os_user) (not proven)" end): \(.summary), rule \"\(.rule.name)\""' "$ALL"

# 2. Export. A computer that was offline sends its older events later, so each
#    run reads all the days again and keeps the events that the file does not
#    have. The ID of an event never changes.
touch "$FILE"
events > "$ALL"
jq -c --slurpfile known "$FILE" --slurp '($known | map({(.id): true}) | add // {}) as $ids | reverse | .[] | select($ids[.id] | not)' "$ALL" > "$ALL.new"
cat "$ALL.new" >> "$FILE"
echo "read $(wc -l < "$ALL" | tr -d ' ') events, $(wc -l < "$ALL.new" | tr -d ' ') new in $FILE"
