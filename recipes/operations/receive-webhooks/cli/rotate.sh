#!/bin/sh
# Give a webhook a new signing secret.
#
#   WEBHOOK_ID=42 sh operations/receive-webhooks/cli/rotate.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI has its own names for the three values of the recipes.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

SECRET_FILE="${SECRET_FILE:-$HOME/lumoauth-webhook.json}"

# The answer holds the new secret, and LumoAuth shows it once. For 24 hours
# each delivery also carries a signature that was made with the old secret,
# so a receiver that still holds the old secret loses no event.
(umask 077 && lumo webhooks update "$WEBHOOK_ID" --rotate-secret -o json > "$SECRET_FILE")
echo "rotated: webhook $(jq -r '.data.id' "$SECRET_FILE")"
echo "signing secret: saved in $SECRET_FILE"
