#!/bin/sh
# Set attributes on three records, then ask LumoAuth which records the caller
# may read, with curl.
#
#   sh authorization/attribute-policies/http/records.sh
set -eu

ABAC="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/abac"
DEPARTMENT="${DEPARTMENT:-cardiology}"

# These calls take the access token of a signed-in person, not an API key.
abac() {
  method="$1"; path="$2"; shift 2
  curl --silent --show-error --request "$method" "$ABAC$path" \
    --header "Authorization: Bearer $USER_ACCESS_TOKEN" --header "Content-Type: application/json" "$@"
}

# The policies read stored values. An administrator sets them.
USER_ID=$(abac GET /my-attributes | sed -n 's/.*"user_id":"\([^"]*\)".*/\1/p')
abac PUT "/users/$USER_ID/attributes/department" --data "{\"value\": \"$DEPARTMENT\"}" > /dev/null
abac PUT /resources/record/rec-1001/attributes/record_department --data '{"value": "cardiology"}' > /dev/null
abac PUT /resources/record/rec-2001/attributes/record_department --data '{"value": "oncology"}' > /dev/null
abac PUT /resources/record/rec-1002/attributes/record_department --data '{"value": "cardiology"}' > /dev/null
abac PUT /resources/record/rec-1002/attributes/legal_hold --data '{"value": true}' > /dev/null

# The request names the resource and the action. The answer is about the caller.
for RECORD in rec-1001 rec-2001 rec-1002; do
  abac POST /check --data "{\"resourceType\": \"record\", \"resourceId\": \"$RECORD\", \"action\": \"read\"}"
  echo
done

# One request for the three records.
abac POST /check-bulk --data '{"checks": [
  {"resourceType": "record", "resourceId": "rec-1001", "action": "read"},
  {"resourceType": "record", "resourceId": "rec-2001", "action": "read"},
  {"resourceType": "record", "resourceId": "rec-1002", "action": "read"}
]}'
echo
