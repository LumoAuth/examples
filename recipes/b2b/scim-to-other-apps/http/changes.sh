#!/bin/sh
# Make the changes that LumoAuth pushes to the target, with curl and jq: a new
# person, a group with that person, and a block when the person leaves.
#
#   sh b2b/scim-to-other-apps/http/changes.sh
set -eu

ADMIN="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin"
EMAIL="${PERSON_EMAIL:-jordan.lee@northwind.example.com}"

admin() {
  method="$1"; path="$2"; shift 2
  curl --silent --show-error --globoff --request "$method" "$ADMIN$path" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" --header "Content-Type: application/json" "$@"
}

# A new person: LumoAuth sends POST /Users to the target. A second run finds
# the person of the first run.
USER_ID=$(admin GET "/users?search=$EMAIL" | jq -r --arg email "$EMAIL" '.data[] | select(.email == $email) | .id')
if [ -z "$USER_ID" ]; then
  USER_ID=$(admin POST /users --data "{\"email\": \"$EMAIL\", \"name\": \"Jordan Lee\", \"emailVerified\": true}" | jq -r .data.id)
else
  # A blocked account is not on the target. Unblocking sends it again.
  admin POST "/users/$USER_ID/unblock" > /dev/null
fi
echo "person: $EMAIL ($USER_ID)"

# A group with the person in it: LumoAuth sends the group and its members.
if [ "$(admin GET /groups/support --output /dev/null --write-out '%{http_code}')" = 404 ]; then
  admin POST /groups --data '{"name": "Support", "slug": "support", "description": "The support team"}' > /dev/null
fi
admin PUT "/users/$USER_ID/groups" --data '{"groups": ["support"]}' > /dev/null
admin GET /groups/support/members | jq -r '"group: support, members: \([.data[].email] | join(", "))"'

# The person leaves. A block sends the person to the target with active false.
admin POST "/users/$USER_ID/block" | jq -r '"\(.data.email // "person"): blocked \(.data.blocked // .data.isBlocked)"'
