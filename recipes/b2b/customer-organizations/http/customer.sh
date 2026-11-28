#!/bin/sh
# Create a customer organization, make the person who signed up its owner,
# and invite a colleague as administrator, with curl and jq.
#
#   sh b2b/customer-organizations/http/customer.sh
set -eu

SLUG="${CUSTOMER_SLUG:-northwind-labs}"
COLLEAGUE="${COLLEAGUE_EMAIL:-maya.chen@northwind.example.com}"
ORGANIZATIONS="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/organizations"

api() {
  curl --silent --show-error --request "$1" "$ORGANIZATIONS$2" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    ${3:+--data "$3"}
}

# A second run answers 409, because the slug is taken. The next call reads the
# organization in both cases. The slug works in place of the ID in every path.
api POST "" "{\"name\": \"Northwind Labs\", \"slug\": \"$SLUG\"}" > /dev/null
ID=$(api GET "/$SLUG" | jq -r .data.id)
echo "organization: $SLUG ($ID)"

# Every customer organization starts with the roles owner, admin and member.
ROLES=$(api GET "/$SLUG/roles")
OWNER_ROLE=$(printf '%s\n' "$ROLES" | jq '.data[] | select(.slug == "owner") | .id')
ADMIN_ROLE=$(printf '%s\n' "$ROLES" | jq '.data[] | select(.slug == "admin") | .id')

# The person who signed up has an account already, so no invitation is needed.
# A second run answers 409, because the person is a member.
api POST "/$SLUG/members" "{\"userId\": \"$SIGNUP_USER_ID\", \"roleId\": $OWNER_ROLE}" > /dev/null

# The colleague gets an email with a link that works for 7 days. A second run
# sends no second email: LumoAuth limits how often one address is invited.
PENDING=$(api GET "/$SLUG/invitations?status=pending" | jq --arg email "$COLLEAGUE" '[.data[] | select(.email == $email)] | length')
if [ "$PENDING" = 0 ]; then
  api POST "/$SLUG/invitations" "{\"email\": \"$COLLEAGUE\", \"roleId\": $ADMIN_ROLE}" > /dev/null
fi

api GET "/$SLUG/members" | jq -r '.data[] | "member: \(.user.email) as \(.role.slug)"'
api GET "/$SLUG/invitations?status=pending" | jq -r '.data[] | "invited: \(.email) as \(.role.slug)"'
echo "portal: $LUMOAUTH_URL/b2b/$LUMOAUTH_ORG_ID/$SLUG/"
