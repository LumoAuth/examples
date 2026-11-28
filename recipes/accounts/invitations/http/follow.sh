#!/bin/sh
# Follow an invitation: ask whether the invited person has an account yet,
# and which roles the account holds, with curl.
#
#   sh accounts/invitations/http/follow.sh
#
# The script needs curl and jq.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
EMAIL="${INVITED_EMAIL:-maya.chen@example.com}"

# An invitation creates no account. The account exists from the moment at
# which the person accepts, so search for the address.
USER_ID=$(curl --silent --show-error --fail-with-body --get "$API/admin/users" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" --data-urlencode "search=$EMAIL" |
  jq -r --arg email "$EMAIL" '[.data[] | select(.email == $email) | .id][0] // empty')

if [ -z "$USER_ID" ]; then
  echo "$EMAIL: no account yet"
  exit 0
fi

# The roles of the invitation are on the account at once.
curl --silent --show-error --fail-with-body "$API/admin/users/$USER_ID/roles" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" |
  jq -r --arg email "$EMAIL" '"\($email): joined, roles: \([.data[].slug] | join(", "))"'
