#!/bin/sh
# Ask LumoAuth an authorization question in the AuthZEN shape: one evaluation,
# then a batch, then the same question at the permission check.
#
#   sh authorization/authzen/http/evaluate.sh
set -eu

RESOURCE_TYPE="${RESOURCE_TYPE:-report}"
ACTION="${ACTION:-publish}"

# These endpoints are not under /orgs/{org}: the API key names the organization.
authz() {
  curl --silent --show-error "$LUMOAUTH_URL/api/v1/authz/$1" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    --data "$2"
  echo
}

# One evaluation: may the publisher publish the report q4?
authz v1/evaluation "{
  \"subject\": {\"type\": \"user\", \"id\": \"$PUBLISHER_USER_ID\"},
  \"action\": {\"name\": \"$ACTION\"},
  \"resource\": {\"type\": \"$RESOURCE_TYPE\", \"id\": \"q4\"}
}"

# A batch. The action and the resource at the top apply to every entry, and
# each entry names its own subject. The answers come in the same order.
authz v1/evaluations "{
  \"action\": {\"name\": \"$ACTION\"},
  \"resource\": {\"type\": \"$RESOURCE_TYPE\", \"id\": \"q4\"},
  \"evaluations\": [
    {\"subject\": {\"type\": \"user\", \"id\": \"$PUBLISHER_USER_ID\"}},
    {\"subject\": {\"type\": \"user\", \"id\": \"$INTERN_USER_ID\"}}
  ]
}"

# The same question at the permission check gives the same answer.
authz check "{
  \"permission\": \"$RESOURCE_TYPE.$ACTION\",
  \"subject\": {\"type\": \"user\", \"id\": \"$PUBLISHER_USER_ID\"}
}"
