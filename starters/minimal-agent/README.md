# Minimal agent in Node and Python

One file with no dependencies: register an agent, get a token, call an MCP tool, and ask for a permission.

## What you get

- `agent.mjs` for Node 20 and `agent.py` for Python 3.10, using only the standard library of each language.
- `mcp-server.mjs`, a sample MCP server that serves RFC 9728 protected resource metadata and returns a `401` challenge.
- `agent-api.http`, the same Admin API, MCP, and just-in-time calls for VS Code REST Client or JetBrains HTTP Client.

## Run it

Copy `.env.example`, export the required variables in your shell, and start the sample server in one terminal.

```bash
cd starters/minimal-agent
export LUMO_BASE_URL="https://app.lumoauth.dev"
export LUMO_ORG="acme-corp"
node mcp-server.mjs
```

In a second terminal, export your credentials and run the Node script or the Python script.

```bash
cd starters/minimal-agent
export LUMO_BASE_URL="https://app.lumoauth.dev"
export LUMO_ORG="acme-corp"
export LUMO_ADMIN_TOKEN="..."
node agent.mjs
# or:
python3 agent.py
```

The script registers an agent, mints a scoped token, calls `list_invoices`, and prints the `401` challenge. It then attempts `refund_invoice` and creates a just-in-time request for approval. After the run finishes, open **Audit logs** in the LumoAuth portal and filter by the printed `agentId`.

## Settings

| Variable | Value |
|---|---|
| `LUMO_BASE_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_ORG` | Your organization, for example `acme-corp`. |
| `LUMO_ADMIN_TOKEN` | An admin token from `lumo login`, or an API key of your organization (`lmk_...`) with `admin:agents:read` and `admin:agents:write`. |
| `MCP_URL` | The address of the sample MCP server. Defaults to `http://localhost:8081/mcp`. |
| `LUMO_MCP_SERVER_ID` | Optional. The ID of your registered MCP server (`mcp_...`), used in the metadata link that `mcp-server.mjs` serves. |
| `MCP_PORT` | Optional. The local port that `mcp-server.mjs` listens on. Defaults to `8081`. |
| `MCP_RESOURCE_URI` | Optional. The resource URI that `mcp-server.mjs` advertises in its metadata. Defaults to `http://localhost:8081/mcp`. |

## Files

| File | What it does |
|---|---|
| `mcp-server.mjs` | Sample MCP server in Node 20 that serves RFC 9728 protected resource metadata and returns a 401 challenge without a bearer token. |
| `agent.mjs` | Node 20 script that registers an agent, mints a scoped token, calls the sample MCP server, and requests a just-in-time permission. |
| `agent.py` | Python 3.10 equivalent of `agent.mjs`, using only `urllib` from the standard library. |
| `agent-api.http` | HTTP requests for the same Admin API, MCP, and just-in-time calls in VS Code REST Client or JetBrains HTTP Client. |

## Notes

- The sample MCP server checks only that a `Bearer` token is present so that it runs offline. A real MCP server verifies each token against the JWKS or introspection endpoint of LumoAuth.
- The final refund call sends `X-Elevated: true` as an offline stand-in for an elevated token. When a request is pending, a human reviewer approves or denies it under **AI Agents -> Approvals** in the portal.
- This flow follows the [AI Agent + MCP in 5 Minutes](https://docs.lumoauth.dev/quickstarts/ai-agent-mcp-5min) quickstart.
