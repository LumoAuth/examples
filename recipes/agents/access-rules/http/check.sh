#!/bin/sh
# The agent requests a token. An access rule that the agent does not meet
# refuses the request, and the answer names the rule's condition.
#
#   sh agents/access-rules/http/check.sh
set -eu

ANSWER=$(mktemp)
STATUS=$(curl --silent --show-error --output "$ANSWER" --write-out '%{http_code}' \
  "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth/token" \
  --user "$LUMOAUTH_AGENT_CLIENT_ID:$LUMOAUTH_AGENT_CLIENT_SECRET" \
  --data "grant_type=client_credentials")

if [ "$STATUS" = 200 ]; then
  echo "200: the agent received a token"
else
  # The description ends with the reason, for example (ip_not_allowed).
  echo "$STATUS: $(cat "$ANSWER")"
fi
rm -f "$ANSWER"
