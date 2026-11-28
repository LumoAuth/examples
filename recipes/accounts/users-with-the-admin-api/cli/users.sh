#!/bin/sh
# Create a user, change the name, block the user, and find the user in the
# list again, with the lumo CLI.
#
#   sh accounts/users-with-the-admin-api/cli/users.sh
#
# The script needs the lumo CLI and jq. The API key needs the scopes
# admin:users:read and admin:users:write.
set -eu

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

EMAIL=lena.hoffmann@example.com

# 1. Create the user. Without a password, the person signs in with another
#    method or sets a password through a reset link. With -o json, a refusal
#    is printed as JSON too, with the HTTP status.
if ANSWER=$(lumo users create --email "$EMAIL" --name "Lena Hoffmann" \
  --given-name Lena --family-name Hoffmann -o json); then
  USER_ID=$(printf '%s\n' "$ANSWER" | jq -r .data.id)
elif [ "$(printf '%s\n' "$ANSWER" | jq -r .status)" = 409 ]; then
  # A user with this address exists, from an earlier run.
  USER_ID=$(lumo users get "$EMAIL" -o json | jq -r .data.id)
else
  echo "$ANSWER" >&2
  exit 1
fi
echo "user: $EMAIL ($USER_ID)"

# 2. Change the name. Only the flags that you pass are changed.
NAME=$(lumo users update "$USER_ID" --name "Lena Hoffmann-Weber" \
  --family-name Hoffmann-Weber -o json | jq -r .data.name)
echo "updated: $NAME"

# 3. Block the user. This ends the sessions of the user and revokes the
#    tokens that were issued to the user.
lumo users block "$USER_ID" -o json > /dev/null
echo "blocked: $EMAIL"

# 4. List the blocked users whose email, name or username contains
#    "hoffmann", page by page. The search is case-sensitive.
ROWS=""
PAGE=1
while :; do
  ANSWER=$(lumo users list --search hoffmann --blocked --page "$PAGE" --limit 25 -o json)
  ROWS="$ROWS$(printf '%s\n' "$ANSWER" | jq -r '.data[] | "  \(.email)  \(.name)"')
"
  [ "$(printf '%s\n' "$ANSWER" | jq -r .pagination.hasNextPage)" = true ] || break
  PAGE=$((PAGE + 1))
done
echo "blocked users matching \"hoffmann\": $(printf '%s' "$ROWS" | grep -c .)"
printf '%s' "$ROWS"
