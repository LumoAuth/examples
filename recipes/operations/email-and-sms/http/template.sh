#!/bin/sh
# Replace the text of the sign-in link email (magic link) with your own,
# preview it, and ask for a sign-in link to see the real message.
#
#   sh operations/email-and-sms/http/template.sh
#
# The script needs curl and jq.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1"
BODY_FILE="$(dirname "$0")/magic-link.html"

admin() { # <method> <path> [json body]
  curl --silent --show-error --fail-with-body --request "$1" "$API/admin$2" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    ${3:+--data "$3"}
}

TEMPLATE=$(jq -n --rawfile body "$BODY_FILE" \
  '{subject: "Your sign-in link for {{tenant_name}}", body_html: $body}')

# 1. The placeholders that this email offers.
echo "placeholders: $(admin GET /email-templates/magic_link/variables | jq -r '.variables | keys | join(" ")')"

# 2. Render the new text before you save it. The preview fills in the name
#    of the organization.
PREVIEW=$(admin POST /email-templates/magic_link/preview "$TEMPLATE")
echo "preview subject: $(printf '%s\n' "$PREVIEW" | jq -r .subject)"

# 3. Save it. It replaces the default text in every language and for every
#    application.
admin PUT /email-templates/magic_link "$TEMPLATE" > /dev/null
echo "saved: magic_link"

# 4. Ask for a real sign-in link. This endpoint takes no API key: it is the
#    one that the sign-in form of your application calls. The answer is the
#    same whether or not the address has an account.
if [ -n "${TEST_EMAIL:-}" ]; then
  ANSWER=$(curl --silent --show-error --fail-with-body "$API/oauth/magic-link" \
    --header "Content-Type: application/json" \
    --data "$(jq -n --arg email "$TEST_EMAIL" --arg client "$CLIENT_ID" '{email: $email, client_id: $client}')")
  echo "sign-in link for $TEST_EMAIL: $(printf '%s\n' "$ANSWER" | jq -r .status)"
fi
