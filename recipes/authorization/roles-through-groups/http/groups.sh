#!/bin/sh
# Give a person a permission through a group, with curl: create a group, give
# it a role, add a member, and ask for the answer before and after.
#
#   sh authorization/roles-through-groups/http/groups.sh
set -eu

PERMISSION="${PERMISSION:-invoices.approve}"
ADMIN="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin"

# One call to the Admin API. The answer is not shown.
admin() {
  method="$1"; path="$2"; shift 2
  curl --silent --show-error --fail --output /dev/null --request "$method" "$ADMIN$path" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" --header "Content-Type: application/json" "$@"
}

# Asks whether the analyst holds the permission, and prints one line.
check() {
  answer=$(curl --silent --show-error "$LUMOAUTH_URL/api/v1/authz/check" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" --header "Content-Type: application/json" \
    --data "{\"permission\": \"$PERMISSION\", \"subject\": {\"type\": \"user\", \"id\": \"$ANALYST_USER_ID\"}}")
  case "$answer" in
    *'"allowed":true'*) echo "$1: $PERMISSION -> allowed" ;;
    *) echo "$1: $PERMISSION -> denied" ;;
  esac
}

check "before the group"

# The group gets the role. A path takes the slug of a group in place of its ID.
admin POST /groups --data '{"name": "Finance", "slug": "finance", "description": "The finance team"}'
admin PUT /groups/finance/roles --data '{"roles": ["invoice-approver"]}'

admin POST /groups/finance/members --data "{\"userId\": \"$ANALYST_USER_ID\"}"
check "member of finance"

admin DELETE "/groups/finance/members/$ANALYST_USER_ID"
check "removed from finance"

# Delete the group, so that the script can run again.
admin DELETE /groups/finance
