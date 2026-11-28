#!/bin/sh
# An application asks for a token with a signed assertion in place of its
# client secret, with curl and openssl. Then it sends the assertion again.
#
#   sh oauth/private-key-jwt/http/assertion.sh
#
# The script needs curl, openssl and jq.
set -eu

ISSUER="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"

# openssl reads the key from a file. The file is removed at the end.
KEY_FILE=$(mktemp)
trap 'rm -f "$KEY_FILE"' EXIT
printf '%s\n' "$CLIENT_PRIVATE_KEY" > "$KEY_FILE"

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# A JWT signed with RS256: iss and sub are the client ID, aud is the issuer
# (or the address given), it is valid for 60 seconds, and its jti is new.
assertion() {
  NOW=$(date +%s)
  HEADER=$(printf '{"alg":"RS256","kid":"%s","typ":"client-authentication+jwt"}' "$CLIENT_KEY_ID" | b64url)
  PAYLOAD=$(printf '{"iss":"%s","sub":"%s","aud":"%s","iat":%s,"exp":%s,"jti":"%s"}' \
    "$CLIENT_ID" "$CLIENT_ID" "$1" "$NOW" "$((NOW + 60))" "$(openssl rand -hex 16)" | b64url)
  SIGNATURE=$(printf '%s.%s' "$HEADER" "$PAYLOAD" | openssl dgst -sha256 -sign "$KEY_FILE" | b64url)
  printf '%s.%s.%s' "$HEADER" "$PAYLOAD" "$SIGNATURE"
}

token_request() {
  curl --silent --show-error "$ISSUER/oauth/token" \
    --data "grant_type=client_credentials" \
    --data "client_id=$CLIENT_ID" \
    --data "client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer" \
    --data "client_assertion=$1" \
    --data "scope=payroll:read" \
    --write-out ' HTTP %{http_code}\n'
}

# 1. The assertion takes the place of the client secret.
ASSERTION=$(assertion "$ISSUER")
token_request "$ASSERTION" | sed 's/"access_token":"[^"]*"/"access_token":"…"/'

# 2. The same assertion again: refused.
token_request "$ASSERTION"

# 3. An assertion for the address of the token endpoint: refused.
token_request "$(assertion "$ISSUER/oauth/token")"
