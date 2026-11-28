#!/bin/sh
# Check what LumoAuth still holds about a person: the account, and the audit
# log entries by and about the person. Run it before and after the erasure.
#
#   sh operations/privacy-requests/http/check.sh
#
# The script needs curl and jq.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
EMAIL="${PRIVACY_USER_EMAIL:-privacy-user@example.com}"
NAME="${PRIVACY_USER_NAME:-Sam Taylor}"

# 1. The account. An erasure that anonymizes keeps the record under a new
#    address and name. A hard delete removes it, and the API answers 404.
ACCOUNT=$(curl --silent --write-out '\n%{http_code}' \
  "$API/admin/users/$PRIVACY_USER_ID" --header "X-API-Key: $LUMOAUTH_API_KEY")
if [ "$(printf '%s\n' "$ACCOUNT" | tail -n 1)" = 200 ]; then
  printf '%s\n' "$ACCOUNT" | sed '$d' | jq -r '.data | "account: \(.email) (\(.name)), active: \(.isActive)"'
else
  echo "account: HTTP $(printf '%s\n' "$ACCOUNT" | tail -n 1)"
fi

# 2. The audit log entries in which the person is the actor or the target.
#    The erasure keeps them, and removes the email address and the name.
logs() {
  curl --silent --show-error --fail "$API/admin/audit-logs?$1=$PRIVACY_USER_ID&limit=100" \
    --header "X-API-Key: $LUMOAUTH_API_KEY"
}
ENTRIES=$( (logs actorId; logs targetId) | jq -s '[.[].data[]] | unique_by(.id)')
echo "audit log entries of the person: $(printf '%s\n' "$ENTRIES" | jq 'length')"
printf '%s\n' "$ENTRIES" | jq -r '.[] | "  \(.eventType) actor=\(.actorName // "-") target=\(.targetName // "-")"'
echo "entries that hold the email address or the name: $(printf '%s\n' "$ENTRIES" | jq --arg email "$EMAIL" --arg name "$NAME" \
  '[.[] | tostring | select(contains($email) or contains($name))] | length')"
