#!/bin/sh
# Show the roles that an applied draft created, and test them with a
# permission check, with the lumo CLI and jq.
#
#   sh authorization/policies-from-plain-language/cli/review.sh
set -eu

# The slugs come from the draft. Set ROLES when your draft named other roles.
ROLES="${ROLES:-support_lead support_agent}"

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

for role in $ROLES; do
  lumo roles get "$role" -o json | jq -r '.data | "\(.slug): \([.permissions[].slug] | join(", "))"'
done

# A person who holds the first role. The check endpoint is not under
# /orgs/{org}: `lumo api` takes the path as it is.
for permission in refunds.issue tickets.reply; do
  lumo api POST /api/v1/authz/check \
    --data "{\"permission\": \"$permission\", \"subject\": {\"type\": \"user\", \"id\": \"$LEAD_USER_ID\"}}" \
    | jq -r --arg p "$permission" '"lead: \($p) -> \(if .allowed then "allowed" else "denied" end)"'
done
