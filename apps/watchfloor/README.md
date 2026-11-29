# Watchfloor — LumoAuth Security Operations Console

Watchfloor is a security operations console for **Northwind Labs**, a fictional company. It brings four security streams from one LumoAuth sandbox organization into one place:

- **SIEM log stream**: an OpenTelemetry Collector that receives audit logs over OTLP/HTTP JSON (`POST /v1/logs`) and an Express receiver that ingests OCSF 1.3 records (`POST /siem/ocsf`).
- **Threat detection and alerts**: a sandbox-only password-spray simulation (`scripts/attack-sandbox.mjs`) that triggers a Password Spraying incident, automatic source blocking, Slack or alert-channel notifications, and HMAC-verified webhooks (`POST /webhooks/lumoauth`).
- **Bidirectional Shared Signals (SSF / CAEP 1.0)**: receives outbound signed `session-revoked` Security Event Tokens (`POST /ssf/receive`), publishes a local ES256 JWKS (`GET /ssf/jwks.json`), and pushes inbound `session-revoked` SETs to LumoAuth (`POST /api/send-signal` and `scripts/send-caep-signal.mjs`).
- **Agent kill switch and device posture**: suspends or reactivates **Watchfloor Triage Agent** through the Admin API and checks managed device posture (`device.trusted` and `device.compliant`) with `@lumoauth/backend`.

The web console at `http://localhost:3000` includes a first-run configuration check with links to each portal page and a live **"How this works"** drawer that shows every request, HTTP status, decoded JWT or SET header and payload, and documentation link.

## Architecture

```text
scripts/attack-sandbox.mjs ──(failed logins)──► LumoAuth Sandbox Organization
                                                   │
         ┌─────────────────────────────────────────┼──────────────────────────────────┐
         │ OTLP/HTTP or OCSF 1.3                   │ HMAC webhooks + Outbound CAEP    │ Alerts
         ▼                                         ▼                                  ▼
OpenTelemetry Collector (:4318)           Watchfloor Receiver (:3000)         Slack / Alert Channel
(stdout + collector/data/*.jsonl)         ├── POST /webhooks/lumoauth
         ▲                                ├── POST /ssf/receive (JWKS check)
         └── OCSF bridge ─────────────────├── POST /siem/ocsf
                                          ├── GET  /ssf/jwks.json ◄── LumoAuth Inbound SSF
                                          └── POST /api/send-signal ──► LumoAuth /hooks/ssf/{id}
```

## Parts

| Directory | Stack | Purpose |
|---|---|---|
| `receiver/` | Express 5, `@lumoauth/express`, `@lumoauth/backend`, `jose` | SOC HTML dashboard, HMAC webhook verifier, outbound SSF/CAEP receiver, inbound CAEP signal sender, OCSF endpoint, kill switch, and "How this works" drawer. |
| `collector/` | OpenTelemetry Collector Contrib | Local SIEM stand-in receiving OTLP/HTTP JSON on port `4318` and writing detailed logs to stdout and `collector/data/siem-events.jsonl`. |
| `scripts/` | Zero-dependency Node.js 20+ | Sandbox-only password-spray script (`attack-sandbox.mjs`) and standalone inbound CAEP signal sender (`send-caep-signal.mjs`). |
| `seed/` | Zero-dependency Node.js 20+ | Idempotent Admin API setup script (`seed.mjs` and `admin.mjs`) plus exact portal setup links. |
| `e2e/` | Node.js 20+ | Automated walkthrough and `--check` verification (`walkthrough.mjs`). |

## Setup

### 1. Copy `.env.example` and configure your sandbox organization

```bash
cp .env.example .env
```

Fill in at least:

- `LUMOAUTH_URL`: `https://app.lumoauth.dev` (or `https://eu.app.lumoauth.dev` for EU data residency)
- `LUMOAUTH_ORG_ID`: a sandbox organization slug (use the `sandbox-` prefix; `scripts/attack-sandbox.mjs` refuses non-sandbox organizations unless `ALLOW_NON_SANDBOX_TEST=1`)
- `LUMOAUTH_API_KEY`: an API key (`lmk_…`) from `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with scopes `admin:users:read`, `admin:users:write`, `admin:agents:read`, `admin:agents:write`, `admin:clients:read`, `admin:clients:write`, `admin:webhooks:read`, `admin:webhooks:write`, `admin:abac:write`, `admin:audit:read`, and `admin:sessions:read`

### 2. Run the idempotent seed script

```bash
npm run seed
```

`npm run seed` creates (without duplicating on repeat runs):

- Five spray-test users (`spray-test-1@northwind-labs.example` .. `spray-test-5@northwind-labs.example`) and analyst account `maya.chen@northwind-labs.example`
- **Watchfloor Triage Agent** (`WATCHFLOOR_AGENT_ID`)
- **Watchfloor SOC Console** OAuth application (`LUMOAUTH_CLIENT_ID`, `LUMOAUTH_CLIENT_SECRET`)
- Device-posture ABAC policy (`device.trusted == true && device.compliant == true`)
- Webhook subscription and outbound SSF/CAEP stream (when `RECEIVER_PUBLIC_URL` is a public `https://` address) and optional Slack webhook (when `SLACK_WEBHOOK_URL` is set)

Copy the printed `.env` values into `.env`.

### 3. Configure the four portal-managed security integrations

Log sinks, security alert channels, threat detection rules, and inbound SSF receivers are managed in the portal UI (they have no Admin API). `npm run seed` prints direct links for your organization:

1. **SIEM log sink**: `Portal -> Integrations -> SIEM & log export` — add OpenTelemetry (OTLP/HTTP) pointing at a public HTTPS proxy in front of port `4318`, or Generic HTTP (OCSF) pointing at `${RECEIVER_PUBLIC_URL}/siem/ocsf`.
2. **Alert channel**: `Portal -> Integrations -> Alerting & notifications` — add Slack, Teams, PagerDuty, Opsgenie, or email with minimum severity **High**.
3. **Threat detection rules**: `Portal -> Security -> Threat detection -> Rules` — set **Password spraying** to `5` accounts in `10` minutes, tick **Block the sources**, and save.
4. **Inbound SSF receiver**: `Portal -> AI Agents -> Agent activity -> Security signals -> Receivers (inbound)` — add a **Generic** transmitter with JWKS URL `${RECEIVER_PUBLIC_URL}/ssf/jwks.json`, subject mapping **email**, and delivery **Push**. Copy `SSF_INBOUND_STREAM_ID` (`ssfr_…`) and `SSF_INBOUND_BEARER` (`ssfb_…`) into `.env`.

## Run it

### Option A: Docker Compose (collector + receiver)

```bash
docker compose up --build
```

### Option B: Local Node.js receiver + Docker collector

```bash
cd receiver && npm install && cd ..
docker compose up -d collector
npm run dev
```

Open `http://localhost:3000` to view the Watchfloor SOC console.

### Forward webhooks locally with `lumo tunnel`

For laptop testing without a public HTTPS webhook endpoint, keep `ALLOW_UNSIGNED_TUNNEL=1` in `.env` and run:

```bash
LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY" \
  lumo tunnel --to http://localhost:3000/webhooks/lumoauth
```

## Walkthrough

1. Start the collector and the Watchfloor receiver, then open `http://localhost:3000`. Click **Run local self-test** to verify HMAC webhook validation, ES256 CAEP SET verification, and OCSF 1.3 ingestion.
2. Start `lumo tunnel --to http://localhost:3000/webhooks/lumoauth` in a second terminal (or use a public HTTPS URL).
3. Run the sandbox password-spray simulation:
   ```bash
   npm run attack
   ```
4. Wait 1 to 2 minutes for the campaign detector to run. Inspect the **Password spraying** incident in **Portal -> Security -> Threat detection**, the Slack/alert-channel notification, the verified `threat.incident.opened` webhook in Watchfloor, and the audit records in the collector (`docker compose logs -f collector`).
5. Trigger the kill switch on **Watchfloor Triage Agent** from the dashboard and watch `agent.updated` and the outbound CAEP `session-revoked` SET arrive.
6. Push an inbound CAEP `session-revoked` signal for `maya.chen@northwind-labs.example` from the dashboard or via CLI:
   ```bash
   npm run signal:in
   ```
   LumoAuth answers `202 Accepted`, revokes the user's sessions and tokens, and re-emits `session-revoked` on outbound streams.

## Verification

Run the offline/local check suite:

```bash
npm run test:e2e:check
```

Run the live walkthrough against your configured sandbox organization and running receiver:

```bash
npm run test:e2e
```
