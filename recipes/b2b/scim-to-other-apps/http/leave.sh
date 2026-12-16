#!/bin/sh
# The person leaves: block the account, with curl and jq. Run it when the
# person is at the target. LumoAuth pushes the state that an account has when
# the push runs, and it never creates a blocked person there.
#
#   sh b2b/scim-to-other-apps/http/leave.sh
set -eu

ADMIN="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin"
EMAIL="${PERSON_EMAIL:-jordan.lee@northwind.example.com}"

admin() {
  method="$1"; path="$2"; shift 2
  curl --silent --show-error --globoff --request "$method" "$ADMIN$path" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" --header "Content-Type: application/json" "$@"
}

USER_ID=$(admin GET "/users?search=$EMAIL" | jq -r --arg email "$EMAIL" '.data[] | select(.email == $email) | .id')
[ -n "$USER_ID" ] || { echo "No account with the address $EMAIL. Run changes.sh first." >&2; exit 1; }

# A block sends the person to the target with active false.
admin POST "/users/$USER_ID/block" | jq -r '"\(.data.email // "person"): blocked \(.data.blocked // .data.isBlocked)"'
