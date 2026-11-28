#!/bin/sh
# Create the webhook for a deployed receiver, and send it a test event.
#
#   sh operations/receive-webhooks/cli/webhook.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI has its own names for the three values of the recipes.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# The public HTTPS address of your receiver.
: "${WEBHOOK_URL:?Set WEBHOOK_URL, for example https://api.example.com/webhooks}"
EVENTS="${WEBHOOK_EVENTS:-user.created,user.login}"
# The answer of the creation holds the signing secret, and LumoAuth shows it
# once. Keep the file outside the repository.
SECRET_FILE="${SECRET_FILE:-$HOME/lumoauth-webhook.json}"

# 1. Look for a webhook with this address first: a second creation would make
#    a second webhook, and your receiver would get every event twice.
WEBHOOK_ID=$(lumo webhooks list -o json |
  jq -r --arg url "$WEBHOOK_URL" '[.data[] | select(.url == $url) | .id][0] // empty')

if [ -z "$WEBHOOK_ID" ]; then
  (umask 077 && lumo webhooks create -o json --url "$WEBHOOK_URL" --events "$EVENTS" > "$SECRET_FILE")
  WEBHOOK_ID=$(jq -r '.data.id' "$SECRET_FILE")
  echo "created: webhook $WEBHOOK_ID"
  echo "signing secret: saved in $SECRET_FILE"
else
  echo "already there: webhook $WEBHOOK_ID"
fi

# 2. Read the webhook back.
lumo webhooks get "$WEBHOOK_ID" -o json | jq -r '.data | "events: \(.events | join(" "))", "active: \(.isActive)"'

# 3. Send one webhook.test event now. It has the same headers and the same
#    signature as any other event. Set SEND_TEST=0 to leave this step out.
if [ "${SEND_TEST:-1}" = "1" ]; then
  lumo api POST "/admin/webhooks/$WEBHOOK_ID/test" | jq -r '"test: \(.message // .error)"'
fi
