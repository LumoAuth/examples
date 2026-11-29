#!/bin/sh
# Create a short-lived sandbox organization, verify it, seed a test user and
# application, and tear it down automatically on exit.
#
# Usage:
#   sh starters/sandbox/sandbox.sh [sandbox-name]
#
# Needs the lumo CLI and jq. Authenticate first with `lumo login --org acme-corp`
# or export LUMO_ORG and LUMO_API_KEY (or LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY).
# Set KEEP_SANDBOX=1 to leave the sandbox running instead of stopping it on exit.
set -eu

for cmd in lumo jq; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required command: $cmd" >&2
    exit 1
  fi
done

# Accept either the CLI names (LUMO_*) or the catalog names (LUMOAUTH_*).
if [ -n "${LUMOAUTH_URL:-}" ] && [ -z "${LUMO_BASE_URL:-}" ]; then
  export LUMO_BASE_URL="$LUMOAUTH_URL"
fi
if [ -n "${LUMOAUTH_ORG_ID:-}" ] && [ -z "${LUMO_ORG:-}" ]; then
  export LUMO_ORG="$LUMOAUTH_ORG_ID"
fi
if [ -n "${LUMOAUTH_API_KEY:-}" ] && [ -z "${LUMO_API_KEY:-}" ]; then
  export LUMO_API_KEY="$LUMOAUTH_API_KEY"
fi

SANDBOX_NAME="${1:-${SANDBOX_NAME:-pr-142}}"
SANDBOX_TTL_HOURS="${SANDBOX_TTL_HOURS:-24}"
TEST_USER_EMAIL="${TEST_USER_EMAIL:-dev@northwind-labs.example}"
TEST_APP_NAME="${TEST_APP_NAME:-Northwind Preview App}"
TEST_REDIRECT_URI="${TEST_REDIRECT_URI:-http://localhost:3000/auth/callback}"
KEEP_SANDBOX="${KEEP_SANDBOX:-0}"

SANDBOX_SLUG=""
cleanup() {
  rc=$?
  if [ -n "$SANDBOX_SLUG" ]; then
    slug="$SANDBOX_SLUG"
    SANDBOX_SLUG=""
    if [ "$KEEP_SANDBOX" = "1" ]; then
      echo "Keeping sandbox $slug. Tear it down with:"
      echo "  lumo dev stop $slug"
    else
      echo "Stopping sandbox $slug..."
      if ! lumo dev stop "$slug"; then
        echo "Failed to stop sandbox $slug." >&2
        [ "$rc" -ne 0 ] || rc=1
      fi
    fi
  fi
  trap - EXIT
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# 1. Start the sandbox. `lumo dev start` saves the sandbox API key under a
#    profile named after the slug so `--org "$SANDBOX_SLUG"` uses it.
#    Do not print START_JSON: it contains the one-time sandbox API key.
echo "Starting sandbox '$SANDBOX_NAME' (TTL: ${SANDBOX_TTL_HOURS}h)..."
START_JSON=$(lumo dev start --name "$SANDBOX_NAME" --ttl-hours "$SANDBOX_TTL_HOURS" -o json)
SANDBOX_SLUG=$(printf '%s\n' "$START_JSON" | jq -r '.data.slug // empty')
EXPIRES_AT=$(printf '%s\n' "$START_JSON" | jq -r '.data.expires_at // empty')
if [ -z "$SANDBOX_SLUG" ]; then
  echo "Could not read data.slug from lumo dev start output." >&2
  exit 1
fi
echo "Sandbox started: $SANDBOX_SLUG (expires at $EXPIRES_AT)"

# 2. Confirm that the sandbox appears in `lumo dev list`.
LIST_JSON=$(lumo dev list -o json)
FOUND_SLUG=$(printf '%s\n' "$LIST_JSON" | jq -r --arg slug "$SANDBOX_SLUG" '.data[] | select(.slug == $slug) | .slug')
if [ "$FOUND_SLUG" != "$SANDBOX_SLUG" ]; then
  echo "Sandbox $SANDBOX_SLUG did not appear in lumo dev list." >&2
  exit 1
fi
echo "Verified $SANDBOX_SLUG in lumo dev list."

# 3. Inspect the built-in Starter App client that every sandbox includes.
STARTER_JSON=$(lumo --org "$SANDBOX_SLUG" apps list -o json)
STARTER_CLIENT_ID=$(printf '%s\n' "$STARTER_JSON" | jq -r '.data[] | select(.name == "Starter App") | .clientId // empty')
if [ -n "$STARTER_CLIENT_ID" ]; then
  echo "Built-in Starter App client ID: $STARTER_CLIENT_ID"
fi

# 4. Create a test user in the sandbox.
USER_JSON=$(lumo --org "$SANDBOX_SLUG" users create \
  --email "$TEST_USER_EMAIL" \
  --name "Northwind Test User" \
  --verified \
  -o json)
USER_ID=$(printf '%s\n' "$USER_JSON" | jq -r '.data.id // empty')
echo "Created test user: $TEST_USER_EMAIL (id: $USER_ID)"

# 5. Create a test OAuth application in the sandbox. Keep its client secret
#    out of logs and print only the client ID.
APP_JSON=$(lumo --org "$SANDBOX_SLUG" apps create \
  --name "$TEST_APP_NAME" \
  --redirect-uris "$TEST_REDIRECT_URI" \
  -o json)
APP_CLIENT_ID=$(printf '%s\n' "$APP_JSON" | jq -r '.data.clientId // empty')
echo "Created test application: $TEST_APP_NAME (clientId: $APP_CLIENT_ID)"

# 6. Verify both resources exist in the sandbox before teardown runs on EXIT.
USERS_JSON=$(lumo --org "$SANDBOX_SLUG" users list -o json)
APPS_JSON=$(lumo --org "$SANDBOX_SLUG" apps list -o json)
USER_COUNT=$(printf '%s\n' "$USERS_JSON" | jq '.data | length')
APP_COUNT=$(printf '%s\n' "$APPS_JSON" | jq '.data | length')
echo "Sandbox ready: $USER_COUNT user(s), $APP_COUNT application(s)."
