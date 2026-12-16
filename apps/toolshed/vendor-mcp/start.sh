#!/usr/bin/env sh
# Puts `lumoauth secure` in front of the unchanged legacy vendor MCP server.
#
# server.mjs contains no OAuth code. The proxy checks the token, filters the
# tool list, and sends the verified caller in X-LumoAuth-* headers.
#
# With VENDOR_UPSTREAM_URL the proxy forwards to a server that runs elsewhere.
# Without it, the proxy starts server.mjs on 127.0.0.1 and stops with it.

set -eu

LUMOAUTH_URL="${LUMOAUTH_URL:-https://app.lumoauth.dev}"
UPSTREAM_PORT="${VENDOR_UPSTREAM_PORT:-3013}"

if [ -z "${LUMOAUTH_ORG_ID:-}" ] || [ -z "${VENDOR_MCP_SERVER_ID:-}" ]; then
  echo "The vendor proxy needs LUMOAUTH_ORG_ID and VENDOR_MCP_SERVER_ID." >&2
  echo "Run \`npm run seed\`, or find the server in the portal:" >&2
  echo "  ${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID:-<org>}/portal/mcp-servers" >&2
  exit 1
fi
export LUMOAUTH_URL LUMOAUTH_MCP_SERVER_ID="$VENDOR_MCP_SERVER_ID"

# --public-url names the address of this proxy, which DPoP proofs are checked against.
set -- --port "${PORT:-3003}" --path /vendor/mcp --public-url "${VENDOR_PROXY_PUBLIC_URL:-http://localhost:3003}" \
  --tool-policy --scope vendor:read --public /healthz

if [ -n "${VENDOR_UPSTREAM_URL:-}" ]; then
  exec npx --no-install lumoauth secure --upstream "$VENDOR_UPSTREAM_URL" "$@"
fi
exec npx --no-install lumoauth secure --upstream "http://127.0.0.1:${UPSTREAM_PORT}/mcp" "$@" -- node server.mjs
