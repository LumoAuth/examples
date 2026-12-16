#!/bin/sh
# Ask LumoAuth whether the caller may export a report. The policy of the
# setup script allows it only with a compliant managed device.
#
#   sh operations/device-posture/http/check.sh
#
# The script needs curl and jq.
set -eu

# The call takes the access token of a signed-in person, not an API key:
# the answer is about that person.
ANSWER=$(curl --silent --show-error --fail-with-body "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/abac/check" \
  --header "Authorization: Bearer $USER_ACCESS_TOKEN" \
  --header "Content-Type: application/json" \
  --data '{"resourceType": "report", "resourceId": "q3-revenue", "action": "export"}') || {
  # An error is no decision, for example with an access token that expired.
  echo "no decision: $ANSWER" >&2
  exit 1
}

printf '%s\n' "$ANSWER" | jq -r '"export q3-revenue -> \(if .allowed then "allowed" else "denied" end) (\(.reason))"'
