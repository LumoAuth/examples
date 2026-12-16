# Research Crew

A multi-agent market research application for the fictional company **Northwind Labs**. An analyst asks for a quarterly market report. A coordinator agent verifies the A2A agent cards of three specialists and exchanges the analyst's token for a delegated token. It then gets a narrower token for each specialist, so that every request to the document service names the full chain.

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
  DocSvc -->|"6. Chain events of the signed-in analyst"| Web["Chain Viewer (React)"]
```

## Parts

| Part | Folder | Stack | Job |
|---|---|---|---|
| Seed and sign-in | `seed/` | Node.js 20+ | Registers scopes, 4 agents with capabilities and budgets, OAuth clients, and turns on transaction tokens. |
| Crew | `crew/` | Python, CrewAI, `lumoauth` | Verifies A2A agent cards, performs RFC 8693 narrowed delegation, checks the Ask API, reports model usage, and propagates W3C OpenTelemetry traces. |
| Document service | `document-service/` | Go `net/http`, `github.com/lumoauth/lumo-auth-go` | Verifies delegated JWTs, extracts the nested `act` actor chain, mints and verifies short-lived RFC Transaction Tokens across 3 internal hops, and serves `/api/chain-events` to the signed-in analyst. |
| Chain view | `web/` | React, Vite, TypeScript, `@lumoauth/react` | Shows the live actor chain, capability refusals, internal transaction hops, agent budgets, first-run configuration check, and interactive "How this works" token inspector. |

## Prerequisites

- Node.js 20+, Go 1.22+, and Python 3.10 to 3.13 (or Docker Compose).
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
3. (Optional) Publish the agent cards. Open each portal link that the seed script printed, and fill in the section **A2A agent card** with the printed endpoint and skill. Turn on **Publish at the well-known location** and save. Without cards the crew runs too, and shows each card as `unpublished`.
4. Install the dependencies once (not needed with Docker Compose):

   ```bash
   python3 -m venv crew/.venv && crew/.venv/bin/pip install -r crew/requirements.txt
   npm --prefix web install
   ```

5. Start all three parts:

   ```bash
   npm run dev
   ```

   Or use Docker Compose, here with a local Jaeger trace UI at `http://localhost:16686`. For the traces, set `OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318/v1/traces` in `.env` first.

   ```bash
   docker compose --profile tracing up --build
   ```

Open `http://localhost:5173` in your browser and choose **Sign in as analyst**. Any user of your organization can be the analyst.

### With or without a language model

With an empty `OPENAI_API_KEY`, the tools of the three specialists run in a fixed order. With a key, CrewAI runs them with a language model, `gpt-6-luna` by default, through the OpenAI Responses API. All calls to LumoAuth and to the document service are the same. Another server with the same API works too, also a local one: set `OPENAI_BASE_URL` and `OPENAI_MODEL`. The model must support tools.

Each tool holds one narrowed token. A model that insists on a document for the writer still gets `403` from the document service.

### In the terminal

The chain view signs the analyst in by itself. For a run in the terminal, get an access token first. It is valid for one hour.

```bash
npm run signin                              # copy USER_ACCESS_TOKEN into .env
crew/.venv/bin/python crew/crew.py          # one report, then the refused read
```

## Walkthrough

1. **Ask for the report.** Sign in as an analyst, allow the scopes, enter a topic, and click **Request market report**.
2. **Read the chain of the first document request.** Select the `GET /api/documents` event and read the verified chain: **Analyst (`sub`) -> Research Coordinator (`act.act.sub`) -> Document Searcher (`act.sub`)**, narrowed to `documents:read`. Below it are three internal service hops that each verify a short-lived `txn_token+jwt`.
3. **Ask the writer to read a document, and read the refusal.** Click **Ask Writer to read document**. LumoAuth's Ask API denies `documents:read`. The token exchange refuses the scope with `invalid_scope`. The document service answers `403 insufficient_scope` when the writer sends its `reports:write` token.
4. **Find the run in LumoAuth.** Select the refused `agents/ask` event and click **Open in Audit logs**: the entry `agent.capability_check_denied` has the same trace ID. LumoAuth stores the trace ID for calls to the agent APIs, not for `/oauth/token`. Search for `Report Writer` to see the token exchanges too.
5. **Open the trace in the tracing tool.** With the `tracing` profile, click **Open in Jaeger** to see each HTTP call of the run.

If you published the cards, the coordinator also sends a changed copy of one card for verification. LumoAuth refuses it, and the audit logs show `a2a.card_verify_failed`.

Each agent has an hourly and a daily budget, which the seed script sets. When one is spent, LumoAuth answers `429`, and the run stops with that message.

## Automated verification

```bash
# Structural check (offline)
npm run test:e2e:check

# The walkthrough in a browser, against the running services. Use a test user.
npm install --no-save playwright && npx playwright install chromium
ANALYST_EMAIL='analyst@example.com' ANALYST_PASSWORD='…' npm run test:e2e
```

Without Playwright, `npm run test:e2e` calls the services with `USER_ACCESS_TOKEN` from `npm run signin`.
