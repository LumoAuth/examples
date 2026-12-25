#!/bin/sh
# Give a person a permission through a group, with the lumo CLI: create a
# group, give it a role, add a member, and ask for the answer before and after.
#
#   sh authorization/roles-through-groups/cli/groups.sh
set -eu

PERMISSION="${PERMISSION:-invoices.approve}"

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# Asks whether the analyst holds the permission, and prints one line.
check() {
  answer=$(lumo api POST /api/v1/authz/check --output json \
    --data "{\"permission\": \"$PERMISSION\", \"subject\": {\"type\": \"user\", \"id\": \"$ANALYST_USER_ID\"}}")
  case "$answer" in
    *'"allowed": true'*) echo "$1: $PERMISSION -> allowed" ;;
    *) echo "$1: $PERMISSION -> denied" ;;
  esac
}

check "before the group"

# The group gets the role. The CLI has no command for the roles of a group,
# so `lumo api` calls the endpoint. A path takes the slug of a group.
lumo groups create --name "Finance" --description "The finance team" --quiet > /dev/null
lumo api PUT /groups/finance/roles --data '{"roles": ["invoice-approver"]}' > /dev/null

lumo groups members add finance --users "$ANALYST_USER_ID" > /dev/null
check "member of finance"

lumo groups members remove finance --users "$ANALYST_USER_ID" > /dev/null
check "removed from finance"

# Delete the group, so that the script can run again. A script has no person
# to ask, so it passes --yes. A release of the CLI that does not know the
# flag sends a DELETE without a question.
if lumo api --help 2>&1 | grep -q -e '--yes'; then
  lumo api DELETE /groups/finance --yes > /dev/null
else
  lumo api DELETE /groups/finance > /dev/null
fi
