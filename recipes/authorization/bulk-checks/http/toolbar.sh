#!/bin/sh
# Ask about every button of a toolbar with one request, then ask two compound
# questions, with curl.
#
#   sh authorization/bulk-checks/http/toolbar.sh
set -eu

# One permission for each button: view, edit, delete, share.
BUTTONS="${PERMISSIONS:-documents.view,documents.edit,documents.delete,documents.share}"
# The lists as JSON: all four, then the second and the third.
ALL_BUTTONS="\"$(printf '%s\n' "$BUTTONS" | sed 's/,/", "/g')\""
EDIT_OR_DELETE="\"$(printf '%s\n' "$BUTTONS" | cut -d, -f2,3 | sed 's/,/", "/g')\""

# The key asks about another person, so each request names that person.
SUBJECT="{\"type\": \"user\", \"id\": \"$EDITOR_USER_ID\"}"

# These endpoints are not under /orgs/{org}: the API key names the organization.
authz() {
  curl --silent --show-error "$LUMOAUTH_URL/api/v1/authz/$1" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    --data "{\"permissions\": [$2], \"subject\": $SUBJECT}"
  echo
}

# One request for the whole toolbar. The answer has one result for each permission.
authz check-bulk "$ALL_BUTTONS"

# "Any of" and "all of", each with one request.
authz check-any "$EDIT_OR_DELETE"
authz check-all "$EDIT_OR_DELETE"
