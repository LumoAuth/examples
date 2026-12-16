#!/usr/bin/env bash
# Registers this OpenClaw as an agent in LumoAuth. A person approves the printed code.
# Restart the host afterwards: docker compose restart openclaw
set -euo pipefail

: "${LUMOAUTH_URL:?Set LUMOAUTH_URL in .env}"
: "${LUMOAUTH_ORG_ID:?Set LUMOAUTH_ORG_ID in .env}"

exec openclaw lumoauth setup \
  --url "${LUMOAUTH_URL%/}/orgs/${LUMOAUTH_ORG_ID}/portal" \
  --preset assistant \
  --approvals "${SIDEKICK_APPROVALS:-auto}" \
  --name "Sidekick OpenClaw" \
  --yes
