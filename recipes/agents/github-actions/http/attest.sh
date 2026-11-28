#!/bin/sh
# Runs inside a GitHub Actions job: exchange the OIDC token of the job for a
# LumoAuth token of the agent, with curl. The workflow file runs it with
#
#   sh attest.sh
#
# The script needs curl and jq. The runners of GitHub have both.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# 1. Ask GitHub for the OIDC token of this job. The audience is the address
#    of the agent, so the token is of no use for another agent or service.
#    GitHub sets the two ACTIONS_ variables when the job has id-token: write.
GITHUB_OIDC_TOKEN=$(curl --silent --show-error --fail --get "$ACTIONS_ID_TOKEN_REQUEST_URL" \
  --header "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  --data-urlencode "audience=$API/agents/$AGENT_ID" | jq -r '.value')

# 2. Send that token to the attestation endpoint of the agent. LumoAuth
#    checks the signature of GitHub, the audience, the repository and the branch.
ANSWER=$(curl --silent --show-error "$API/agents/$AGENT_ID/attest" \
  --header "Content-Type: application/json" \
  --data "{\"attestation_token\": \"$GITHUB_OIDC_TOKEN\"}")

TOKEN=$(printf '%s\n' "$ANSWER" | jq -r '.access_token // empty')
if [ -z "$TOKEN" ]; then
  # The answer never says which check failed. The audit log of the organization does.
  echo "refused: $(printf '%s\n' "$ANSWER" | jq -r '.error')"
  exit 1
fi
printf '%s\n' "$ANSWER" | jq -r '
  "workload: \(.identity.subject)",
  "token: \(.token_type), valid for \(.expires_in) seconds",
  "scope: \(.scope)"'

# 3. Use the token like the token of any other agent.
curl --silent --show-error --fail "$API/agents/me" --header "Authorization: Bearer $TOKEN" |
  jq -r '"agent: \(.identity.agent_id) (\(.identity.status))"'
