# Research Crew

A multi-agent market research application for the fictional company **Northwind Labs**. An analyst asks for a quarterly market report. A coordinator agent verifies specialist A2A agent cards, exchanges the analyst's token for a delegated token, and hands narrowed sub-agent tokens to three specialists so every downstream request names the full chain.

## Architecture

```mermaid
flowchart LR
  Analyst["Analyst (Web UI)"] -->|"1. Sign in and consent"| LumoAuth["LumoAuth"]
  Analyst -->|"2. Request report"| Coordinator["Coordinator (CrewAI)"]
  Coordinator -->|"3. Verify cards and narrow tokens (RFC 8693)"| LumoAuth
  Coordinator -->|"documents:read"| Searcher["Document Searcher"]
  Coordinator -->|"warehouse:query"| Reader["Warehouse Reader"]
  Coordinator -->|"reports:write only"| Writer["Report Writer"]
  Searcher -->|"Delegated JWT + traceparent"| DocSvc["Document Service (Go)"]
  Reader -->|"Delegated JWT + traceparent"| DocSvc
  Writer -->|"Delegated JWT + traceparent"| DocSvc
  DocSvc -->|"4. Exchange for txn_token+jwt"| LumoAuth
  DocSvc -->|"5. Short-lived Transaction Token (3 hops)"| Hops["Gateway -> Index -> Storage"]
  DocSvc -->|"6. Live chain events"| Web["Chain Viewer (React)"]
```

## Parts

| Part | Folder | Stack | Job |
|---|---|---|---|
| Seed and sign-in | `seed/` | Node.js 20+ | Registers scopes, 4 agents with capabilities and budgets, OAuth clients, and turns on transaction tokens. |
| Crew | `crew/` | Python, CrewAI, `lumoauth` | Verifies A2A agent cards, performs RFC 8693 narrowed delegation, checks the Ask API, reports model usage, and propagates W3C OpenTelemetry traces. |
| Document service | `document-service/` | Go `net/http`, `github.com/lumoauth/lumo-auth-go` | Verifies delegated JWTs, extracts the nested `act` actor chain, mints and verifies short-lived RFC Transaction Tokens across 3 internal hops, and serves `/api/chain-events`. |
| Chain view | `web/` | React, Vite, TypeScript, `@lumoauth/react` | Shows the live actor chain, capability refusals, internal transaction hops, agent budgets, first-run configuration check, and interactive "How this works" token inspector. |

## Prerequisites

- Node.js 20+, Go 1.22+, and Python 3.10+ (or Docker Compose).
- A LumoAuth sandbox organization with an Admin API key holding `admin:agents:read`, `admin:agents:write`, `admin:clients:read`, `admin:clients:write`, `admin:permissions:read`, `admin:permissions:write`, and `admin:settings:write`.
- Check that your plan includes acting for users and tracing in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/research-crew
cp .env.example .env
```

1. Edit `.env` and fill in `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, and `LUMOAUTH_API_KEY`.
2. Seed the organization (idempotent — running it twice creates no duplicates):

   ```bash
   npm run seed
   ```

   Copy the printed values into `.env`.
3. (Optional) Publish the A2A agent cards using the portal edit links printed by `npm run seed`.
4. Install part dependencies once (skip if running via Docker Compose):

   ```bash
   python3 -m venv crew/.venv && crew/.venv/bin/pip install -r crew/requirements.txt
   npm --prefix web install
   ```

5. Obtain an analyst access token (or sign in directly in the React web UI after startup):

   ```bash
   npm run signin
   ```

   Copy `USER_ACCESS_TOKEN` into `.env`.
6. Start all three parts locally:

   ```bash
   npm run dev
   ```

   Or start everything (plus an optional local Jaeger trace UI at `http://localhost:16686`) with Docker Compose:

   ```bash
   docker compose --profile tracing up --build
   ```

Open `http://localhost:5173` in your browser.

## Walkthrough

1. **Ask for the report.** Enter a research topic in the Chain Viewer (or run `crew/.venv/bin/python crew/crew.py`) and click **Request market report**.
2. **Read the chain of the first document request.** Select the `GET /api/documents` event and inspect the verified chain: **Analyst (`sub`) -> Research Coordinator (`act.act.sub`) -> Document Searcher (`act.sub`)**, narrowed to `documents:read`, followed by three internal service hops carrying a short-lived `txn_token+jwt`.
3. **Ask the writer to read a document, and read the refusal.** Click **Ask Writer to read document**. LumoAuth's Ask API denies `documents:read`, narrowed token exchange refuses to grant it, and the Go Document Service answers `403 insufficient_scope` when the Writer presents its `reports:write` token.
4. **Open the trace in the tracing tool.** Copy the W3C trace ID from the chain header and look it up in LumoAuth **Audit logs** or in Jaeger at `http://localhost:16686/trace/<trace-id>`.

## Automated verification

```bash
# Structural check (offline)
npm run test:e2e:check

# Full live walkthrough (requires seeded .env and running services)
npm run test:e2e
```
