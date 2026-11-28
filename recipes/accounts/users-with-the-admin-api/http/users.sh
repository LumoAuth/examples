#!/bin/sh
# Create a user, change the name, block the user, and find the user in the
# list again, with curl.
#
#   sh accounts/users-with-the-admin-api/http/users.sh
#
# The script needs curl and jq. The API key needs the scopes
# admin:users:read and admin:users:write.
set -eu

API="${LUMOAUTH_URL:-https://app.lumoauth.dev}/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/users"
EMAIL=lena.hoffmann@example.com

# One call to the Admin API: prints the answer, then the status on a last line.
call() {
  curl -sS -w '\n%{http_code}' -H "X-API-Key: $LUMOAUTH_API_KEY" -H 'Content-Type: application/json' "$@"
}

# 1. Create the user. Without a password, the person signs in with another
#    method or sets a password through a reset link.
ANSWER=$(call -X POST "$API" \
  -d "{\"email\": \"$EMAIL\", \"name\": \"Lena Hoffmann\", \"givenName\": \"Lena\", \"familyName\": \"Hoffmann\"}")
STATUS=$(printf '%s\n' "$ANSWER" | tail -n 1)
if [ "$STATUS" = 201 ]; then
  USER_ID=$(printf '%s\n' "$ANSWER" | sed '$d' | jq -r .data.id)
elif [ "$STATUS" = 409 ]; then
  # A user with this address exists, from an earlier run.
  USER_ID=$(call -G "$API" --data-urlencode "search=$EMAIL" | sed '$d' |
    jq -r --arg email "$EMAIL" '.data[] | select(.email == $email) | .id')
else
  echo "$ANSWER" >&2
  exit 1
fi
echo "user: $EMAIL ($USER_ID)"

# 2. Change the name. PATCH changes only the fields that you send.
NAME=$(call -X PATCH "$API/$USER_ID" -d '{"name": "Lena Hoffmann-Weber", "familyName": "Hoffmann-Weber"}' |
  sed '$d' | jq -r .data.name)
echo "updated: $NAME"

# 3. Block the user. This ends the sessions of the user and revokes the
#    tokens that were issued to the user.
call -X POST "$API/$USER_ID/block" > /dev/null
echo "blocked: $EMAIL"

# 4. List the blocked users whose email, name or username contains
#    "hoffmann", page by page. The search is case-sensitive.
ROWS=""
PAGE=1
while :; do
  ANSWER=$(call -G "$API" -d search=hoffmann -d blocked=true -d page="$PAGE" -d limit=25 | sed '$d')
  ROWS="$ROWS$(printf '%s\n' "$ANSWER" | jq -r '.data[] | "  \(.email)  \(.name)"')
"
  [ "$(printf '%s\n' "$ANSWER" | jq -r .pagination.hasNextPage)" = true ] || break
  PAGE=$((PAGE + 1))
done
echo "blocked users matching \"hoffmann\": $(printf '%s' "$ROWS" | grep -c .)"
printf '%s' "$ROWS"
