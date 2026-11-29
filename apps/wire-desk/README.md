# Wire Desk

Northwind Labs, a fictional company, gives its treasury team a LangGraph agent that plans supplier wire transfers. The agent cannot move money on its own. Before a transfer runs, LumoAuth asks the treasurer to approve that exact wire on their phone, and the Payments API accepts only a DPoP-bound token paired with an RFC 9396 approval for that amount and recipient.

## Architecture

```
Treasurer (LumoAuth mobile app)
        |
        |  Approves or denies wire (ECDSA-signed push, 120s)
        v
    LumoAuth  <--- DPoP client_credentials, Ask API, push approval, JIT token, budgets, traceparent
        ^                                                                      |
        |  Verifies JWKS + DPoP proof + RFC 9396 authorization_details         |
        |                                                                      v
Wire Agent (LangGraph, Python) -------- POST /wires + DPoP + JIT --------> Payments API (FastAPI)
```

## Parts

| Directory | Built with | Role |
|---|---|---|
| `seed/` | Node.js 20+ and the LumoAuth Admin API | Idempotently creates the fictional agent owner, the test treasurer (`treasurer@northwind-labs.example`), the `treasury-approver` role (`jit.approve`), Wire Agent (`wires:plan`, `canActOnBehalfOfUsers: true`, DPoP-bound tokens, daily budget), and the Payments API resource. |
| `payments-api/` | FastAPI, `lumoauth[fastapi,dpop,verify]` | Verifies DPoP-bound `at+jwt` tokens via `require_access_token(..., require_dpop=True)`, checks RFC 9396 `authorization_details` against the exact wire amount and vendor, propagates W3C `traceparent`, keeps an idempotent ledger, and serves `GET /how-this-works`. |
| `agent/` | LangGraph, `lumoauth[dpop,verify]`, OpenTelemetry | Runs `plan` -> `ask_human` (120s phone push + RFC 9396 JIT token) -> `send_wire` / `cancel`, reports model token usage against the agent budget, and prints a structured "How this works" CLI trace. |
| `e2e/` | Node.js 20+ | Automated verification script supporting offline checks (`--check`) and live DPoP + RFC 9396 refusal tests against your organization. |

## Before you run it

- Create a LumoAuth sandbox or development organization at `https://app.lumoauth.dev`.
- Create an API key (`lmk_...`) at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with scopes `admin:agents:read`, `admin:agents:write`, `admin:clients:read`, `admin:clients:write`, `admin:roles:read`, `admin:roles:write`, `admin:users:read`, and `admin:users:write`. Add `admin:audit:read` to print correlated audit log entries after each run.
- Check that your plan includes acting for users in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).
- Enroll the LumoAuth mobile app on a phone for the treasurer account (`https://app.lumoauth.dev/orgs/<org>/account` -> **Sign-in & security** -> **Add a sign-in method** -> **LumoAuth app**).
- Note the rate limit: an agent may send 10 push approval requests in 5 minutes for one person.

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/wire-desk
cp .env.example .env
```

Edit `.env` and fill in `LUMOAUTH_ORG_ID`, `LUMOAUTH_API_KEY`, and `OPENAI_API_KEY` (or leave `OPENAI_API_KEY` blank and use `--demo-plan`). If you want prompts delivered to your own enrolled account instead of the seeded `treasurer@northwind-labs.example`, set `APPROVER_EMAIL` first.

Run the idempotent seed script:

```bash
npm run seed
```

Copy the printed variables into `.env`. Running `npm run seed` a second time updates settings in place without creating duplicates.

Install Python dependencies into a virtual environment:

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r payments-api/requirements.txt -r agent/requirements.txt
```

Start the Payments API in terminal 1:

```bash
npm run dev
```

Run the LangGraph Wire Agent in terminal 2:

```bash
npm run agent
# Or without calling OpenAI:
npm run agent:demo
```

### Run with Docker Compose

After seeding `.env`:

```bash
docker compose up --build payments-api
```

In a second terminal:

```bash
docker compose --profile run-agent run --rm agent
```

## Walkthrough

1. Enroll the phone of the test treasurer (or set `APPROVER_EMAIL` to your own account with the LumoAuth mobile app enrolled).
2. Start the Payments API (`npm run dev`), then run `npm run agent` to ask for a wire (`Pay Bluepeak Supplies invoice INV-7741 for $4,500.`) and approve it on the phone. Watch the CLI tracer display the decoded DPoP-bound token, RFC 9396 `authorization_details`, and confirmed wire ID.
3. Run `python3 agent/wire_agent.py --request "Pay Contoso Freight invoice INV-7742 for $1,200."` and tap **Deny** on the phone. Confirm the graph takes `cancel`, tells the treasurer, and never calls `POST /wires`.
4. Run `python3 agent/wire_agent.py --request "Pay Globex Hosting invoice INV-7743 for $950."` and let the 120-second prompt expire. Confirm the graph takes `cancel` and leaves the ledger untouched.
5. Open `http://localhost:8001/how-this-works` and **Security -> Audit logs** (`https://app.lumoauth.dev/orgs/<org>/portal/audit-logs`) to read all three outcomes linked by their W3C trace IDs.

## Verify with the walkthrough script

```bash
# Offline file, manifest, syntax, and local Payments API check
npm run test:check

# Live DPoP, Ask API, traceparent, and unapproved 403 RFC 9396 verification
npm run test:e2e

# Live checks plus interactive agent run
node e2e/walkthrough.mjs --full
```
