#!/bin/sh
# Chooses what happens when a person without a second factor signs in at risk,
# and prints the last decisions of the risk engine.
#
#   sh sign-in/adaptive-mfa/cli/adaptive.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# allow, prompt, email or block. With email, LumoAuth asks for a code that it sends by email.
lumo settings update auth --set no_mfa_action="${NO_MFA_ACTION:-email}" > /dev/null
lumo settings get auth -o json | jq -r '"risky sign-in without a second factor: \(.data.no_mfa_action)"'
lumo mfa policy get -o json | jq -r '"MFA requirement: \(.data.requirement)"'

# Each scored sign-in is an audit event. Its details hold the decision, the score and the signals.
for id in $(lumo api GET /audit-logs -Q eventType=adaptive_auth.decision -Q limit=5 -o json | jq -r '.data[].id'); do
  lumo logs get "$id" -o json | jq -r '.data | "\(.createdAt)  \(.context.decision)  score \(.context.risk_score)  \(.context.signals | join(" "))"'
done
