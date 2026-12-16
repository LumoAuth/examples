# FastMCP server

A FastMCP server protected by LumoAuth with scope checks, a user-only tool and optional policy checks.

## What you get

- An "Invoices" server on FastMCP with `auth=LumoAuthProvider()`, protected resource metadata and local token checks.
- A `401` challenge for a request without a valid token, and a check of `mcp:read` for every tool through `AuthMiddleware(auth=require_scopes("mcp:read"))`.
- Four tools: `list_invoices`, `whoami` with `current_caller()`, `refund` with `require_scopes("invoices:refund")` and `change_bank_details` with `require_user()`.
- Optional policy checks for each tool through `auth.tool_policy()` when you set `LUMOAUTH_MCP_CLIENT_ID` and `LUMOAUTH_MCP_CLIENT_SECRET`.
- An HTTP server on `127.0.0.1` that reads `PORT` and defaults to `8000` for `http://localhost:8000/mcp`.

## Create it

### Register the server

1. In the portal, open **AI Agents**, **MCP servers** and click **Register MCP server**. Enter a name, and `http://localhost:8000/mcp` as the **Resource URI**. Keep the other settings, and finish with **Register MCP server**.
2. On the page of the server, click **Edit**, then **Next: Who may connect and how**. Change nothing on the first step.
3. Turn off **Require DPoP sender-constrained tokens**, because most MCP clients send no proofs yet.
4. Under **Scopes**, add `mcp:read` and `invoices:refund`. Enter `mcp:read` under **Basic scopes**.
5. Click **Next: Review & connect**, then **Save changes**. Copy the server id (`mcp_...`) from the page of the server.

### Start the server

Copy this folder, then install its packages in a virtual environment with Python 3.10 or later:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
```

Set `LUMOAUTH_ORG_ID` and `LUMOAUTH_MCP_SERVER_ID` in `.env`, then start the server:

```bash
set -a && source .env && set +a
.venv/bin/python invoices_server.py
```

### Connect a client

Claude Code needs an application for its sign-in. Create one under **Applications**, **New application**, with the type **Single-page or mobile app** and the redirect URI `http://localhost:8765/callback`. In its tab **Configuration**, add `offline_access mcp:read invoices:refund` to the **Allowed scopes**, and save. Then connect with its client ID:

```bash
claude mcp add --transport http --client-id "client_..." --callback-port 8765 invoices http://localhost:8000/mcp
claude mcp login invoices
claude mcp list
```

The login opens the browser. Sign in and approve. The list then shows `invoices` as connected.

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

## Limits

- A caller without `mcp:read` connects, sees no tools, and gets "Insufficient scope" for a call. `refund` is hidden from a caller without `invoices:refund`.
- `change_bank_details` is hidden from an agent. It is open to each person who can sign in.
- `auth.tool_policy()` denies every tool until a grant allows it: see [Decide for each tool](../../recipes/mcp-servers/per-tool-authorization/). Its application needs the scope `mcp:authorize`, and you select that application under **Per-tool authorization** on the server.
- The server accepts connections from this computer only. It reads the registration once, so restart it after a change.

## Next steps

- [Register an MCP server](../../recipes/mcp-servers/register/) to configure the Resource URI, scopes and DPoP settings.
- [Decide for each tool](../../recipes/mcp-servers/per-tool-authorization/) to turn on `auth.tool_policy()` with LumoAuth relationships.
- [Ask for more scope when a tool needs it](../../recipes/mcp-servers/scope-step-up/) to request an extra scope when a caller runs a tool.
- [Connect Claude Code, Cursor or VS Code](../../recipes/mcp-clients/connect-a-coding-agent/) to sign in and call these tools from a coding agent.
