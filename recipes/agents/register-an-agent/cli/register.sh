#!/bin/sh
# Register an agent with the lumo CLI, read it back, and try to add a
# capability in the wrong form.
#
#   sh agents/register-an-agent/cli/register.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI has its own names for the three values of the recipes.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

NAME="Invoice intake agent"
# The answer of the registration holds the client secret, and LumoAuth shows
# it once. Keep the file outside the repository.
AGENT_FILE="${AGENT_FILE:-$HOME/invoice-intake-agent.json}"

# 1. Register the agent. A name is a label, not a key: a second registration
#    with the same name creates a second agent, so look for the name first.
AGENT_ID=$(lumo agents list --search "Invoice intake" -o json |
  jq -r --arg name "$NAME" '[.data[] | select(.name == $name) | .agentId][0] // empty')

if [ -z "$AGENT_ID" ]; then
  # 2. The identity type says how the agent proves who it is. It is fixed from
  #    here on. Each capability has the form <resource>:<action>.
  (umask 077 && lumo agents create -o json \
    --name "$NAME" \
    --description "Reads incoming invoices and proposes them for approval." \
    --type client_secret \
    --capabilities invoices:read,invoices:propose > "$AGENT_FILE")
  AGENT_ID=$(jq -r '.data.agentId' "$AGENT_FILE")
  echo "registered: $AGENT_ID"
  echo "client secret: saved in $AGENT_FILE"
else
  echo "already registered: $AGENT_ID"
fi

# 3. Read the agent back.
lumo agents get "$AGENT_ID" -o json | jq -r '.data |
  "status: \(.status)",
  "identity type: \(.identityType)",
  "capabilities: \(.capabilities | join(" "))"'

# 4. A capability in the dot form is refused, and the stored list stays as it
#    is. The CLI prints the error as JSON and exits with a status that is not 0.
STATUS=$(lumo agents update "$AGENT_ID" -o json \
  --capabilities invoices:read,invoices:propose,invoices.pay | jq -r '.status // 200')
echo "add invoices.pay: $STATUS"
