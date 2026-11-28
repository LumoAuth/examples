#!/bin/sh
# Cross App Access between two organizations. The assistant gets an identity
# assertion (ID-JAG) at the identity provider, and redeems it at the
# authorization server of the wiki for an access token. Needs curl and jq.
#
#   sh delegation/cross-app-access/http/xaa.sh
set -eu

IDP="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"   # the organization where the person signs in
WIKI="$WIKI_ISSUER"                                # the issuer of the wiki, as its discovery document shows it

# 1. At the identity provider: the assistant exchanges the ID token of the
#    person for an assertion that names the wiki as audience.
answer=$(curl --silent --show-error "$IDP/oauth/token" \
  --user "$ASSISTANT_CLIENT_ID:$ASSISTANT_CLIENT_SECRET" \
  --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:token-exchange" \
  --data-urlencode "requested_token_type=urn:ietf:params:oauth:token-type:id-jag" \
  --data-urlencode "subject_token=$USER_ID_TOKEN" \
  --data-urlencode "subject_token_type=urn:ietf:params:oauth:token-type:id_token" \
  --data-urlencode "audience=$WIKI" \
  --data-urlencode "scope=wiki:read")
assertion=$(printf '%s' "$answer" | jq -r '.access_token // empty')
if [ -z "$assertion" ]; then
  echo "identity provider: $(printf '%s' "$answer" | jq -r '"\(.error): \(.error_description)"')"
  exit 1
fi

# The assertion is a JWT. Show the claims that the wiki uses.
payload=$(printf '%s' "$assertion" | cut -d. -f2 | tr '_-' '/+')
while [ $((${#payload} % 4)) -ne 0 ]; do payload="$payload="; done
printf '%s' "$payload" | base64 -d |
  jq -r '"assertion: for \(.aud), as client \(.client_id), scope \(.scope), email \(.email) (verified: \(.email_verified))"'

# 2. At the wiki: the wiki application, whose client ID the assertion names,
#    redeems it with its own credentials. No screen is shown to the person.
curl --silent --show-error "$WIKI/oauth/token" \
  --user "$WIKI_CLIENT_ID:$WIKI_CLIENT_SECRET" \
  --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer" \
  --data-urlencode "assertion=$assertion" |
  jq -r 'if .access_token then "wiki: access token, scope \(.scope), expires in \(.expires_in) seconds" else "wiki: \(.error): \(.error_description)" end'
