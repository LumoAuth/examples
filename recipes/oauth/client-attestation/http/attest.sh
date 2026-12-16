#!/bin/sh
# One installed copy of the Acme Field app gets an attestation from your
# attester, and authenticates with it at the token endpoint, with curl.
#
#   sh oauth/client-attestation/http/attest.sh
#
# The script needs curl and openssl.
set -eu

ISSUER="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
printf '%s\n' "$ATTESTER_PRIVATE_KEY" > "$WORK/attester.pem"

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# A JWT signed with RS256: header, claims, key file.
sign() {
  HEADER=$(printf '%s' "$1" | b64url)
  CLAIMS=$(printf '%s' "$2" | b64url)
  SIGNATURE=$(printf '%s.%s' "$HEADER" "$CLAIMS" | openssl dgst -sha256 -sign "$3" | b64url)
  printf '%s.%s.%s' "$HEADER" "$CLAIMS" "$SIGNATURE"
}

# 1. The app instance makes its own key pair. The private key stays in the
#    instance; the attester sees only the public key.
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$WORK/instance.pem" 2>/dev/null
#    In the DER form of a 2048-bit RSA public key, the modulus is the 256
#    bytes from byte 34 on.
openssl pkey -in "$WORK/instance.pem" -pubout -outform DER -out "$WORK/instance.der"
MODULUS=$(tail -c +34 "$WORK/instance.der" | head -c 256 | b64url)
INSTANCE_JWK=$(printf '{"kty":"RSA","e":"AQAB","n":"%s"}' "$MODULUS")

# 2. The attester checks the instance (on a phone: with the attestation of
#    the platform) and vouches for it and its key for one hour.
NOW=$(date +%s)
ATTESTATION=$(sign \
  "$(printf '{"alg":"RS256","kid":"%s","typ":"oauth-client-attestation+jwt"}' "$ATTESTER_KEY_ID")" \
  "$(printf '{"iss":"%s","sub":"%s","iat":%s,"exp":%s,"cnf":{"jwk":%s}}' "$ATTESTER_ISSUER" "$CLIENT_ID" "$NOW" "$((NOW + 3600))" "$INSTANCE_JWK")" \
  "$WORK/attester.pem")

# 3. For each request, the instance signs a proof with its own key. The
#    audience is the issuer of the organization, and the proof works once.
proof() {
  NOW=$(date +%s)
  sign '{"alg":"RS256","typ":"oauth-client-attestation-pop+jwt"}' \
    "$(printf '{"iss":"%s","aud":"%s","iat":%s,"exp":%s,"jti":"%s"}' "$CLIENT_ID" "$ISSUER" "$NOW" "$((NOW + 60))" "$(openssl rand -hex 16)")" \
    "$WORK/instance.pem"
}

token_request() {
  curl --silent --show-error "$ISSUER/oauth/token" \
    --header "OAuth-Client-Attestation: $ATTESTATION" \
    --header "OAuth-Client-Attestation-PoP: $1" \
    --data "grant_type=client_credentials" \
    --data "client_id=$CLIENT_ID" \
    --data "scope=reports:send" \
    --write-out ' HTTP %{http_code}\n' | sed 's/"access_token":"[^"]*"/"access_token":"…"/'
}

# 4. The two headers take the place of a client secret.
PROOF=$(proof)
token_request "$PROOF"

# 5. The same proof again: refused, because each proof works once.
token_request "$PROOF"
