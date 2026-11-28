#!/bin/sh
# Link an account that has a password to its entry in the directory, with the
# lumo CLI. After the link, the person signs in with the directory password.
#
#   sh b2b/ldap/cli/link.sh
set -eu

USER_EMAIL="${USER_EMAIL:-sam.rivera@northwind.example.com}"
USER_DN="${USER_DN:-uid=sam,ou=people,dc=northwind,dc=example,dc=com}"

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

echo "before:"
lumo users identities list "$USER_EMAIL" --output table

# Without --dn, LumoAuth searches the directory for the email address, then
# for the username. Add --ldap-only to turn off the password of the account,
# so that only the directory password signs the person in. The link signs the
# person out everywhere and sends them an email.
lumo users identities link "$USER_EMAIL" --ldap-config "$LDAP_CONFIG_ID" --dn "$USER_DN" > /dev/null

echo "after:"
lumo users identities list "$USER_EMAIL" --output table
