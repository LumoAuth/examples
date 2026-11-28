#!/bin/sh
# Create a customer organization, make the person who signed up its owner,
# and invite a colleague as administrator, with the lumo CLI and jq.
#
#   sh b2b/customer-organizations/cli/customer.sh
#
# The CLI has no command for customer organizations, so the script uses
# `lumo api`, which calls any path of the Admin API.
set -eu

SLUG="${CUSTOMER_SLUG:-northwind-labs}"
COLLEAGUE="${COLLEAGUE_EMAIL:-maya.chen@northwind.example.com}"

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# A second run answers 409, because the slug is taken. The next call reads the
# organization in both cases. The slug works in place of the ID in every path.
lumo api POST /organizations --data "{\"name\": \"Northwind Labs\", \"slug\": \"$SLUG\"}" > /dev/null 2>&1 || true
ID=$(lumo api GET "/organizations/$SLUG" | jq -r .data.id)
echo "organization: $SLUG ($ID)"

# Every customer organization starts with the roles owner, admin and member.
ROLES=$(lumo api GET "/organizations/$SLUG/roles")
OWNER_ROLE=$(printf '%s\n' "$ROLES" | jq '.data[] | select(.slug == "owner") | .id')
ADMIN_ROLE=$(printf '%s\n' "$ROLES" | jq '.data[] | select(.slug == "admin") | .id')

# The person who signed up has an account already, so no invitation is needed.
# A second run answers 409, because the person is a member.
lumo api POST "/organizations/$SLUG/members" \
  --data "{\"userId\": \"$SIGNUP_USER_ID\", \"roleId\": $OWNER_ROLE}" > /dev/null 2>&1 || true

# The colleague gets an email with a link that works for 7 days. A second run
# sends no second email: LumoAuth limits how often one address is invited.
PENDING=$(lumo api GET "/organizations/$SLUG/invitations" --query status=pending | jq --arg email "$COLLEAGUE" '[.data[] | select(.email == $email)] | length')
if [ "$PENDING" = 0 ]; then
  lumo api POST "/organizations/$SLUG/invitations" \
    --data "{\"email\": \"$COLLEAGUE\", \"roleId\": $ADMIN_ROLE}" > /dev/null
fi

lumo api GET "/organizations/$SLUG/members" | jq -r '.data[] | "member: \(.user.email) as \(.role.slug)"'
lumo api GET "/organizations/$SLUG/invitations" --query status=pending | jq -r '.data[] | "invited: \(.email) as \(.role.slug)"'
echo "portal: $LUMOAUTH_URL/b2b/$LUMOAUTH_ORG_ID/$SLUG/"
