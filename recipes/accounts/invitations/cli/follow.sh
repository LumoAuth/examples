#!/bin/sh
# Follow an invitation: ask whether the invited person has an account yet,
# and which roles the account holds, with the lumo CLI.
#
#   sh accounts/invitations/cli/follow.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"
EMAIL="${INVITED_EMAIL:-maya.chen@example.com}"

# An invitation creates no account. The account exists from the moment at
# which the person accepts, so search for the address.
USER_ID=$(lumo users list --search "$EMAIL" -o json |
  jq -r --arg email "$EMAIL" '[.data[] | select(.email == $email) | .id][0] // empty')

if [ -z "$USER_ID" ]; then
  echo "$EMAIL: no account yet"
  exit 0
fi

# The roles of the invitation are on the account at once.
lumo users roles get "$USER_ID" -o json |
  jq -r --arg email "$EMAIL" '"\($email): joined, roles: \([.data[].slug] | join(", "))"'
