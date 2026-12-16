# Invoice Copilot

Northwind Labs, a fictional company, gives its finance team an AI agent that can read every invoice through an MCP server. Issuing a refund moves money, so a person must approve each refund before the server runs it.

This application demonstrates six LumoAuth flows end to end using published LumoAuth SDKs:

1. **First call** — The agent calls the MCP server with no token. The server replies `401` with a `WWW-Authenticate` header pointing to RFC 9728 protected resource metadata.
2. **Token** — The agent authenticates with its own identity and exchanges its token for an RFC 8707 resource-bound token whose audience (`aud`) is the Invoices MCP server.
3. **Read** — The agent calls `list_invoices` and `get_invoice`. The MCP server verifies the token locally against LumoAuth JWKS and runs the tools.
4. **Refund refused** — The agent checks `invoices:refund` through the Ask API and gets a refusal because it lacks that capability. Calling `refund_invoice` directly on the MCP server also returns an RFC 9396 `authorization_details_hint`.
5. **Approval** — The agent opens a just-in-time task and requests approval for one specific invoice (`INV-88231`). A finance lead approves the request in the LumoAuth approvals inbox. LumoAuth then issues a JIT token for that invoice only, valid for five minutes.
6. **Refund** — The agent retries `refund_invoice` with `X-LumoAuth-Jit-Token`. Before the refund, the server asks LumoAuth whether the approval is still live. It accepts the refund for `INV-88231` and refuses `INV-88232`. The agent then completes its task, and the server refuses the revoked token. The audit log has every LumoAuth step.

## Parts

| Directory | Built with | Role |
|---|---|---|
| `seed/` | Node.js 20+ and the LumoAuth Admin API | Idempotently registers the `Invoices` MCP server, the application `Invoices MCP server` (for token introspection), the `Invoice Copilot` agent (`invoices:read`), a fictional agent owner (`maya.chen@example.com`), and the `finance-approver` role (`jit.approve`). |
| `mcp/` | TypeScript, Express, `@lumoauth/mcp`, `@modelcontextprotocol/sdk` | Serves RFC 9728 metadata, verifies Bearer and `X-LumoAuth-Jit-Token` JWTs, introspects the JIT token before a refund, exposes `list_invoices`, `get_invoice`, and `refund_invoice`, and serves `GET /how-this-works`. |
| `agent-js/` | Node.js, `@lumoauth/agent`, `@modelcontextprotocol/sdk` | Runs all six flows and prints a structured "How this works" trace with decoded JWT claims and docs links. |
| `agent-py/` | Python, `lumoauth`, `fastmcp` | Python twin of `agent-js/` executing the exact same six flows. |
| `e2e/` | Node.js 20+ | Walkthrough test: `--check` works offline, the other modes run against your organization. `approver.mjs` can answer the approvals in the portal. |

## Before you run it

- Create a LumoAuth sandbox or development organization at `https://app.lumoauth.dev`.
- Create an API key (`lmk_...`) at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with the scopes `admin:agents:read`, `admin:agents:write`, `admin:clients:read`, `admin:clients:write`, `admin:roles:read`, `admin:roles:write`, `admin:users:read`, and `admin:users:write` (plus optional `admin:audit:read` for Flow 6 audit log lookup).
- Check that your plan includes just-in-time permissions in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/invoice-copilot
cp .env.example .env
```

Edit `.env` and set `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY`. Then install dependencies and run the idempotent seed script:

```bash
npm run install:all
npm run seed
```

Copy the six values printed by `npm run seed` into `.env`: `LUMOAUTH_MCP_SERVER_ID`, `MCP_CLIENT_ID`, `MCP_CLIENT_SECRET`, `AGENT_CLIENT_ID`, `AGENT_CLIENT_SECRET` and `MCP_URL`. Running `npm run seed` a second time reuses every resource without creating duplicates.

Start the Invoices MCP server in terminal 1:

```bash
npm run dev
```

Run the Node.js agent in terminal 2:

```bash
npm run agent
```

The agent waits up to five minutes for your answer in the approvals inbox.

Or run the Python twin instead. Restart the MCP server first, because `INV-88231` is refunded now (or set `INVOICE_ID=INV-88232`):

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r agent-py/requirements.txt
python3 agent-py/run.py
```

### Run with Docker Compose

After seeding `.env`, start the MCP server container:

```bash
docker compose up --build mcp
```

Then run either agent container in a second terminal:

```bash
docker compose --profile run-agent run --rm --build agent-js
# or
docker compose --profile run-agent-py run --rm --build agent-py
```

## Walkthrough

1. Run `npm run seed` and copy its output into `.env`.
2. Start the MCP server with `npm run dev` (listens on `http://localhost:3101/mcp`).
3. Start the agent with `npm run agent` (or `python3 agent-py/run.py`) and read the `401` challenge, the RFC 9728 metadata, and the decoded MCP token claims.
4. Watch the agent read invoices, receive the Ask API refusal for `invoices:refund`, and wait for human approval on `INV-88231`.
5. Open **AI Agents → Approvals** (`https://app.lumoauth.dev/orgs/<org>/portal/approvals`), choose **Approve** in the menu of the request, and confirm. The agent refunds `INV-88231`. The server refuses `INV-88232`, and it refuses the approval again after the agent completed its task.
6. Run the agent again: it stops because `INV-88231` is refunded. Restart the MCP server to reset the invoices, run the agent again, and choose **Deny** this time. The agent makes no refund.
7. Inspect `http://localhost:3101/how-this-works`. Then open **Security → Audit logs** (`https://app.lumoauth.dev/orgs/<org>/portal/audit-logs`) and search for `Invoice Copilot`.

## Verify with the walkthrough script

```bash
# Offline structural and config check (also probes local MCP server if running)
npm run test:check

# Flows 1–4 against your LumoAuth organization
npm run test:e2e

# Flows 1–6: you answer the requests in the portal
node e2e/walkthrough.mjs --full
```

The script can also answer the requests in the portal, with Playwright. Set `APPROVER_EMAIL` in `.env` to a user of your test organization who signs in with a password, and run `npm run seed` again so that this user gets the role `finance-approver`. Restart the MCP server, then:

```bash
npm install --no-save playwright && npx playwright install chromium
APPROVER_PASSWORD='…' npm run test:e2e
```

This run also covers a denied request. Add `PYTHON=.venv/bin/python` to include the Python agent.
