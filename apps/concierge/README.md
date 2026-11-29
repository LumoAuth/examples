# Concierge

A personal assistant that books travel and manages a calendar through the person's own accounts, and never sees their credentials.

Built with LumoAuth for Northwind Labs:

- **Mobile-first Next.js app (`web/`)** using `@lumoauth/nextjs` for passkey sign-in with magic-link fallback, a chat view, connected-account management, a **My agents** revocation panel, push approval tracking, first-run configuration checks, and a live **How this works** inspector.
- **Concierge agent (`agent/`)** on the OpenAI Agents SDK (`@openai/agents`) and `@lumoauth/agent` for Client ID Metadata Documents (CIMD), RFC 8693 delegated token exchange, AI Gateway virtual keys, daily budget reporting, and push approvals on the phone with the flight price in `meta`.
- **Travel MCP server (`mcp-travel/`)** on `@lumoauth/mcp` and the MCP TypeScript SDK that verifies delegated tokens, enforces per-tool authorization, and fetches short-lived Token Vault tokens for the person's linked Calendar and Travel accounts.
- **Sample outside services (`mock-services/`)** in zero-dependency Node.js: **Northwind Calendar** (`:4103`) and **Globex Travel** (`:4104`), each with its own OAuth 2.0 authorization, PKCE, refresh-token rotation, and RFC 7009 revocation endpoints.

## Architecture

```text
Phone / Browser (Next.js :3000)
   ├── Passkey / Magic-link sign-in (PKCE) ──▶ LumoAuth Organization
   ├── Hosted links: /account/connections, /account/my-agents, /account/security
   └── Chat + Approval tracker ──▶ Concierge Agent (:4101, OpenAI Agents SDK + @lumoauth/agent)
                                       ├── GET  /oauth/client-metadata.json (CIMD)
                                       ├── POST /oauth/token (RFC 8693 delegation: sub=user, act.sub=Concierge)
                                       ├── POST /agents/me/approvals (Push approval to phone with flight price)
                                       ├── POST /agents/me/usage (Daily token & cost budget)
                                       └── POST /mcp ──▶ Travel MCP Server (:4102, @lumoauth/mcp)
                                                            ├── POST /agents/me/connections/{id}/token (Token Vault)
                                                            ├── Northwind Calendar API (:4103)
                                                            └── Globex Travel API (:4104)
```

## Setup

1. Install dependencies for every part:

   ```bash
   npm run install:all
   ```

2. Copy `.env.example` to `.env` and fill in `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` (from `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`).

3. Run the idempotent seed script (running it twice creates no duplicates):

   ```bash
   npm run seed
   ```

   Paste the printed values into `.env`.

4. Start all four services locally:

   ```bash
   npm run dev
   ```

   Or with Docker Compose:

   ```bash
   docker compose up --build
   ```

5. **Configure the two Token Vault connections (portal-only, HTTPS required):**

   LumoAuth's Token Vault requires public `https://` endpoints for custom OAuth providers. Expose the two local sample services over HTTPS (for example with `lumo tunnel`):

   ```bash
   lumo tunnel http://localhost:4103   # Northwind Calendar
   lumo tunnel http://localhost:4104   # Globex Travel
   ```

   Open `https://app.lumoauth.dev/orgs/<org>/portal/connections/create` and add two **Custom OAuth 2.0 provider** user-delegated connections:

   - **Northwind Calendar**: authorize/token/revoke endpoints under your Calendar tunnel URL, client ID `northwind-calendar-client`, secret `northwind-calendar-secret`, scopes `calendar:read calendar:write`, permitted agent **Concierge**.
   - **Globex Travel**: authorize/token/revoke endpoints under your Travel tunnel URL, client ID `globex-travel-client`, secret `globex-travel-secret`, scopes `travel:search travel:book`, permitted agent **Concierge**.

   Paste both `conn_...` IDs into `CALENDAR_CONNECTION_ID` and `TRAVEL_CONNECTION_ID` in `.env`, then restart `npm run dev`.

6. **Optional — enroll your phone app and AI Gateway key:**

   - Open `https://app.lumoauth.dev/account/security` as your test user to add a passkey and enroll the LumoAuth mobile app for push approvals.
   - Open `https://app.lumoauth.dev/orgs/<org>/portal/integrations/agent-ecosystem` to connect an AI gateway and issue a per-agent key for Concierge (`AI_GATEWAY_BASE_URL` and `AI_GATEWAY_API_KEY`). Without a model key, Concierge runs a deterministic local planner that still executes every live LumoAuth call.

## Walkthrough

1. Open `http://localhost:3000` and sign in with a passkey (or magic link).
2. Switch to **Connections**, open **Accounts agents can use**, tick **Concierge**, and link **Northwind Calendar** and **Globex Travel**.
3. Return to **Chat** and ask: *"Book me a flight to Lisbon on Friday and put it in my calendar."* Approve the `$640 USD` push prompt on your phone, then inspect the delegated JWT (`sub` and `act.sub`) in **How this works**.
4. Ask for the `$1,280` Zurich business upgrade and tap **Deny** on your phone. Confirm that Concierge stops without booking.
5. Open **My agents**, remove the assistant (either via LumoAuth's hosted `/account/my-agents` page or the delegation revoke button), return to **Chat**, and ask again to see LumoAuth refuse the exchange.

## Verification

Run the offline wiring and sample-OAuth check without touching a live organization:

```bash
npm run test:check
```

Run the live verification once `.env` is configured and `npm run dev` is running:

```bash
npm run test:e2e
```
