#!/bin/sh
# A workload exchanges the token of its platform for a LumoAuth token of the
# agent, with curl. In a pod, the manifest sets the variables and mounts the
# token file.
#
#   sh agents/kubernetes-and-cloud-workloads/http/agent.sh
#
# The script needs curl and jq.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# 1. Read the token of the platform. On Kubernetes it is a file that the
#    kubelet renews. On another platform, only this step changes.
PLATFORM_TOKEN=$(cat "${WORKLOAD_TOKEN_FILE:-/var/run/secrets/lumoauth/token}")

# 2. Send it to the attestation endpoint of the agent. LumoAuth checks the
#    signature of the cluster, the audience, the namespace and the service account.
ANSWER=$(curl --silent --show-error "$API/agents/$AGENT_ID/attest" \
  --header "Content-Type: application/json" \
  --data "{\"attestation_token\": \"$PLATFORM_TOKEN\"}")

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
