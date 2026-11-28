#!/bin/sh
# Call the three routes of any version of the API, with curl: without a token,
# as a reader, and as an editor. Prints the status of each answer.
#
#   sh authorization/protect-routes/http/try.sh
set -eu

API="${API_URL:-http://localhost:3001}"

call() {
  label="$1"; method="$2"; path="$3"; token="${4:-}"
  if [ -n "$token" ]; then
    status=$(curl --silent --output /dev/null --write-out '%{http_code}' --request "$method" "$API$path" \
      --header "Authorization: Bearer $token")
  else
    status=$(curl --silent --output /dev/null --write-out '%{http_code}' --request "$method" "$API$path")
  fi
  echo "$label: $status"
}

call "public, no token" GET /public
call "me, no token" GET /me
call "me, reader" GET /me "$READER_TOKEN"
call "edit, reader" PUT /documents/q4-report "$READER_TOKEN"
call "edit, editor" PUT /documents/q4-report "$EDITOR_TOKEN"
