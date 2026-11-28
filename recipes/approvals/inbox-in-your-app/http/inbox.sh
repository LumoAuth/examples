#!/bin/sh
# The calls of an approvals inbox, with the access token of an approver.
# Needs curl and jq.
#
#   sh approvals/inbox-in-your-app/http/inbox.sh                      the queue
#   sh approvals/inbox-in-your-app/http/inbox.sh approve jit_…        a decision
#   sh approvals/inbox-in-your-app/http/inbox.sh deny jit_…
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

if [ $# -eq 0 ]; then
  # The queue: the requests that this person may decide.
  curl --silent --show-error "$API/jit/pending" \
    --header "Authorization: Bearer $APPROVER_ACCESS_TOKEN" |
    jq -r '(.pending_requests // [])[] | .authorization_details as $d |
      "\(.request_id) \(.agent_name): \($d.actions // [] | join(", ")) \($d.type) \($d.identifier // "") (\(.risk_level))"'
  exit 0
fi

# A decision: "approve" or "deny", and the ID of the request. A note or a
# reason stays inside the organization. The agent does not see it.
case "$1" in
  approve) body='{"notes": "Decided in the approvals desk."}' ;;
  deny) body='{"reason": "Decided in the approvals desk."}' ;;
  *) echo "usage: inbox.sh [approve|deny jit_…]" >&2; exit 2 ;;
esac
curl --silent --show-error --request POST "$API/jit/$1/$2" \
  --header "Authorization: Bearer $APPROVER_ACCESS_TOKEN" \
  --header "Content-Type: application/json" \
  --data "$body" | jq -r --arg id "$2" '"\(.request_id // $id): \(.status // .error)"'
