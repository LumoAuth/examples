#!/bin/sh
# An agent of another platform gets a token for your tickets API, with curl.
# The platform signs a grant, and LumoAuth exchanges it. Nobody registered the
# agent, and the agent holds no secret from you.
#
#   sh agents/workload-authorization-grant/http/platform-agent.sh
#
# The script needs curl, openssl and jq.
set -eu

ISSUER="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
TICKETS="https://tickets.example.com/mcp"
KEY=$(mktemp)
trap 'rm -f "$KEY"' EXIT
printf '%s\n' "$PLATFORM_PRIVATE_KEY" > "$KEY"

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# The part of the platform: a short statement about one of its agents, signed
# with the key of the platform. It names your organization as the audience.
sign_grant() {
  NOW=$(date +%s)
  HEADER=$(jq -cn --arg kid "$PLATFORM_KEY_ID" '{typ: "oauth-wag+jwt", alg: "RS256", kid: $kid}' | tr -d '\n' | b64url)
  CLAIMS=$(jq -cn --arg aud "$ISSUER" --arg jti "$(openssl rand -hex 16)" --argjson now "$NOW" --argjson more "$1" \
    '{iss: "https://agents.platform.example", sub: "agent-7f3a", aud: $aud, jti: $jti, iat: $now, exp: ($now + 120), nickname: "Ticket helper"} + $more' | tr -d '\n' | b64url)
  printf '%s.%s.%s' "$HEADER" "$CLAIMS" "$(printf '%s.%s' "$HEADER" "$CLAIMS" | openssl dgst -sha256 -sign "$KEY" | b64url)"
}

# The part of the agent: it sends the grant, with the one API that it will
# call. The grant is the credential, so there is no client ID and no secret.
redeem() {
  curl --silent --show-error "$ISSUER/oauth/token" \
    --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer" \
    --data-urlencode "assertion=$1" \
    --data-urlencode "resource=$2"
}

# 1. The first grant of an agent adds the agent to your organization.
GRANT=$(sign_grant '{}')
TOKEN=$(redeem "$GRANT" "$TICKETS")
printf '%s' "$TOKEN" | jq -r '"token: \(.token_type), \(.expires_in) s, scope \(.scope)"'

# 2. An API would verify the token with an SDK. Here the script only reads it.
printf '%s' "$TOKEN" | jq -r '.access_token | split(".")[1] | gsub("-"; "+") | gsub("_"; "/")
  | . + ("===="[:(4 - length % 4) % 4]) | @base64d | fromjson | "in the token: audience \([.aud] | flatten | join(" ")), agent \(.client_id), scope \(.scope)"'

# 3. A claim of the platform gives more scopes, by the rule of your registration.
echo "with the role databases-team: $(redeem "$(sign_grant '{"roles": ["databases-team"]}')" "$TICKETS" | jq -r .scope)"

# 4. A grant works once, and only for the APIs that you listed.
echo "the same grant again: $(redeem "$GRANT" "$TICKETS" | jq -r .error)"
echo "another API: $(redeem "$(sign_grant '{}')" "https://billing.example.com" | jq -r .error)"
