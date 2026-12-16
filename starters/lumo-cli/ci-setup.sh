#!/bin/sh
# Non-interactive CI script for the lumo CLI:
# authenticate with LUMO_API_KEY, LUMO_ORG, and LUMO_BASE_URL, check the setup
# with lumo doctor, and fetch applications, users, and agents as JSON.
#
# Required API key scopes:
#   admin:settings:read, admin:clients:read, admin:users:read, admin:agents:read
#
# The output holds the email addresses of your users. Do not run this script
# where the public can read the log.
#
# Usage:
#   LUMO_ORG=acme-corp LUMO_API_KEY=lmk_... sh ci-setup.sh
#   LUMO_ORG=acme-corp LUMO_API_KEY=lmk_... LUMO_BASE_URL=https://eu.app.lumoauth.dev sh ci-setup.sh
set -eu

if ! command -v lumo >/dev/null 2>&1; then
  echo "lumo is not installed. Install a pinned release in CI or run:" >&2
  echo "  curl -fsSL https://raw.githubusercontent.com/LumoAuth/cli/main/install.sh | sh" >&2
  exit 1
fi

if [ -z "${LUMO_API_KEY:-}" ]; then
  echo "LUMO_API_KEY is required for non-interactive CI usage." >&2
  echo "Create an organization API key in the portal under Developer tools, API keys." >&2
  exit 1
fi

if [ -z "${LUMO_ORG:-}" ]; then
  echo "LUMO_ORG is required (your organization slug, for example acme-corp)." >&2
  exit 1
fi

LUMO_BASE_URL="${LUMO_BASE_URL:-https://app.lumoauth.dev}"
export LUMO_API_KEY LUMO_ORG LUMO_BASE_URL

# Use an isolated config directory so local login tokens in ~/.lumoauth do not
# mask LUMO_API_KEY when testing this script on a developer workstation.
if [ -z "${LUMO_CONFIG_DIR:-}" ]; then
  LUMO_CONFIG_DIR=$(mktemp -d)
  export LUMO_CONFIG_DIR
  trap 'rm -rf "$LUMO_CONFIG_DIR"' EXIT
fi

echo "==> Verify credential resolution (JSON)" >&2
lumo whoami -o json

echo "==> Run lumo doctor (exits 1 if any check fails)" >&2
lumo doctor -o json

echo "==> List OAuth applications (JSON)" >&2
lumo apps list -o json

echo "==> List users (JSON)" >&2
lumo users list -o json

echo "==> List AI agents (JSON)" >&2
lumo agents list -o json
