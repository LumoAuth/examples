#!/bin/sh
# An administrator brings the agent back, with the lumo CLI.
#
#   sh agents/kill-switch/cli/reactivate.sh
set -eu

# The status becomes "active". Nothing that the suspension revoked comes
# back: the agent requests a new token.
lumo agents enable "$AGENT_ID"
