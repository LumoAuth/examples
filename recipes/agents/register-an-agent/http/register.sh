#!/bin/sh
# Register an agent through the Admin API, read it back, and try to add a
# capability in the wrong form.
#
#   sh agents/register-an-agent/http/register.sh
#
# The script needs curl and jq.
set -eu

AGENTS="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/agents"
NAME="Invoice intake agent"
# The answer of the registration holds the client secret, and LumoAuth shows
# it once. Keep the file outside the repository.
AGENT_FILE="${AGENT_FILE:-$HOME/invoice-intake-agent.json}"

api() { # method, address, body
  curl --silent --show-error --fail-with-body --request "$1" "$2" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" ${3:+--data "$3"}
}

# 1. Register the agent. A name is a label, not a key: a second registration
#    with the same name creates a second agent, so look for the name first.
AGENT_ID=$(api GET "$AGENTS?search=Invoice%20intake" |
  jq -r --arg name "$NAME" '[.data[] | select(.name == $name) | .agentId][0] // empty')

if [ -z "$AGENT_ID" ]; then
  # 2. The identity type says how the agent proves who it is. It is fixed from
  #    here on. Each capability has the form <resource>:<action>.
  (umask 077 && api POST "$AGENTS" '{
    "name": "Invoice intake agent",
    "description": "Reads incoming invoices and proposes them for approval.",
    "identityType": "client_secret",
    "capabilities": ["invoices:read", "invoices:propose"]
  }' > "$AGENT_FILE")
  AGENT_ID=$(jq -r '.data.agentId' "$AGENT_FILE")
  echo "registered: $AGENT_ID"
  echo "client secret: saved in $AGENT_FILE"
else
  echo "already registered: $AGENT_ID"
fi

# 3. Read the agent back.
api GET "$AGENTS/$AGENT_ID" | jq -r '.data |
  "status: \(.status)",
  "identity type: \(.identityType)",
  "capabilities: \(.capabilities | join(" "))"'

# 4. A capability in the dot form is refused, and the stored list stays as it is.
STATUS=$(curl --silent --output /dev/null --write-out '%{http_code}' --request PUT "$AGENTS/$AGENT_ID/scopes" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" \
  --header "Content-Type: application/json" \
  --data '{"scopes": ["invoices:read", "invoices:propose", "invoices.pay"]}')
echo "add invoices.pay: $STATUS"
