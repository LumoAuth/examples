#!/bin/sh
# Go back to the default text of the sign-in link email.
#
#   sh operations/email-and-sms/http/revert.sh
set -eu

curl --silent --show-error --fail-with-body --request DELETE \
  "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/email-templates/magic_link" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" > /dev/null
echo "magic_link: back to the default text"
