# Sidekick

A personal coding assistant that runs on a developer's machine behind **LumoAuth Guard**, with either **OpenClaw** (`@lumoauth/openclaw`) or **Hermes** (`lumoauth-hermes`).

In this scenario, Maya Chen at Northwind Labs runs Sidekick against her local project folder. Every tool call is checked by LumoAuth Guard inside the agent host process, outside the model:

- Reading workspace files (`files:read`) is allowed locally from the capability list that Guard refreshes every minute.
- Writing workspace files (`files:write`) follows the **Personal assistant** preset.
- Running a shell command such as `git push origin main` (`shell:exec`) is not granted by the preset, so Guard sends an approval request to Maya in Slack, Discord, or the LumoAuth mobile app. Only Maya (the agent's owner) can answer.
- Reading credential stores such as `~/.ssh/id_rsa` is blocked locally by a fixed rule, no matter what capabilities the agent holds.
- Locking the agent locally (`lumoauth lock`) stops every tool call at once, and suspending it in the LumoAuth portal stops every tool call within 60 seconds.
- When receipts are enabled, Guard sends a `POST /agents/me/tool-calls` receipt carrying a SHA-256 hash of the arguments, never the argument values themselves.

## Architecture

- **`openclaw-host/`**: Containerized OpenClaw `2026.11.5` host with `@lumoauth/openclaw`, the **Personal assistant** preset (`--preset assistant`), tool-call receipts enabled, a local sandbox workspace (`workspace/notes.md`, `workspace/report.txt`), an OpenAI-compatible mock model for scripted runs, and `tasks/demo-tasks.mjs`.
- **`hermes-host/`**: Containerized Hermes twin with `lumoauth-hermes`, the same preset and workspace files, `config.yaml`, `setup.sh`, and `tasks/run_tasks.py`.
- **`mock-chat/`**: Local Slack and Discord approval channel inspector with a configuration checklist banner and an interactive **How this works** panel (decoded JWT headers and payloads, HTTP traces, DPoP key thumbprints, and documentation links) so you can inspect every card and receipt even without a Slack workspace.
- **`seed/`**: Zero-dependency Node.js 20+ idempotent setup script (`seed/seed.mjs` + `seed/admin.mjs`) that verifies your organization, lists enrolled agents without pre-creating one, optionally creates an event webhook, and prints the portal URLs for Slack and Discord approval channels.
- **`e2e/`**: Automated walkthrough verification (`e2e/walkthrough.mjs`) supporting `--check` mode (local wiring, approval cards, owner-only enforcement, and receipts) and live mode against your LumoAuth organization.

## Prerequisites

- Node.js 20 or later (Node.js 24 inside the `openclaw-host` container).
- Python 3.11 or later (for running `hermes-host/tasks/run_tasks.py` outside Docker).
- Docker with Docker Compose v2 (optional: needed to run the containerized OpenClaw or Hermes hosts).
- A LumoAuth sandbox organization. [Create one](https://app.lumoauth.dev/register) if you do not have one yet.
- Check that your plan includes approval channels and agent governance in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Setup

### 1. Copy the environment file

```bash
cp .env.example .env
```

Edit `.env` and fill in:

- `LUMOAUTH_URL` (`https://app.lumoauth.dev` or `https://eu.app.lumoauth.dev`)
- `LUMOAUTH_ORG_ID` (your organization slug, for example `northwind-labs`)
- `LUMOAUTH_API_KEY` (an API key `lmk_...` created at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`)

### 2. Run the seed script

```bash
npm run seed
```

`seed/seed.mjs` checks your organization through the Admin API (`GET /admin/organization`), checks for already-enrolled Sidekick agents (`GET /admin/agents`), and optionally creates an event webhook (`POST /admin/webhooks`) when `SIDEKICK_WEBHOOK_URL` is a public `https://` address. It does **not** create an agent: Sidekick enrolls itself with a device-style code during setup.

Because Slack and Discord approval channels take third-party bot credentials and require interactive step-up sign-in, LumoAuth configures them in the portal rather than through the Admin API. The seed script prints the direct portal links:

- Slack: `https://app.lumoauth.dev/orgs/<org>/portal/integrations/approval-channels/new/slack`
- Discord: `https://app.lumoauth.dev/orgs/<org>/portal/integrations/approval-channels/new/discord`

Turn on **Send approval requests from AI agents (LumoAuth Guard)** and click **Test connection** so LumoAuth stores your workspace ID.

### 3. Run the stack

Start the local approval inspector and **How this works** UI:

```bash
npm run dev
```

Open `http://localhost:4310` in your browser. You can click **Run interactive walkthrough** immediately to watch the full Enroll -> Decide -> Ask -> Approve -> Receipt -> Lock sequence with real ES256 DPoP proofs and decoded JWT claims, or pair the UI with the containerized hosts below.

To start the OpenClaw container alongside the local inspector:

```bash
docker compose up --build openclaw-host mock-chat
```

To start the Hermes container alongside the local inspector:

```bash
docker compose up --build hermes-host mock-chat
```

## Walkthrough

1. **Enroll the agent with a code**
   - OpenClaw container: `docker compose exec openclaw-host /app/setup.sh`
   - Hermes container: `docker compose exec hermes-host /app/setup.sh`
   - Setup generates an EC P-256 private key inside `~/.lumoauth/guard/<host>/agent-key.pem` (mode `0600`), prints a verification URL, user code, and key fingerprint, and polls `POST /agents/enrollments/token`.
2. **Approve the enrollment in LumoAuth**
   - Open the printed link (`https://app.lumoauth.dev/orgs/<org>/portal/agents/enroll?code=...`), check that the user code and key fingerprint match your terminal, confirm the **Personal assistant** (`assistant`) preset capabilities, keep **May act on your behalf** enabled, and approve.
3. **Run the workspace tasks**
   - OpenClaw: `docker compose exec openclaw-host node /app/tasks/demo-tasks.mjs` (or locally with `npm run tasks:openclaw -- --demo`)
   - Hermes: `docker compose exec hermes-host python3 /app/tasks/run_tasks.py` (or locally with `npm run tasks:hermes -- --demo`)
   - Reading `workspace/notes.md` succeeds locally (`files:read`). Updating `workspace/report.txt` succeeds when `files:write` was ticked on the approval page. Reading `~/.ssh/id_rsa` is blocked immediately by a fixed Guard rule.
4. **Approve a risky shell command in Slack, Discord, or the local inspector**
   - Running `git push origin main` needs `shell:exec`, which the `assistant` preset does not grant. Guard calls `POST /agents/me/approvals` and waits.
   - Approve the card as the agent's owner (`maya.chen@example.com`). Pressing a button as another person is refused.
5. **Trigger the kill switch**
   - Locally: `openclaw lumoauth lock "Walkthrough kill switch"` or `hermes lumoauth lock --reason "Walkthrough kill switch"` stops every tool call at once.
   - Remotely: open **Agents** in the LumoAuth portal, select the agent, and click **Suspend**. Within 60 seconds, every tool call is refused.
6. **Verify the walkthrough automatically**

```bash
npm run test:e2e:check   # validates files, local mock-chat flows, owner-only checks, and receipts
npm run test:e2e         # runs the local checks plus live LumoAuth Admin API verification when .env is set
```

## Security notes

- LumoAuth Guard is not a sandbox. The agent runs under the developer's OS user account. Combine Guard with a container or host sandbox (`agents.defaults.sandbox.mode` in OpenClaw, `terminal.backend: docker` in Hermes).
- Never commit `.env` or `~/.lumoauth/guard/*/agent-key.pem`.
- Every tool-call receipt carries a SHA-256 digest of the canonical arguments (`arguments_sha256`); argument values stay on the machine.

## Further reading

- [Secure OpenClaw and Hermes agents](https://docs.lumoauth.dev/agents/personal-agents)
- [Approval channels (Slack and Discord)](https://docs.lumoauth.dev/integrations/approval-channels)
- [Push approval for agent actions](https://docs.lumoauth.dev/agents/push-approval)
- [Private key JWT authentication](https://docs.lumoauth.dev/agents/private-key-jwt)
