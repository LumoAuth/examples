#!/usr/bin/env sh
# Wraps the unchanged legacy vendor MCP server with `npx lumoauth secure`.
#
# No line of server.mjs is edited to support OAuth, RFC 9728 discovery, or
# per-tool Zanzibar policies: lumoauth secure handles all of it at the proxy.
#
# Usage:
#   sh ./start.sh                                     # supervises local server.mjs on 127.0.0.1:3013
#   VENDOR_UPSTREAM_URL=http://vendor-upstream:3013/mcp sh ./start.sh  # proxies to an existing container

set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
ROOT_ENV="${SCRIPT_DIR}/../.env"

# Load root .env if present without overriding already-set variables.
if [ -f "$ROOT_ENV" ]; then
  while IFS= read -r raw_line || [ -n "$raw_line" ]; do
    line="${raw_line%$(printf '\r')}"
    case "$line" in
      ''|'#'*) continue ;;
    esac
    key="${line%%=*}"
    case "$key" in
      ''|*[!A-Za-z0-9_]*|[0-9]*) continue ;;
    esac
    val="${line#*=}"
    val="${val#\"}"
    val="${val%\"}"
    eval "current=\${${key}:-}"
    if [ -z "$current" ]; then
      export "${key}=${val}"
    fi
  done < "$ROOT_ENV"
fi

LUMOAUTH_URL="${LUMOAUTH_URL:-https://app.lumoauth.dev}"
SERVER_ID="${VENDOR_MCP_SERVER_ID:-${LUMOAUTH_MCP_SERVER_ID:-}}"
PORT="${PORT:-3003}"
MCP_PATH="${MCP_PATH:-/vendor/mcp}"
UPSTREAM_PORT="${VENDOR_UPSTREAM_PORT:-3013}"

if [ -z "${LUMOAUTH_ORG_ID:-}" ] || [ -z "$SERVER_ID" ]; then
  ORG_SLUG="${LUMOAUTH_ORG_ID:-<org>}"
  echo "Vendor MCP proxy is missing required settings: LUMOAUTH_ORG_ID and VENDOR_MCP_SERVER_ID." >&2
  echo "Run \`npm run seed\` from the Toolshed root directory, or create them in the portal:" >&2
  echo "  ${LUMOAUTH_URL}/orgs/${ORG_SLUG}/portal/mcp" >&2
  exit 1
fi

export LUMOAUTH_MCP_SERVER_ID="$SERVER_ID"

if [ -n "${VENDOR_UPSTREAM_URL:-}" ]; then
  exec npx --no-install lumoauth secure \
    --upstream "$VENDOR_UPSTREAM_URL" \
    --port "$PORT" \
    --path "$MCP_PATH" \
    --scope vendor:read \
    --public /healthz
else
  exec npx --yes lumoauth@1.4.0 secure \
    --upstream "http://127.0.0.1:${UPSTREAM_PORT}/mcp" \
    --port "$PORT" \
    --path "$MCP_PATH" \
    --scope vendor:read \
    --public /healthz \
    -- node "${SCRIPT_DIR}/server.mjs"
fi
