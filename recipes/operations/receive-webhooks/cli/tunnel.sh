#!/bin/sh
# Forward the events of your organization to a receiver on your laptop.
#
#   sh operations/receive-webhooks/cli/tunnel.sh
#
# Start the tunnel first and copy the signing secret that it prints into
# LUMOAUTH_WEBHOOK_SECRET before starting the receiver.
# The script needs the lumo CLI.
set -eu

# The CLI has its own names for the three values of the recipes.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# The tunnel is a temporary webhook for every event. The CLI reads its
# deliveries and posts each one to the local address. Press Ctrl+C to close
# the tunnel: LumoAuth then deletes the temporary webhook.
exec lumo tunnel --to "${RECEIVER_URL:-http://localhost:3000/webhooks}"
