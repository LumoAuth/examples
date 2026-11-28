#!/bin/sh
# An administrator suspends the agent, with the lumo CLI.
#
#   sh agents/kill-switch/cli/suspend.sh
set -eu

# The status becomes "suspended". In the same step LumoAuth revokes the
# tokens, the approvals and the gateway keys that the agent holds.
lumo api POST "/agents/$AGENT_ID/disable"

lumo agents get "$AGENT_ID" --output json
