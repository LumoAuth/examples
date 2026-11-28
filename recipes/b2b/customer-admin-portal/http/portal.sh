#!/bin/sh
# Let the administrators of your customers invite people who have no account
# yet, and print the address of the portal of one customer, with curl and jq.
#
#   sh b2b/customer-admin-portal/http/portal.sh
set -eu

SLUG="${CUSTOMER_SLUG:-northwind-labs}"
ORGANIZATION="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/organization"

# Without this setting a customer administrator can invite only people who
# have an account in your organization already. `settings` is merged one key
# at a time, so the other settings stay as they are.
curl --silent --show-error --request PATCH "$ORGANIZATION" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" \
  --header "Content-Type: application/json" \
  --data '{"settings": {"b2b_org_admins_may_invite_new_accounts": true}}' > /dev/null

ALLOWED=$(curl --silent --show-error "$ORGANIZATION" --header "X-API-Key: $LUMOAUTH_API_KEY" \
  | jq .data.settings.b2b_org_admins_may_invite_new_accounts)
echo "customer administrators may invite people with no account: $ALLOWED"

# Each customer organization has its own portal. Put this link on the page
# "Manage team" of your product.
MEMBERS=$(curl --silent --show-error "${ORGANIZATION}s/$SLUG" --header "X-API-Key: $LUMOAUTH_API_KEY" \
  | jq .data.memberCount)
echo "members of $SLUG: $MEMBERS"
echo "portal: $LUMOAUTH_URL/b2b/$LUMOAUTH_ORG_ID/$SLUG/"
