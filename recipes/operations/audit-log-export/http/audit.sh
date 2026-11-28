#!/bin/sh
# Query the audit log with curl: the failed sign-ins of a period, every event
# about one person, and an export of the period as CSV.
#
#   sh operations/audit-log-export/http/audit.sh
#
# The script needs curl and jq.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/audit-logs"
get() { curl --silent --show-error --fail --get --header "X-API-Key: $LUMOAUTH_API_KEY" "$@"; }

# The start of the period. Default: 24 hours ago (GNU date, then BSD date).
SINCE="${SINCE:-$(date -u -d '1 day ago' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v-1d +%Y-%m-%dT%H:%M:%SZ)}"
EXPORT_FILE="${EXPORT_FILE:-audit-log.csv}"

# 1. Filter by action, by result and by time. A failed sign-in has the action
#    "login" and the status "failure".
FAILED=$(get "$API" --data-urlencode "action=login" --data-urlencode "status=failure" \
  --data-urlencode "from=$SINCE" --data-urlencode "limit=100")
echo "failed sign-ins since $SINCE: $(printf '%s\n' "$FAILED" | jq '.meta.total')"

# 2. The list leaves the details out. Read one entry for the reason.
for ID in $(printf '%s\n' "$FAILED" | jq -r '.data[:5][].id'); do
  get "$API/$ID" | jq -r '.data | "\(.id) \(.createdAt) \(.targetName): \(.context.reason)"'
done

# 3. Every event about one person, page by page. The person of a failed
#    sign-in is the target of the entry, not the actor.
PAGE=1
while :; do
  ANSWER=$(get "$API" --data-urlencode "targetId=$AUDIT_USER_ID" --data-urlencode "page=$PAGE" \
    --data-urlencode "limit=${PAGE_SIZE:-100}")
  [ "$PAGE" = 1 ] && echo "events about $AUDIT_USER_ID: $(printf '%s\n' "$ANSWER" | jq '.meta.total')"
  printf '%s\n' "$ANSWER" | jq -r '.data[] | "\(.id) \(.eventType) \(.status)"'
  [ "$(printf '%s\n' "$ANSWER" | jq '.meta.hasNextPage')" = "true" ] || break
  PAGE=$((PAGE + 1))
done

# 4. Export the period. The answer is the file itself.
get "$API/export" --data-urlencode "format=csv" --data-urlencode "from=$SINCE" --output "$EXPORT_FILE"
echo "exported: $EXPORT_FILE, $(($(wc -l < "$EXPORT_FILE") - 1)) rows"
