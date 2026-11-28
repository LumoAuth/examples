#!/bin/sh
# Link an account to an OpenID Connect connection, with the lumo CLI. Only a
# linked account can sign in through the connection.
#
#   sh b2b/oidc-sso/cli/link.sh
set -eu

USER_EMAIL="${USER_EMAIL:-sam.rivera@northwind.example.com}"

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

USER_ID=$(lumo users get "$USER_EMAIL" --output json | jq -r .data.id)

# Prints one line for each link of the account.
links() {
  lumo users identities list "$USER_EMAIL" --output json \
    | jq -r --arg when "$1" '.data.bindings | if length == 0 then "\($when): no link" else .[] | "\($when): \(.type), \(.idp_name), subject \(.subject)" end'
}

links "before"

# The subject is the value that the identity provider sends for this person in
# the claim `sub`. `lumo users identities link` has no flag for OpenID Connect,
# so `lumo api` calls the endpoint. The link signs the person out everywhere
# and sends them an email.
lumo api POST "/users/$USER_ID/identities" \
  --data "{\"type\": \"oidc\", \"idp_id\": $OIDC_IDP_ID, \"subject\": \"$OIDC_SUBJECT\"}" > /dev/null

links "after"
