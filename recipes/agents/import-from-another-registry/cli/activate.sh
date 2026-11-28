#!/bin/sh
# Review the agents that a registry sync imported, give one of them its
# capabilities, and activate it.
#
#   sh agents/import-from-another-registry/cli/activate.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI has its own names for the three values of the recipes.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# 1. List the imported agents. The ID of an imported agent starts with the
#    name of its registry, for example okta-agent-sso-. A new one is inactive.
lumo agents list --search "$REGISTRY-" -o json |
  jq -r '.data[] | "\(.agentId): \(.name) (\(.status))"'

# 2. An imported agent has no capabilities. Give this one what it needs.
lumo agents update "$AGENT_ID" --capabilities "$CAPABILITIES" -o json | jq -r '"update: \(.message)"'

# 3. Activate it. From now on it can ask for tokens.
lumo agents enable "$AGENT_ID" -o json | jq -r '"activate: \(.message)"'

# 4. Read the agent back.
lumo agents get "$AGENT_ID" -o json |
  jq -r '.data | "\(.agentId): \(.status), \(.identityType), capabilities \(.capabilities | join(" "))"'
