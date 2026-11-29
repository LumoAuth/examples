# Havendesk

Havendesk is a support desk application where an AI copilot named **Haven** works customer tickets next to a human support representative. Haven acts on behalf of the signed-in representative across two FastMCP servers, issues refunds under $100 through an auto-approve rule, pauses for human approval on refunds of $100 or more, and can be suspended at once by a support lead.

## Architecture

- **`web/`** — Next.js App Router dashboard (`@lumoauth/nextjs`, `@lumoauth/react`) with passkey sign-in, first-run configuration guard, ticket queue, Haven copilot controls, in-app approvals inbox, support-lead kill switch, audit timeline, HMAC-verified webhook receiver (`/api/webhooks/lumoauth`), and the live **How this works** token inspector panel.
- **`mcp-ticketing/`** — FastMCP server (`lumoauth-fastmcp`) exposing `list_tickets`, `get_ticket`, `draft_reply`, and `post_reply`, protected by `LumoAuthProvider` and `auth.tool_policy()`.
- **`mcp-billing/`** — FastMCP server (`lumoauth-fastmcp`) exposing `get_billing_history` and `issue_refund`. Refunds under $100 require `billing_refund` / `write` (auto-approve rule); refunds of $100 or more require `billing_refund` / `transfer` (human just-in-time approval).
- **`agent/`** — LangGraph + `lumoauth` Python agent service with Ed25519 AAuth signing (RFC 9421), RFC 8693 delegated token exchange, OpenTelemetry `traceparent` correlation, Ask API policy checks, and a LangGraph `interrupt()` wait node for human approvals.
- **`seed/`** — Zero-dependency idempotent Node.js seed script that creates the dashboard application, Haven agent, MCP servers, per-tool grants, roles, and Ed25519 keypair through the LumoAuth Admin API.

## Prerequisites

- A LumoAuth sandbox organization with a plan that includes just-in-time permissions, acting for users, and fine-grained authorization ([plans matrix](https://docs.lumoauth.dev/pricing-matrix)).
- Node.js 20+ and Python 3.11+ (or Docker Compose).
- An organization API key (`lmk_...`) created at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`.

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/havendesk
cp .env.example .env
```

1. Open `.env` and fill in `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY`.
2. Run the idempotent seed script and paste the printed values into `.env`:

```bash
npm run seed
```

3. Complete the portal-only auto-approve rule for refunds under $100:
   - Open `https://app.lumoauth.dev/orgs/<org>/portal/agents/rules/auto-approve`.
   - Create a rule for agent **Haven**, authorization type `billing_refund`, action `write`.
4. Install dependencies and start all four parts (or run `docker compose up --build`):

```bash
npm run web:install
python3 -m venv mcp-ticketing/.venv && mcp-ticketing/.venv/bin/pip install -r mcp-ticketing/requirements.txt
python3 -m venv mcp-billing/.venv && mcp-billing/.venv/bin/pip install -r mcp-billing/requirements.txt
python3 -m venv agent/.venv && agent/.venv/bin/pip install -r agent/requirements.txt
npm run dev
```

Open `http://localhost:3000`. If any setting is missing, the first-run configuration screen names the variable and links directly to the portal page that creates it.

## Walkthrough

1. Sign in as a user with the `support-rep` role and open ticket `HD-1042` (Northwind Labs, $400 duplicate renewal charge).
2. Click **Consent screen** or toggle **Delegate my session**, then click **Ask Haven to triage & draft**. Inspect the decoded RFC 8693 delegated JWT (`sub` = representative, `act.sub` = Haven) in the **How this works** panel.
3. Review the drafted reply and click **Accept & post reply**.
4. Switch to ticket `HD-1043` (Acme Instruments) and click **Refund $20 (auto-approve rule)** to see the under-$100 rule approve immediately.
5. Switch back to `HD-1042` and click **Refund $400 (needs approval)**. Approve the request in the **Approvals** tab (or on your phone) and watch Haven resume and finish the refund.
6. Trigger a second large refund on `HD-1044` (Globex Logistics, $450), click **Deny refund**, and read how Haven explains the refusal without retrying.
7. Sign in as a user with the `support-lead` role, open **Lead & Audit**, inspect the correlated OpenTelemetry `traceId` timeline, and suspend Haven with the kill switch.

## Verification

```bash
# Offline wiring and manifest check
npm run check

# Live walkthrough against running services and your sandbox organization
npm run test:e2e
```
