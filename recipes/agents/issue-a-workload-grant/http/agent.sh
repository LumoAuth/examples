#!/bin/sh
# Your agent gets a token for the API of a partner, with curl. LumoAuth signs
# a grant for the agent, and the authorization server of the partner exchanges
# it. The agent holds no secret from the partner.
#
#   sh agents/issue-a-workload-grant/http/agent.sh
#
# The script needs curl and jq.
set -eu

TOKEN_ENDPOINT="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth/token"
TICKETS="https://tickets.example.com/mcp"

# 1. The agent signs in to its own organization. It asks for no scope: a token
#    with fewer scopes cannot request a grant.
OWN_TOKEN=$(curl --silent --show-error "$TOKEN_ENDPOINT" \
  --user "$AGENT_CLIENT_ID:$AGENT_CLIENT_SECRET" \
  --data "grant_type=client_credentials" | jq -r .access_token)

# 2. It asks LumoAuth for a grant for the authorization server of the partner.
#    The own token of the agent is the credential.
request_grant() {
  curl --silent --show-error "$TOKEN_ENDPOINT" \
    --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:token-exchange" \
    --data-urlencode "requested_token_type=urn:ietf:params:oauth:token-type:wag" \
    --data-urlencode "audience=$PARTNER_ISSUER" \
    --data-urlencode "subject_token=$OWN_TOKEN" \
    --data-urlencode "subject_token_type=urn:ietf:params:oauth:token-type:access_token" \
    --data-urlencode "scope=$1"
}
ISSUED=$(request_grant tickets:read)
printf '%s' "$ISSUED" | jq -r '"grant: valid for \(.expires_in) s, scope \(.scope)"'
GRANT=$(printf '%s' "$ISSUED" | jq -r .access_token) # a grant, not an access token

# 3. The metadata of the partner names its token endpoint (RFC 8414). The
#    path of the issuer identifier goes behind the well-known path.
METADATA=$(curl --silent --show-error \
  "$(printf '%s' "${PARTNER_ISSUER%/}" | sed 's#^\(https://[^/]*\)#\1/.well-known/oauth-authorization-server#')")
[ "$(printf '%s' "$METADATA" | jq -r .issuer)" = "$PARTNER_ISSUER" ] || { echo "The metadata belongs to another issuer."; exit 1; }

# 4. The agent sends the grant there, with the one API that it will call.
redeem() {
  curl --silent --show-error "$(printf '%s' "$METADATA" | jq -r .token_endpoint)" \
    --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer" \
    --data-urlencode "assertion=$GRANT" \
    --data-urlencode "resource=$TICKETS"
}
TOKEN=$(redeem)
printf '%s' "$TOKEN" | jq -r '"token of the partner: \(.token_type), \(.expires_in) s, scope \(.scope)"'

# 5. The API of the partner would verify the token with an SDK. Here the
#    script only reads who issued it, and for which API.
printf '%s' "$TOKEN" | jq -r '.access_token | split(".")[1] | gsub("-"; "+") | gsub("_"; "/")
  | . + ("===="[:(4 - length % 4) % 4]) | @base64d | fromjson | "in the token: issuer \(.iss), audience \([.aud] | flatten | join(" "))"'

# 6. A grant works once, and it never holds a scope that you did not list.
echo "the same grant again: $(redeem | jq -r .error)"
echo "a scope that is not listed: $(request_grant tickets:delete | jq -r .error)"
