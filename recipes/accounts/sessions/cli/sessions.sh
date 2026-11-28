#!/bin/sh
# List the sessions of a person, end the oldest one, then sign the person out
# everywhere, with the lumo CLI.
#
#   sh accounts/sessions/cli/sessions.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# 1. The active sessions of the person, the newest first.
show() {
  lumo sessions list --user "$USER_ID" -o json |
    jq -r '"sessions: \(.data | length)", (.data[] | "  \(.id)  \(.createdAt)  \(.ipAddress)")'
}
show

# 2. End one session: here the oldest one. The person is signed out in that
#    browser. The tokens of the applications stay valid.
SESSION_ID=$(lumo sessions list --user "$USER_ID" -o json | jq -r '.data[-1].id // empty')
if [ -n "$SESSION_ID" ]; then
  lumo sessions revoke "$SESSION_ID" --quiet > /dev/null
  echo "ended session $SESSION_ID"
  show
fi

# 3. Sign the person out everywhere. This ends every session, and it also
#    revokes the access tokens and the refresh tokens of the person.
lumo sessions revoke-all --user "$USER_ID" --quiet > /dev/null
echo "signed out everywhere"
show
