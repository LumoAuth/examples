# Wire Desk

Northwind Labs, a fictional company, gives its treasury team a LangGraph agent that plans supplier wire transfers. The agent cannot move money on its own. Before a transfer runs, the treasurer answers twice on their phone:

1. **The prompt.** The agent asks "may I send this wire?" and waits up to 120 seconds (`require_approval`).
2. **The permission.** The agent requests a just-in-time (JIT) permission with RFC 9396 `authorization_details` for that amount, supplier and invoice. After the second answer, LumoAuth issues a token that says so.

The Payments API accepts only a DPoP-bound token together with that JIT token. It asks LumoAuth whether the approval is still live, and it pays each invoice once.

## Architecture

```
Treasurer (LumoAuth mobile app)
        |
        |  Answers the prompt (120s) and the permission request
        v
    LumoAuth  <--- DPoP client_credentials, Ask API, push approval, JIT token, budgets, traceparent
        ^                                                                      |
        |  Reads JWKS, introspects the JIT token                              |
        |                                                                      v
Wire Agent (LangGraph, Python) -------- POST /wires + DPoP + JIT --------> Payments API (FastAPI)
```

## Parts

| Directory | Built with | Role |
|---|---|---|
| `seed/` | Node.js 20+ and the LumoAuth Admin API | Idempotently creates the fictional agent owner, the test treasurer (`treasurer@northwind-labs.example`), the `treasury-approver` role (`jit.approve`), Wire Agent (`wires:plan`, `canActOnBehalfOfUsers: true`, DPoP-bound tokens, daily budget), and the Payments API resource. |
| `payments-api/` | FastAPI, `lumoauth[fastapi,dpop,verify]` | Verifies DPoP-bound `at+jwt` tokens via `require_access_token(..., require_dpop=True)`, checks RFC 9396 `authorization_details` against the exact amount, supplier and invoice, introspects the JIT token, propagates W3C `traceparent`, pays each invoice once, and serves `GET /how-this-works`. |
| `agent/` | LangGraph, `lumoauth[dpop,verify]`, OpenTelemetry | Runs `plan` -> `ask_human` (120s phone push + RFC 9396 JIT token) -> `send_wire` / `cancel`, reports model token usage against the agent budget, and prints a structured "How this works" CLI trace. |
| `e2e/` | Node.js 20+ | Walkthrough test: `--check` works offline, the other modes run against your organization. `phone.mjs` is a stand-in for the treasurer's phone. |

## Before you run it

- Create a LumoAuth sandbox or development organization at `https://app.lumoauth.dev`.
- Create an API key (`lmk_...`) at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with scopes `admin:agents:read`, `admin:agents:write`, `admin:clients:read`, `admin:clients:write`, `admin:roles:read`, `admin:roles:write`, `admin:users:read`, and `admin:users:write`. Add `admin:audit:read` to print correlated audit log entries after each run.
- Check that your plan includes acting for users in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).
- Have a phone with the LumoAuth app. After the seed script, sign in as the treasurer at `https://app.lumoauth.dev/orgs/<org>/account` and open **Sign-in & security** -> **Add a sign-in method** -> **LumoAuth app**. Without a phone, see [Without a phone](#without-a-phone).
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

Copy the printed variables into `.env`. The first run also prints the password of the test treasurer, once. Keep it: you sign in with it to set up the phone. Running `npm run seed` a second time updates settings in place without creating duplicates.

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

Both terminals need the virtual environment: run `. .venv/bin/activate` in each.

### With another model

The agent calls `gpt-6-luna` through the OpenAI Responses API. Another server with the same API works too, also a local one: set `OPENAI_BASE_URL` and `OPENAI_MODEL` in `.env`. The model must support tools. It only proposes a wire. The last line of a run, `Wires paid in this run`, comes from the Payments API and not from the model.

### Without a phone

Set `APPROVAL_MODE=jit` in `.env`. The agent then skips the prompt and makes only the permission request. Answer it in the portal under **AI Agents -> Approvals**. Your own account can approve there, because the agent has another owner.

### Run with Docker Compose

After seeding `.env`:

```bash
docker compose up --build payments-api
```

In a second terminal:

```bash
docker compose --profile run-agent run --rm --build agent
# Or without calling OpenAI:
docker compose --profile run-agent run --rm --build agent --demo-plan
```

## Walkthrough

1. Sign in as the test treasurer and set up the LumoAuth app on a phone (or set `APPROVER_EMAIL` to your own account with the app before you seed).
2. Start the Payments API (`npm run dev`), then run `npm run agent` to ask for a wire (`Pay Bluepeak Supplies invoice INV-7741 for $4,500.`). Approve the prompt on the phone, then approve the permission request that follows in the app. The agent prints the decoded DPoP-bound token, the RFC 9396 `authorization_details`, and the wire ID.
3. Run `npm run agent` again and approve again. The Payments API paid `INV-7741` before, so it sends no second wire.
4. Run `python3 agent/wire_agent.py --request 'Pay Contoso Freight invoice INV-7742 for $1,200.'` and tap **Deny** on the phone. The graph takes `cancel` and never calls `POST /wires`. (Keep the single quotes: in double quotes the shell replaces `$1`.)
5. Run `python3 agent/wire_agent.py --request 'Pay Globex Hosting invoice INV-7743 for $950.'` and let the 120-second prompt expire. The graph takes `cancel`.
6. Open `http://localhost:8001/how-this-works`: the ledger has one wire. Then open **Security -> Audit logs** (`https://app.lumoauth.dev/orgs/<org>/portal/audit-logs`) and search for the trace ID of a run to see what the agent did. The treasurer's answers come from the phone and have no trace ID of the agent. Search for the treasurer's email address to see them as `push_auth.respond`, and for `Wire Agent` to see `jit.permission_approved`.

## Verify with the walkthrough script

```bash
# Offline file, manifest, syntax, and local Payments API check
npm run test:check

# Live DPoP, Ask API, traceparent, and unapproved 403 RFC 9396 verification
npm run test:e2e

# The same checks, then the agent with --demo-plan: you answer on your phone
node e2e/walkthrough.mjs --full
```

The script can also answer by itself, with a stand-in for the treasurer's phone. The stand-in uses the [device API](https://docs.lumoauth.dev/agents/mobile-approvals) that the LumoAuth app uses, and Playwright for the sign-in. Use it in a test organization only, with the treasurer that the seed script created:

```bash
npm install --no-save playwright && npx playwright install chromium
APPROVER_PASSWORD='…' npm run test:e2e
```

This run covers an approved, a repeated, a denied and an expired wire. It also tries one approval for another amount, supplier and invoice, and after its task ended. Remove the treasurer's own phone first: once a phone is set up, each sign-in asks for it.
