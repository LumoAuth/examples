#!/bin/sh
# Ask LumoAuth whether a person holds a permission, with curl.
#
#   sh authorization/check-a-permission/http/check.sh
set -eu

PERMISSION="${PERMISSION:-documents.edit}"

for USER_ID in "$EDITOR_USER_ID" "$READER_USER_ID"; do
  # The check endpoint is not under /orgs/{org}: the API key names the organization.
  curl --silent --show-error "$LUMOAUTH_URL/api/v1/authz/check" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    --data "{\"permission\": \"$PERMISSION\", \"subject\": {\"type\": \"user\", \"id\": \"$USER_ID\"}}"
  echo
done
