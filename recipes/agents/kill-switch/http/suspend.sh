#!/bin/sh
# An administrator suspends the agent, with curl.
#
#   sh agents/kill-switch/http/suspend.sh
set -eu

# The status becomes "suspended". In the same step LumoAuth revokes the
# tokens, the approvals and the gateway keys that the agent holds.
curl --silent --show-error --request POST \
  "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/agents/$AGENT_ID/disable" \
  --header "X-API-Key: $LUMOAUTH_API_KEY"
echo
