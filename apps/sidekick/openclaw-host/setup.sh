#!/usr/bin/env bash
# Enroll the OpenClaw container as a LumoAuth personal agent using device-style
# code enrollment. No API key or admin token is passed to the agent host.
set -euo pipefail

LUMOAUTH_URL="${LUMOAUTH_URL:-https://app.lumoauth.dev}"
LUMOAUTH_ORG_ID="${LUMOAUTH_ORG_ID:-}"
PRESET="${SIDEKICK_PRESET:-assistant}"
APPROVALS="${SIDEKICK_APPROVALS:-auto}"
AGENT_NAME="${SIDEKICK_AGENT_NAME_OPENCLAW:-Sidekick OpenClaw}"
GUARD_HOME="${LUMOAUTH_GUARD_HOME:-$HOME/.lumoauth/guard/openclaw}"

if [ -z "$LUMOAUTH_ORG_ID" ]; then
  echo "ERROR: LUMOAUTH_ORG_ID is not set." >&2
  echo "Set LUMOAUTH_ORG_ID in .env (for example northwind-labs) and try again." >&2
  echo "Portal: ${LUMOAUTH_URL}/orgs/<org>/portal" >&2
  exit 1
fi

DASHBOARD_URL="${LUMOAUTH_URL%/}/orgs/${LUMOAUTH_ORG_ID}/portal"

echo "Sidekick OpenClaw Guard setup"
echo "  Dashboard: ${DASHBOARD_URL}"
echo "  Preset:    ${PRESET} (Personal assistant)"
echo "  Approvals: ${APPROVALS}"
echo "  Agent:     ${AGENT_NAME}"
echo
echo "Setup creates an EC P-256 private key inside ${GUARD_HOME}/agent-key.pem"
echo "and prints a code + key fingerprint to approve in the LumoAuth portal."
echo

openclaw lumoauth setup \
  --url "$DASHBOARD_URL" \
  --preset "$PRESET" \
  --approvals "$APPROVALS" \
  --name "$AGENT_NAME" \
  --yes

# Ensure tool-call receipts are enabled in Guard config (default true in @lumoauth/openclaw).
if [ -f "${GUARD_HOME}/config.json" ]; then
  node -e '
    const fs = require("node:fs");
    const p = process.argv[1];
    const cfg = JSON.parse(fs.readFileSync(p, "utf8"));
    cfg.receipts = true;
    fs.writeFileSync(p + ".tmp", JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(p + ".tmp", p);
  ' "${GUARD_HOME}/config.json"
fi

echo
echo "=== openclaw lumoauth status ==="
openclaw lumoauth status || true

echo
echo "=== openclaw lumoauth doctor ==="
openclaw lumoauth doctor || true
