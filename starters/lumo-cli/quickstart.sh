#!/bin/sh
# Interactive quick start for the lumo CLI:
# sign in with the OAuth 2.0 device flow, inspect the session, run lumo doctor,
# list apps, users, and agents, and scaffold a Next.js project.
#
# Usage:
#   LUMO_ORG=acme-corp sh quickstart.sh
#   LUMO_ORG=acme-corp LUMO_BASE_URL=https://eu.app.lumoauth.dev sh quickstart.sh
set -eu

if ! command -v lumo >/dev/null 2>&1; then
  echo "lumo is not installed. Install it first:" >&2
  echo "  brew install lumoauth/tap/lumo" >&2
  echo "  # or: curl -fsSL https://raw.githubusercontent.com/LumoAuth/cli/main/install.sh | sh" >&2
  exit 1
fi

APP_DIR="${APP_DIR:-./my-next-app}"

echo "==> CLI version"
lumo --version

echo ""
echo "==> Sign in with the OAuth 2.0 device flow"
if [ -n "${LUMO_ORG:-}" ] && [ -n "${LUMO_BASE_URL:-}" ]; then
  lumo login --org "$LUMO_ORG" --base-url "$LUMO_BASE_URL"
elif [ -n "${LUMO_ORG:-}" ]; then
  lumo login --org "$LUMO_ORG"
elif [ -n "${LUMO_BASE_URL:-}" ]; then
  lumo login --base-url "$LUMO_BASE_URL"
else
  lumo login
fi

echo ""
echo "==> Show active credential and scopes"
lumo whoami

echo ""
echo "==> Check credentials, scopes, and server connectivity"
lumo doctor

echo ""
echo "==> List OAuth applications"
lumo apps list

echo ""
echo "==> List users"
lumo users list

echo ""
echo "==> List AI agents"
lumo agents list

echo ""
echo "==> Scaffold a Next.js starter project in $APP_DIR"
lumo init --framework next --dir "$APP_DIR"

echo ""
echo "Done. Set the OAuth client ID in $APP_DIR/.env.local (for example, the Starter App"
echo "from 'lumo apps list' above), then run:"
printf '  cd "%s" && npm install && npm run dev\n' "$APP_DIR"
