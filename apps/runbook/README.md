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
| `seed/` | Node.js 20+ | Preflight check (`npm run seed`). Creates nothing in LumoAuth, confirms the regional MCP server and empty sandbox organization are ready and prints the consent choices. |
| `e2e/` | Node.js 20+, MCP SDK, Playwright | The checklist with a scripted MCP client and the sample app in a browser (`npm run test:e2e`), or local checks only (`npm run test:e2e:check`). |

## Setup

1. Create an empty sandbox organization in LumoAuth (for example with `lumo dev start` or in the portal).
2. Copy the settings file:

```bash
cp .env.example .env
```

3. Set these values in `.env`:
   - `LUMOAUTH_ORG_ID`: the short name of the organization, and `LUMOAUTH_URL` if you use the EU region.
   - `WEBHOOK_URL`: the public HTTPS address of the webhook receiver, for example `https://<your-tunnel>/webhooks/lumoauth` from a tunnel to port 3000. LumoAuth refuses `localhost` and host names without a public address. Leave it empty to skip the webhook.
   - `SESSION_SECRET`: the output of `openssl rand -hex 32`.
4. Run the preflight check. It creates nothing, confirms that the MCP server and the sandbox answer, and prints the choices for the consent page:

```bash
npm run seed
```

5. Install the packages of the sample customer application:

```bash
npm --prefix sample-app install
```

## Walkthrough

1. **Install the skill and connect the MCP server.**
   Run `sh client-config/install-skill.sh --client claude-code` (or `--client cursor` / `--client vscode`; add `--eu` for the EU region). The script installs the skill in this folder and writes the MCP configuration of that client. Or do it yourself for Claude Code:

   ```bash
   npx skills add lumoauth/agent-skills --skill lumoauth-mcp-management
   claude mcp add --transport http lumoauth https://app.lumoauth.dev/mcp
   ```

   When Claude Code starts in this folder, it asks whether to use the server from `.mcp.json`. Choose **Use this MCP server**. Then run `/mcp` in Claude Code, select `lumoauth`, enter the short name of your sandbox organization and sign in.

   Claude Code also works with a local open model through an Anthropic-compatible server such as Ollama, if the model has a context window of at least 64,000 tokens.

2. **Choose the access on the consent page, under "Choose what this application may do".**
   The page can open with more access selected than you want. Check every area before you click **Authorize**.
   - To see a refusal first, choose **Read and change** for **Applications** and **Roles**, **Read** for **Webhooks**, and **None** for every other area. The agent then gets no `create_webhook` tool. A client that calls it anyway gets the HTTP status `403`, and **Audit logs** shows the call with the status `failure`.
   - For the full checklist, connect again. Choose **Read and change** for **Applications**, **Roles**, **Webhooks** and **Users**, and **Read** for **Audit logs** and **Organization settings**. Choose **None** for every other area.

3. **Give the agent the checklist.**
   Ask your coding agent to carry out `checklist/ONBOARDING_CHECKLIST.md` with `checklist/customer-spec.json`. Review and approve each call that changes something (`create_application`, `create_role`, `create_webhook`, `create_user`, `add_user_role`, `send_password_reset`).

   The address of Dana Patel ends in `example.com`, so nobody receives the password email. To sign in as the first administrator, put an address of your own into `checklist/customer-spec.json` before this step.

4. **Check `.env` and start the sample customer app.**
   The agent writes `LUMOAUTH_CLIENT_ID`, `LUMOAUTH_CLIENT_SECRET` and `LUMOAUTH_WEBHOOK_SECRET` into `.env`. The checklist tells it not to print the secrets in the chat. If a secret appears in the chat anyway, rotate it in the portal. Then run:

   ```bash
   npm run verify
   npm run dev
   ```

   Open `http://localhost:3000` and click **Sign in with LumoAuth**. Use your own account of the organization, and click **Authorize** when LumoAuth asks. Each step appears in the **How this works** panel.

   With `WEBHOOK_URL` set, open **Settings → Integrations → Webhooks** in the portal and choose **Send test event** in the actions menu of the webhook. The delivery appears in the sample app after a page reload. Only the receiver `POST /webhooks/lumoauth` answers through the tunnel. Every other page answers on this computer only.

5. **Inspect the audit log.**
   Open **Audit logs** in the LumoAuth portal (`https://app.lumoauth.dev/orgs/<org>/portal/audit-logs`) and filter by `mcp.management.tool_call`. To see those entries at `GET /audit` in the sample app, create an API key at `/orgs/<org>/portal/settings/api-keys` and set it as `LUMOAUTH_API_KEY`. It needs the scopes `admin:audit:read`, `admin:clients:read`, `admin:roles:read`, `admin:webhooks:read` and `admin:users:read`. `npm run verify` then also checks the created objects.

## Run with Docker Compose

```bash
cp .env.example .env
docker compose --profile preflight run --rm preflight
docker compose up --build
docker compose --profile verify run --rm verify
```

The sample app uses port 3000, because the application in the checklist has the redirect URI `http://localhost:3000/auth/callback`. Run `docker compose up` again after the agent has changed `.env`.

## Automated checks

```bash
npm run test:e2e:check   # checks the files, the first-run page, requireAuth and the webhook signature without an organization

npm install              # for the live walkthrough: an MCP client and a browser
npx playwright install chromium
npm run test:e2e         # runs the whole checklist against your sandbox organization
```

The live walkthrough replaces the coding agent with a script (`e2e/live.mjs`). The script signs in to the MCP server, makes the calls of the checklist, writes `.env`, and then uses the sample app in a browser. **It creates the objects of the checklist in your organization.** A second run creates nothing.

Set `RUNBOOK_ADMIN_EMAIL` and `RUNBOOK_ADMIN_PASSWORD` in the shell to let the script sign in as an administrator of the organization. Without them, a browser window opens and you sign in yourself. No model takes part, so the script does not show how a coding agent reads the checklist.
