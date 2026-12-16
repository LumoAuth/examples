#!/usr/bin/env bash
# Registers this Hermes as an agent in LumoAuth. A person approves the printed code.
# Restart the host afterwards: docker compose restart hermes
# Receipts and the usage report are off in Hermes unless you ask for them.
set -euo pipefail

: "${LUMOAUTH_URL:?Set LUMOAUTH_URL in .env}"
: "${LUMOAUTH_ORG_ID:?Set LUMOAUTH_ORG_ID in .env}"

exec hermes lumoauth setup \
  --url "${LUMOAUTH_URL%/}/orgs/${LUMOAUTH_ORG_ID}/portal" \
  --preset assistant \
  --approvals "${SIDEKICK_APPROVALS:-auto}" \
  --receipts \
  --report-usage \
  --name "Sidekick Hermes" \
  --yes
