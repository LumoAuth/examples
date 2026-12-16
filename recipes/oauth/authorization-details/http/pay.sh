#!/bin/sh
# Ask a person to approve one payment, not payments in general, with curl.
# The access token then carries that payment.
#
#   sh oauth/authorization-details/http/pay.sh
#
# The script needs curl, openssl and jq.
set -eu

OAUTH="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/oauth"
REDIRECT_URI="${REDIRECT_URI:-http://localhost:3000/callback}"
VERIFIER=$(openssl rand -hex 32)
CHALLENGE=$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 | tr '+/' '-_' | tr -d '=')
STATE=$(openssl rand -hex 16)

# The details are a JSON array. In an address they travel as one encoded value.
payment() { jq -cn --arg invoice "$1" '[{type: "payment_initiation", actions: $ARGS.positional, identifier: $invoice}]' --args "$2" ${3+"$3"}; }
authorize_url() {
  printf '%s' "$OAUTH/authorize?response_type=code&client_id=$CLIENT_ID&redirect_uri=$REDIRECT_URI&scope=openid&state=$STATE&code_challenge=$CHALLENGE&code_challenge_method=S256&authorization_details="
  payment "$@" | jq -rR @uri
}

# 1. The type does not list the action "refund". LumoAuth refuses the request
#    before anybody signs in, and sends the error to the redirect address.
REFUSAL=$(curl --silent --show-error --output /dev/null --write-out '%{redirect_url}' "$(authorize_url INV-2048 refund)")
echo "asking for a refund: $(printf '%s' "$REFUSAL" | sed -n 's/.*[?&]error=\([^&]*\).*/\1/p')"

# 2. The person signs in and approves this one payment. Nothing has to listen
#    at the redirect address: the address bar of the browser holds the code.
echo "Open this address in a browser, sign in and approve:"
authorize_url INV-2048 initiate status
echo "Then paste the address that the browser ends on:"
read -r CALLBACK
case "$CALLBACK" in *"state=$STATE"*) ;; *) echo "The state does not match."; exit 1 ;; esac
CODE=$(printf '%s' "$CALLBACK" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')

token() { curl --silent --show-error "$OAUTH/token" --user "$CLIENT_ID:$CLIENT_SECRET" "$@"; }
TOKENS=$(token \
  --data "grant_type=authorization_code" \
  --data "code=$CODE" \
  --data-urlencode "redirect_uri=$REDIRECT_URI" \
  --data "code_verifier=$VERIFIER")
echo "approved: $(printf '%s' "$TOKENS" | jq -c .authorization_details)"

# 3. An API without an SDK reads the details from introspection.
echo "introspection: $(curl --silent --show-error "$OAUTH/introspect" \
  --user "$CLIENT_ID:$CLIENT_SECRET" \
  --data "token=$(printf '%s' "$TOKENS" | jq -r .access_token)" | jq -c '{active, authorization_details}')"

# 4. A token request may ask for less. This token can only read the status.
NARROWED=$(token \
  --data "grant_type=refresh_token" \
  --data "refresh_token=$(printf '%s' "$TOKENS" | jq -r .refresh_token)" \
  --data-urlencode "authorization_details=$(payment INV-2048 status)")
echo "a token for less: $(printf '%s' "$NARROWED" | jq -c .authorization_details)"

# 5. It can never ask for more than the person approved.
echo "a token for another invoice: $(token \
  --data "grant_type=refresh_token" \
  --data "refresh_token=$(printf '%s' "$NARROWED" | jq -r .refresh_token)" \
  --data-urlencode "authorization_details=$(payment INV-9999 initiate)" | jq -r .error)"
