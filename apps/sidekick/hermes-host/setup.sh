#!/usr/bin/env bash
# Enroll the Hermes container as a LumoAuth personal agent using device-style
# code enrollment. Unlike OpenClaw, tool-call receipts and token usage reporting
# are opt-in in lumoauth-hermes, so we pass --receipts and --report-usage.
set -euo pipefail

LUMOAUTH_URL="${LUMOAUTH_URL:-https://app.lumoauth.dev}"
LUMOAUTH_ORG_ID="${LUMOAUTH_ORG_ID:-}"
PRESET="${SIDEKICK_PRESET:-assistant}"
APPROVALS="${SIDEKICK_APPROVALS:-auto}"
AGENT_NAME="${SIDEKICK_AGENT_NAME_HERMES:-Sidekick Hermes}"
GUARD_HOME="${LUMOAUTH_GUARD_HOME:-$HOME/.lumoauth/guard/hermes}"

if [ -z "$LUMOAUTH_ORG_ID" ]; then
  echo "ERROR: LUMOAUTH_ORG_ID is not set." >&2
  echo "Set LUMOAUTH_ORG_ID in .env (for example northwind-labs) and try again." >&2
  echo "Portal: ${LUMOAUTH_URL}/orgs/<org>/portal" >&2
  exit 1
fi

DASHBOARD_URL="${LUMOAUTH_URL%/}/orgs/${LUMOAUTH_ORG_ID}/portal"

if command -v hermes >/dev/null 2>&1; then
  GUARD_CMD=(hermes lumoauth)
else
  GUARD_CMD=(lumoauth-hermes)
fi

echo "Sidekick Hermes Guard setup (${GUARD_CMD[*]})"
echo "  Dashboard: ${DASHBOARD_URL}"
echo "  Preset:    ${PRESET} (Personal assistant)"
echo "  Approvals: ${APPROVALS}"
echo "  Receipts:  enabled (--receipts --report-usage)"
echo "  Agent:     ${AGENT_NAME}"
echo
echo "Setup creates an EC P-256 private key inside ${GUARD_HOME}/agent-key.pem"
echo "and prints a code + key fingerprint to approve in the LumoAuth portal."
echo

"${GUARD_CMD[@]}" setup \
  --url "$DASHBOARD_URL" \
  --preset "$PRESET" \
  --approvals "$APPROVALS" \
  --receipts \
  --report-usage \
  --name "$AGENT_NAME" \
  --yes

echo
echo "=== ${GUARD_CMD[*]} status ==="
"${GUARD_CMD[@]}" status || true

echo
echo "=== ${GUARD_CMD[*]} doctor ==="
"${GUARD_CMD[@]}" doctor || true
