#!/bin/sh
# An administrator brings the agent back, with curl.
#
#   sh agents/kill-switch/http/reactivate.sh
set -eu

# The status becomes "active". Nothing that the suspension revoked comes
# back: the agent requests a new token.
curl --silent --show-error --request POST \
  "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/agents/$AGENT_ID/enable" \
  --header "X-API-Key: $LUMOAUTH_API_KEY"
echo
