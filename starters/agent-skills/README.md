# LumoAuth Agent Skills starter

Install 45 LumoAuth skills into your project so that Claude Code, Cursor, Codex or GitHub Copilot can add LumoAuth with exact SDK APIs.

## What you get

- One skill for each framework: Next.js, React, Vue, Angular, React Native, Express, FastAPI, Go, Spring Boot, ASP.NET Core, Laravel and Symfony.
- Skills for features: AI agent identity, push approval, MCP servers, enterprise SSO, SCIM provisioning, webhooks, RBAC, ABAC, ReBAC and migrations.
- A skill for the LumoAuth MCP server (`lumoauth-mcp-management`) so that your coding agent can manage your organization directly.
- `install.sh` to install the skills and verify that `lumoauth-*/SKILL.md` files are present on disk.
- `prompts.md` with ready-to-paste prompts for Claude Code, Cursor, Codex and GitHub Copilot.

## Quick start

Install all 45 skills into your project:

```bash
npx skills add lumoauth/agent-skills --skill '*'
```

The command asks for your coding agents and for a confirmation. Without `--skill '*'`, it also shows a list from which you select the skills. Add `-y` to answer no questions.

The skills land in `.agents/skills`, where Cursor, Codex and GitHub Copilot read them, and in `.claude/skills` for Claude Code.

Or run the install script in this folder to install and verify them:

```bash
sh install.sh
```

You can pass flags to `install.sh` to limit what gets installed:

```bash
sh install.sh -y                        # every skill, without questions
sh install.sh --skill lumoauth-nextjs   # one skill
sh install.sh -g                        # all projects under your home directory
sh install.sh -a claude-code            # Claude Code only
sh install.sh --verify-only             # check skills that are already installed
```

In Claude Code, you can also install the skills and the LumoAuth MCP server together as one plugin:

```text
/plugin install lumoauth --marketplace lumoauth/agent-skills
```

Then open your coding agent and paste a prompt from `prompts.md`, such as:

```text
Add LumoAuth sign-in to this Next.js app
```

Your coding agent reads `.env` files in your project first and asks you for any organization slug, region or client ID that is missing.

## Settings

The skills need no environment variables before you install them. When you ask for a change, the agent reads existing `.env` files in your project and asks you for any value that is missing.

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | Optional. The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. Skills ask for your region when this is not set. |
| `LUMOAUTH_ORG_ID` | Optional. Your organization slug, for example `acme-corp`. Skills read existing `.env` files first and ask when this is missing. |

## Files

| File | What it does |
|---|---|
| `install.sh` | Shell script in POSIX `sh` that runs `npx skills add lumoauth/agent-skills` and verifies the installed `lumoauth-*` skills. |
| `prompts.md` | Ready-to-paste prompts for Claude Code, Cursor, Codex and GitHub Copilot across LumoAuth framework and feature skills. |

## Next steps

- Connect the LumoAuth MCP server so that your coding agent can create applications, roles and AI agents directly: https://docs.lumoauth.dev/mcp-server
- Browse all 45 skills in the source repository: https://github.com/LumoAuth/agent-skills
- Review the full list of SDKs and packages: https://docs.lumoauth.dev/developer/sdks
