# Runbook

Onboard a business customer (**Acme Logistics** at Northwind Labs) by giving a runbook checklist to your coding agent. The agent connects to the LumoAuth MCP server (`https://app.lumoauth.dev/mcp`, or `https://eu.app.lumoauth.dev/mcp` for the EU region), acts strictly within the access that you choose at sign-in, creates the customer's application, three roles, webhook and first administrator, and writes the resulting settings into `.env`.

## Architecture

```
Developer ──(1. Install skill + connect MCP)──▶ Coding Agent (Claude Code / Cursor / VS Code)
                                                      │
                    (2. OAuth 2.1 + PKCE, choose access per area: None / Read / Read and change)
                                                      ▼
                                        LumoAuth MCP Server (/mcp)
                                                      │
         (3. whoami, create_application, create_role x3, create_webhook, create_user, send_password_reset)
                                                      ▼
                                    LumoAuth Sandbox Organization + Audit Log
                                                      │
                    (4. Agent writes .env; developer verifies sign-in, webhooks & GET /audit)
                                                      ▼
                                     Sample Customer App (Express, :3000)
```

## Parts

| Folder | Stack | Job |
|---|---|---|
| `checklist/` | Markdown + JSON | Customer onboarding runbook (`ONBOARDING_CHECKLIST.md`) and machine-readable spec (`customer-spec.json`) handed to the coding agent. |
| `client-config/` | JSON + POSIX shell | Ready-to-use MCP client configurations for Claude Code, Cursor and VS Code plus `install-skill.sh` for `lumoauth/agent-skills`. |
| `sample-app/` | Express 5 + `@lumoauth/express` | Target customer app (`server.mjs`) that reads `.env`, displays a first-run configuration check and interactive "How this works" panel, verifies sign-in, receives signed webhooks and inspects `mcp.management.tool_call` audit events via `GET /audit`, plus `verify-env.mjs`. |
| `seed/` | Node.js 20+ | Preflight check (`npm run seed`). Creates nothing in LumoAuth — confirms the regional MCP server and empty sandbox organization are ready and prints the consent choices. |
| `e2e/` | Node.js 20+ | Automated walkthrough check (`npm run test:e2e:check` offline or `npm run test:e2e` live). |

## Setup

1. Create an empty sandbox organization in LumoAuth (for example with `lumo dev start` or in the portal).
2. Copy the settings file and set `LUMOAUTH_ORG_ID` (and `LUMOAUTH_URL` if you use the EU region):

```bash
cp .env.example .env
```

3. Run the preflight check (creates nothing; confirms the MCP server and sandbox are reachable and prints the consent selections):

```bash
npm run seed
```

4. Install dependencies for the sample customer application:

```bash
npm --prefix sample-app install
```

## Walkthrough

1. **Install the skill and connect the MCP server.**
   Run `sh client-config/install-skill.sh --client claude-code` (or `--client cursor` / `--client vscode`; add `--eu` for the EU region). Or add the server directly with Claude Code:

   ```bash
   npx skills add lumoauth/agent-skills --skill lumoauth-mcp-management
   claude mcp add --transport http lumoauth https://app.lumoauth.dev/mcp
   ```

   Then run `/mcp` in Claude Code, select `lumoauth`, choose your sandbox organization and sign in.

2. **Choose least-privilege access at the consent screen.**
   - To see scope enforcement first, choose **Read and change** for **Applications** and **Roles** only (leaving **Webhooks** at **Read**). Calls to `create_webhook` will be refused with `403 insufficient_scope` and logged as a `failure` entry in **Audit logs**.
   - For the full onboarding pass, reconnect and choose **Read and change** for **Applications**, **Roles**, **Webhooks** and **Users**, and **Read** for **Audit logs** and **Organization settings**. Leave every other area at **None**.

3. **Give the agent the checklist.**
   Ask your coding agent to execute `checklist/ONBOARDING_CHECKLIST.md` using `checklist/customer-spec.json`. Review and approve each write tool call (`create_application`, `create_role`, `create_webhook`, `create_user`, `add_user_role`, `send_password_reset`).

4. **Check `.env` and start the sample customer app.**
   Verify that the coding agent wrote `LUMOAUTH_CLIENT_ID`, `LUMOAUTH_CLIENT_SECRET` and `LUMOAUTH_WEBHOOK_SECRET` into `.env` (without printing the secrets in chat), then run:

   ```bash
   npm run verify
   npm run dev
   ```

   Open `http://localhost:3000` to view the verification screen, sign in through the new application, test signed webhook verification (`POST /webhooks/lumoauth`), and follow each step in the **How this works** panel.

5. **Inspect the audit log.**
   Open **Audit logs** in the LumoAuth portal (`https://app.lumoauth.dev/orgs/<org>/portal/audit-logs`) and filter by `mcp.management.tool_call`. To view those entries inside the sample app at `GET /audit`, add a read-only `LUMOAUTH_API_KEY` (`admin:audit:read`, plus `admin:clients:read`, `admin:roles:read`, `admin:webhooks:read` for live resource checks) from `/orgs/<org>/portal/settings/api-keys`.

## Run with Docker Compose

```bash
cp .env.example .env
docker compose --profile preflight run --rm preflight
docker compose up --build
```

## Automated checks

```bash
npm run test:e2e:check   # validates configs, first-run screen, requireAuth and webhook HMAC locally
npm run test:e2e         # runs local checks plus live checks against your sandbox organization
```
