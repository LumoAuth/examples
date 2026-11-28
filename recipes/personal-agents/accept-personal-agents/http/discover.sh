#!/bin/sh
# Discovers a Company as a personal agent does: from its domain alone, to
# the address where the agent signs its user in.
#
#   sh personal-agents/accept-personal-agents/http/discover.sh
#
# The script needs curl and jq. COMPANY_URL is the address of your website,
# for example https://shop.example.com.
set -eu

COMPANY="${COMPANY_URL:-https://shop.example.com}"

# 1. The Company document names the company, its issuer and its scopes.
POPPY=$(curl -sSf "$COMPANY/.well-known/poppy.json")
ISSUER=$(printf '%s\n' "$POPPY" | jq -r .auth.issuer)
DOMAIN=$(printf '%s\n' "$POPPY" | jq -r .organization.domain)
printf '%s\n' "$POPPY" | jq -r '"company: \(.organization.name) (\(.organization.domain))", "issuer: \(.auth.issuer)", "scopes: \(.auth.scopes | keys | join(", "))"'

# 2. The protected resource metadata of the domain names the same issuer.
curl -sSf "$COMPANY/.well-known/oauth-protected-resource" |
  jq -r --arg issuer "$ISSUER" '"resource metadata names the issuer: \(.authorization_servers | index($issuer) != null)"'

# 3. The issuer's own metadata lists the domain: the link holds from both
#    sides, so another site cannot claim this issuer.
ORIGIN=$(printf '%s\n' "$ISSUER" | sed -E 's#^(https?://[^/]+).*#\1#')
ISSUER_PATH=${ISSUER#"$ORIGIN"}
curl -sSf "$ORIGIN/.well-known/oauth-authorization-server$ISSUER_PATH" |
  jq -r --arg resource "https://$DOMAIN" '"issuer lists the domain: \((.protected_resources // []) | index($resource) != null)", "sign-in starts at: \(.authorization_endpoint)"'

# 4. The tasks endpoint says which tasks the company does not offer. It
#    answers only a request with a Poppy-Session header.
printf '%s\n' "$POPPY" | jq -r '"tasks: \(.tasks.endpoint // "none")"'
