# FastMCP server

A FastMCP server protected by LumoAuth with scope checks, a user-only tool and optional policy checks.

## What you get

- An "Invoices" server on FastMCP with `auth=LumoAuthProvider()`, protected resource metadata and local token checks.
- A server-wide `mcp:read` check through `AuthMiddleware(auth=require_scopes("mcp:read"))` that returns a `401` challenge to callers who lack that scope.
- Four tools: `list_invoices`, `whoami` with `current_caller()`, `refund` with `require_scopes("invoices:refund")` and `change_bank_details` with `require_user()`.
- Optional policy checks for each tool through `auth.tool_policy()` when you set `LUMOAUTH_MCP_CLIENT_ID` and `LUMOAUTH_MCP_CLIENT_SECRET`.
- An HTTP server on `127.0.0.1` that reads `PORT` and defaults to `8000` for `http://localhost:8000/mcp`.

## Create it

Copy this folder, then install its packages in a virtual environment with Python 3.10 or later:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
```

Register an MCP server in your LumoAuth organization with `http://localhost:8000/mcp` as its Resource URI. Set `LUMOAUTH_ORG_ID` and `LUMOAUTH_MCP_SERVER_ID` in `.env`, then start the server:

```bash
set -a && source .env && set +a
.venv/bin/python invoices_server.py
```

## Settings

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMOAUTH_MCP_SERVER_ID` | The ID of the registered MCP server (`mcp_...`). Register `http://localhost:8000/mcp` as its Resource URI. |
| `LUMOAUTH_MCP_CLIENT_ID` | Optional. The client ID of the server's machine-to-machine application with scope `mcp:authorize`, used by `auth.tool_policy()`. |
| `LUMOAUTH_MCP_CLIENT_SECRET` | Optional. The client secret of the server's machine-to-machine application, required when `LUMOAUTH_MCP_CLIENT_ID` is set. |
| `PORT` | Optional. The local port for the HTTP transport. Defaults to `8000`. |

## Files

| File | What it does |
|---|---|
| `invoices_server.py` | Runs the Invoices server on FastMCP with `LumoAuthProvider`, scope checks, a user-only tool and optional `tool_policy()`. |
| `requirements.txt` | Lists the published Python packages for `lumoauth-fastmcp` and FastMCP. |
| `.env.example` | Template of the environment variables for your organization, registered server ID and optional policy credentials. |

## Next steps

- [Register an MCP server](../../recipes/mcp-servers/register/) to configure the Resource URI, scopes and DPoP settings.
- [Decide for each tool](../../recipes/mcp-servers/per-tool-authorization/) to turn on `auth.tool_policy()` with LumoAuth relationships.
- [Ask for more scope when a tool needs it](../../recipes/mcp-servers/scope-step-up/) to request an extra scope when a caller runs a tool.
- [Connect Claude Code, Cursor or VS Code](../../recipes/mcp-clients/connect-a-coding-agent/) to sign in and call these tools from a coding agent.
