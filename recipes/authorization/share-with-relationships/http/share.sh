#!/bin/sh
# Ask LumoAuth who is related to a document, and list everyone who can view it,
# with curl.
#
#   sh authorization/share-with-relationships/http/share.sh
set -eu

ZANZIBAR="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/zanzibar"
DOCUMENT="document:q4-report"

# Maya is the owner, Noah is an editor, and Priya is a viewer of the folder.
for QUESTION in "user:maya editor" "user:noah viewer" "user:noah owner" "user:priya viewer" "user:priya editor"; do
  SUBJECT="${QUESTION% *}"
  RELATION="${QUESTION#* }"
  # This endpoint names the subject "user".
  curl --silent --show-error "$ZANZIBAR/check" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    --data "{\"object\": \"$DOCUMENT\", \"relation\": \"$RELATION\", \"user\": \"$SUBJECT\"}"
  echo
done

# The answer is a tree. Its leaves hold the subjects.
curl --silent --show-error "$ZANZIBAR/expand" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" \
  --header "Content-Type: application/json" \
  --data "{\"object\": \"$DOCUMENT\", \"relation\": \"viewer\"}"
echo
