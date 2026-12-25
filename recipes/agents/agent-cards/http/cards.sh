#!/bin/sh
# Read the signed A2A card of an agent, read the list of cards of the
# organization, and verify a card with the token of an agent.
#
#   sh agents/agent-cards/http/cards.sh
#
# The script needs curl and jq.
set -eu

ORG="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID"
CARD_FILE="${TMPDIR:-/tmp}/agent-card.json"

# 1. The card of one agent. The request needs no credential: a card is public.
curl --silent --show-error --fail "$ORG/api/v1/agents/$LUMOAUTH_AGENT_CLIENT_ID/agent-card" > "$CARD_FILE"
jq -r '"card: \(.name), endpoint \(.url)", "skills: \([.skills[].id] | join(" "))"' "$CARD_FILE"

# 2. The list of the cards that the organization publishes, also public.
curl --silent --show-error --fail "$ORG/.well-known/agent.json" |
  jq -r '"published cards: \([.agents[].name] | join(", "))"'

# 3. Verification needs a caller of the organization. Here the agent asks
#    with its own token.
TOKEN=$(curl --silent --show-error --fail "$ORG/api/v1/oauth/token" \
  --data grant_type=client_credentials \
  --data "client_id=$LUMOAUTH_AGENT_CLIENT_ID" \
  --data-urlencode "client_secret=$LUMOAUTH_AGENT_CLIENT_SECRET" | jq -r '.access_token')

verify() { # reads a card from standard input
  curl --silent --show-error --fail "$ORG/api/v1/agents/agent-card/verify" \
    --header "Authorization: Bearer $TOKEN" \
    --header "Content-Type: application/json" \
    --data-binary @- | jq -r 'if .valid then "valid, key \(.signer.kid)" else "not valid (\(.error))" end'
}

# LumoAuth checks the signature of the card with the keys of the organization.
echo "card as received: $(verify < "$CARD_FILE")"

# 4. Change one value of the card. The signature no longer fits.
echo "card after a change: $(jq '.url = "https://other.example.com/a2a"' "$CARD_FILE" | verify)"
