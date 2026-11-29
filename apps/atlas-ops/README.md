# Atlas Ops

A flagship LumoAuth example application for **Northwind Labs**: a fleet of unattended incident-response agents that triage alerts and roll back deployments without holding any static secrets.

## Scenario

At three in the morning an alert fires because release `v2.14.3` of the checkout service causes a spike in errors. The **Atlas Triage Agent** runs in GitHub Actions, proves where it runs using its GitHub OIDC token, correlates the alert, reports model usage against its daily budget, and notifies the **Atlas Deploy Agent**. The deploy agent runs in Kubernetes with a projected service account token (or a SPIFFE JWT-SVID), rolls back `checkout-staging` autonomously with a DPoP-bound token after a Zanzibar relationship check, and asks the engineer on call to approve `checkout-prod` on their phone. When an agent misbehaves, one switch in the React Fleet Console suspends the entire fleet and delivers a signed CAEP `session-revoked` event to the Go remediation service within seconds.

## Parts

| Folder | Stack | Job |
|---|---|---|
| `seed/` | Node.js 20+ | Registers both workload agents, budgets, users, OAuth clients, SSF stream, and alert webhook. |
| `triage-agent/` | GitHub Actions, TypeScript, `@lumoauth/agent` | Exchanges the GitHub OIDC token for a DPoP-bound LumoAuth token, reports LLM budget usage, and dispatches rollbacks. |
| `deploy-agent/` | Python, Google ADK, `lumoauth`, Kubernetes | Exchanges a projected Kubernetes SA token (or SPIFFE SVID), rolls back staging autonomously, and requests phone approval for production. |
| `remediation-service/` | Go, `github.com/lumoauth/lumo-auth-go` | Verifies DPoP-bound tokens, checks Zanzibar `deployer` tuples, verifies production approval tokens, and receives CAEP `/ssf/events`. |
| `web/` | React, Vite, TypeScript, `@lumoauth/react` | Fleet Console showing agent status, daily budget meters, one-click fleet kill switch, live CAEP event log, and a `How this works` panel. |

## Quick start

1. Copy `.env.example` to `.env` and set `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY`:
   ```bash
   cp .env.example .env
   ```
   Create the API key at `https://app.lumoauth.dev/orgs/<org>/portal/api-keys` with scopes `admin:agents:read`, `admin:agents:write`, `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`, `admin:webhooks:read`, `admin:webhooks:write`, and `authz:check`.

2. Seed the LumoAuth sandbox organization (idempotent — running twice creates no duplicates):
   ```bash
   npm run seed
   ```
   Copy the printed `TRIAGE_AGENT_ID`, `DEPLOY_AGENT_ID`, and `VITE_LUMOAUTH_CLIENT_ID` values into `.env`.

3. Add the `service` Zanzibar namespace and two `deployer` tuples printed by `npm run seed` in the portal at `https://app.lumoauth.dev/orgs/<org>/portal/zanzibar`.

4. Start the local stack with Docker Compose:
   ```bash
   npm run dev
   ```
   - Fleet Console: `http://localhost:5173`
   - Go Remediation Service: `http://localhost:8080`
   - Python Deploy Agent: `http://localhost:8081`

5. Run the walkthrough check:
   ```bash
   npm run test:check
   npm run test:e2e
   ```

## Walkthrough

1. Push to your repository (or trigger `.github/workflows/triage.yml`) and watch the triage agent exchange its GitHub OIDC token for a 15-minute DPoP-bound token with no stored secret.
2. Open the Fleet Console at `http://localhost:5173`, sign in, and click **Trigger 03:00 alert**.
3. Run the deploy agent against `checkout-staging` and observe DPoP proof verification plus the Zanzibar `deployer` check in the Go remediation service.
4. Approve the `checkout-prod` rollback prompt on the engineer on call's phone (CIBA / push approval) and watch the production rollback execute.
5. Click **Suspend entire fleet** in the Fleet Console, inspect the CAEP `session-revoked` event in the live event log, and watch the next agent call fail immediately with `401 token_revoked`.
