#!/bin/sh
# As an administrator, list the access tokens of an application and revoke
# one, with the lumo CLI. The application must use opaque access tokens.
#
#   sh oauth/introspection-and-revocation/cli/tokens.sh
#
# The script needs the lumo CLI, curl and jq.
set -eu

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"
OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"

# A token to work with. The application gets one for itself.
TOKEN=$(curl --silent --show-error "$OAUTH/token" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "grant_type=client_credentials" \
  --data "scope=reports:read" | jq -r .access_token)

# The tokens of the application, the newest first.
show() {
  lumo tokens list --client "$CLIENT_ID" -o json |
    jq -r '.data[:3][] | "  \(.id)  \(.createdAt)  \(.scopes | join(" "))  \(if .revoked then "revoked" else "valid" end)"'
}
echo "tokens:"
show

# Revoke the newest one by its ID.
TOKEN_ID=$(lumo tokens list --client "$CLIENT_ID" -o json | jq -r '.data[0].id')
lumo tokens revoke "$TOKEN_ID" --quiet > /dev/null
echo "revoked token $TOKEN_ID"
show

# The application asks about its token: it is not active any more.
curl --silent --show-error "$OAUTH/introspect" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "token=$TOKEN"
echo
