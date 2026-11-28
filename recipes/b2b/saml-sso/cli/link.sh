#!/bin/sh
# Link an account that has a password to a SAML connection, with the lumo CLI.
# After the link, the person signs in through the identity provider.
#
#   sh b2b/saml-sso/cli/link.sh
set -eu

USER_EMAIL="${USER_EMAIL:-sam.rivera@northwind.example.com}"

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# Prints one line for each link of the account.
links() {
  lumo users identities list "$USER_EMAIL" --output json \
    | jq -r --arg when "$1" '.data.bindings | if length == 0 then "\($when): no link" else .[] | "\($when): \(.type), \(.idp_name), NameID \(.name_id)" end'
}

links "before"

# The NameID is the value that the identity provider sends for this person.
# The sample identity provider sends the email address. The link signs the
# person out everywhere and sends them an email.
lumo users identities link "$USER_EMAIL" --saml-idp "$SAML_IDP_ID" --name-id "$USER_EMAIL" > /dev/null

links "after"
