#!/bin/sh
# List the sessions of a person, end the oldest one, then sign the person out
# everywhere, with curl.
#
#   sh accounts/sessions/http/sessions.sh
#
# The script needs curl and jq.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# One call to the Admin API: a method, a path, and the answer on standard output.
admin() {
  curl --silent --show-error --fail-with-body --request "$1" "$API$2" \
    --header "X-API-Key: $LUMOAUTH_API_KEY"
}

# 1. The active sessions of the person, the newest first.
show() {
  admin GET "/admin/users/$USER_ID/sessions" |
    jq -r '"sessions: \(.data | length)", (.data[] | "  \(.id)  \(.createdAt)  \(.ipAddress)")'
}
show

# 2. End one session: here the oldest one. The person is signed out in that
#    browser. The tokens of the applications stay valid.
SESSION_ID=$(admin GET "/admin/users/$USER_ID/sessions" | jq -r '.data[-1].id // empty')
if [ -n "$SESSION_ID" ]; then
  admin DELETE "/admin/sessions/$SESSION_ID" > /dev/null
  echo "ended session $SESSION_ID"
  show
fi

# 3. Sign the person out everywhere. This ends every session, and it also
#    revokes the access tokens and the refresh tokens of the person.
admin POST "/admin/users/$USER_ID/sessions/revoke" > /dev/null
echo "signed out everywhere"
show
