<div align="center">

<a href="https://examples.lumoauth.dev">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://docs.lumoauth.dev/img/lumoauth-logo-horizontal-reversed.svg">
    <img src="https://docs.lumoauth.dev/img/lumoauth-logo-horizontal.svg" alt="LumoAuth" height="36">
  </picture>
</a>

# LumoAuth Examples

**Working code for sign-in, authorization, MCP servers and AI agents with LumoAuth.**<br>
Browse live previews and full walkthroughs at **[examples.lumoauth.dev](https://examples.lumoauth.dev)**.

[![Examples: 248](https://img.shields.io/badge/examples-248-111)](https://examples.lumoauth.dev)
[![Recipes: 140](https://img.shields.io/badge/recipes-140-111)](recipes/)
[![Starters: 28](https://img.shields.io/badge/starters-28-111)](starters/)
[![Apps: 20](https://img.shields.io/badge/apps-20-111)](apps/)
[![Patterns: 26](https://img.shields.io/badge/shadcn%20patterns-26-111)](registry/)

[Catalog site](https://examples.lumoauth.dev) · [Quick start](#quick-start) · [What is inside](#what-is-inside) · [Featured applications](#featured-applications) · [Agent UI patterns](#agent-ui-patterns) · [Run the site](#run-the-site) · [Docs](https://docs.lumoauth.dev)

</div>

---

## What is inside

This repository holds the code and source files for [examples.lumoauth.dev](https://examples.lumoauth.dev). Every snippet on the site is built directly from the runnable folders here.

| Section | Directory | Count | What you get |
|---|---|---:|---|
| **[Recipes](https://examples.lumoauth.dev/recipes/)** | [`recipes/`](recipes/) | 140 | One feature in a few files across Node.js, Python, Go, PHP, Java, C#, `curl` and the `lumo` CLI. Copy a recipe into an app that you already have. |
| **[Starters](https://examples.lumoauth.dev/starters/)** | [`starters/`](starters/) | 28 | A minimal new project with LumoAuth connected for each web framework, API runtime, agent framework and MCP SDK. |
| **[Applications](https://examples.lumoauth.dev/apps/)** | [`apps/`](apps/) | 20 | Complete products that you can clone and run with people, AI agents, MCP servers, approvals and authorization rules. |
| **[Components & patterns](https://examples.lumoauth.dev/components/)** | [`registry/`](registry/) | 60 | 16 pages of React SDK components, 26 shadcn/ui patterns and 18 galleries of hosted pages. |

## Quick start

Need a LumoAuth organization first? [Create one at app.lumoauth.dev](https://app.lumoauth.dev/register?source=examples), or start a short-lived sandbox with `lumo dev start` (see the [sandbox starter](starters/sandbox/)).

```bash
git clone https://github.com/LumoAuth/examples
cd examples
```

### Run a recipe

Every recipe reads your LumoAuth URL, organization slug and credential from environment variables.

```bash
cd recipes
export LUMOAUTH_URL="https://app.lumoauth.dev"     # or https://eu.app.lumoauth.dev
export LUMOAUTH_ORG_ID="acme-corp"
export LUMOAUTH_API_KEY="lmk_..."

npm install                                        # Node.js recipes
node authorization/check-a-permission/setup.mjs    # creates sample data via the Admin API
node authorization/check-a-permission/js/check.mjs
```

See [`recipes/README.md`](recipes/README.md) for Python, Go, PHP, Java, C#, `curl` and `lumo` CLI setup.

### Start a new project from a starter

Each starter in [`starters/`](starters/) is a standalone project with a `.env.example` file and its own README.

```bash
cd starters/nextjs
cp .env.example .env.local
# Fill in LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID
npm install
npm run dev
```

### Run a complete application

Every folder in [`apps/`](apps/) includes a seed script that provisions the applications, agents, roles and policies in your organization, plus a README with step-by-step checks.

```bash
cd apps/invoice-copilot
cp .env.example .env
# Fill in LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY
```

Follow the setup commands in [`apps/invoice-copilot/README.md`](apps/invoice-copilot/README.md).

## Featured applications

Six flagship applications show AI agents end to end: each agent holds its own identity, stays inside its permissions, asks a person before a risky action and writes to the audit log.

| Application | Stack | What it shows |
|---|---|---|
| **[Invoice Copilot](apps/invoice-copilot/)** | Node.js & Python agents, TypeScript MCP server | An agent reads invoices through an MCP server and asks a person for a just-in-time approval before it issues a refund. |
| **[Havendesk](apps/havendesk/)** | Next.js, two FastMCP servers, LangGraph | A support copilot works tickets beside a human agent, acts on behalf of that person and requests approval for large refunds. |
| **[Atlas Ops](apps/atlas-ops/)** | GitHub Actions, Go on Kubernetes, Google ADK, React | Unattended agents triage alerts and roll back deployments without static secrets by proving where they run. |
| **[Concierge](apps/concierge/)** | Next.js, OpenAI Agents SDK, Travel MCP server | A personal assistant books travel and updates a calendar through the person's linked accounts without receiving their credentials. |
| **[Wire Desk](apps/wire-desk/)** | LangGraph (Python), FastAPI | A treasury agent prepares wire transfers that cannot execute until the treasurer approves each transfer on their phone. |
| **[Toolshed](apps/toolshed/)** | FastMCP, TypeScript MCP SDK, Envoy | Internal MCP servers behind one authorization layer, with per-tool and per-caller decisions. |

Browse all 20 applications in [`apps/`](apps/) or on [examples.lumoauth.dev/apps](https://examples.lumoauth.dev/apps/).

## Agent UI patterns

The 26 patterns in [`registry/`](registry/) are built with React, Tailwind CSS and shadcn/ui. Most are for applications where AI agents act for people: approval cards, approval inboxes, traces of tool calls, delegation chains, budgets and kill switches. Others are for account and admin pages: step-up prompts, sessions, members, the audit log and webhook deliveries.

Install any pattern directly into your project with the shadcn CLI:

```bash
npx shadcn@latest add https://examples.lumoauth.dev/r/approval-request.json
```

See [`registry/README.md`](registry/README.md) for the registry layout and preview workflow.

## Languages and frameworks covered

- **SDKs and tools:** TypeScript / JavaScript, Python, Go, PHP, Java, C# (.NET), `curl` and the `lumo` CLI.
- **Web and API frameworks:** Next.js, React, React Router, SvelteKit, Vue, Nuxt, Angular, React Native (Expo), Express, NestJS, Hono, FastAPI, Django, Flask, Go `net/http`, Laravel, Symfony, Spring Boot and ASP.NET Core.
- **Agent and MCP ecosystems:** MCP TypeScript SDK, FastMCP, Claude Code, Cursor, VS Code, LangGraph, OpenAI Agents SDK, CrewAI, Google ADK, Agno, Microsoft Agent Framework, OpenClaw and Hermes.
- **Standards:** OAuth 2.1, OIDC, PKCE, DPoP, PAR, RAR (RFC 9396), Token Exchange (RFC 8693), Resource Indicators (RFC 8707), Protected Resource Metadata (RFC 9728), CIBA, Device Flow, WebAuthn / Passkeys, SAML 2.0, SCIM 2.0, AuthZEN, SSF / CAEP and AAuth.

## Run the site

The source of the catalog website is in [`site/`](site/) and runs on Docusaurus.

```bash
cd site
npm install
npm start          # http://localhost:3200
```

| Command | What it does |
|---|---|
| `npm start` | Starts the local dev server and reloads when pages or taxonomy files change. |
| `npm run check` | Validates every entry, recipe, starter, application and taxonomy reference. |
| `npm run build` | Runs type checks, validates the catalog and builds the static site into `site/build/`. |
| `npm run patterns` | Builds the shadcn registry JSON files under `site/static/r/` and preview styles. |
| `npm run recipes` / `starters` / `apps` | Regenerates the JSON payloads that the site pages import. |
| `npm run outline` | Writes [`OUTLINE.md`](OUTLINE.md) from the front matter of the pages. |
| `npm run new -- <type> <path> "<Title>"` | Creates a new catalog entry from a template. |

See [`AUTHORING.md`](AUTHORING.md) for the catalog schema, writing rules and entry templates.

## Repository layout

```text
examples/
├── recipes/             140 focused recipes across 6 SDKs, curl and lumo CLI
├── starters/            28 minimal starter projects for frameworks, agents and MCP
├── apps/                20 complete multi-service applications with seed scripts
├── registry/            26 shadcn/ui patterns for agents, accounts and admin pages
├── site/                Docusaurus catalog site (examples.lumoauth.dev)
│   ├── catalog/         MDX pages for components, recipes, starters, apps and reference
│   ├── taxonomy/        features, standards, packages, frameworks and sections
│   ├── src/             UI components for the catalog, live SDK previews and theme styles
│   └── scripts/         catalog checks, generators and screenshot capture
├── AUTHORING.md         how to add and write catalog entries
└── OUTLINE.md           generated index of the entire catalog
```

## Links

- **Examples catalog:** [examples.lumoauth.dev](https://examples.lumoauth.dev)
- **Documentation:** [docs.lumoauth.dev](https://docs.lumoauth.dev)
- **Dashboard:** [app.lumoauth.dev](https://app.lumoauth.dev)
- **Agent Skills:** [github.com/LumoAuth/agent-skills](https://github.com/LumoAuth/agent-skills)
- **Discord:** [discord.gg/XK54RVtdJM](https://discord.gg/XK54RVtdJM)
