# HTTP request collection

The agent, MCP, approval, and audit calls as requests that you can run from an editor, one at a time.

## What you get

- `agent-api.http`, a request file for VS Code REST Client and JetBrains HTTP Client.
- Requests that register an MCP server, read its RFC 9728 metadata, register an agent, and mint short-lived tokens.
- A JSON-RPC call to a tool on a local MCP server using an audience-bound bearer token.
- Just-in-time calls that open a task, submit a permission request, poll for a decision, collect the elevated token, and close the task.
- Queries against the Admin API for the audit log of that agent and for a single entry with its full context.
- `http-client.env.json` with `local`, `us`, and `eu` environments for JetBrains HTTP Client.

## Use it

Open `agent-api.http` in VS Code or a JetBrains IDE.

In VS Code with the REST Client extension, set `@baseUrl`, `@org`, `@adminToken`, and `@mcpUrl` at the top of `agent-api.http`. Run each request from top to bottom, and copy each returned ID or token into the next variable.

In JetBrains HTTP Client, comment out those four `@` lines at the top of `agent-api.http`. Choose `local`, `us`, or `eu` from `http-client.env.json`, and place your real token in an untracked `http-client.private.env.json` file.

To run the tool call to your MCP server in step 4, start a local MCP server on `http://localhost:8081/mcp`. When step 5c returns `pending`, approve or deny the request under **AI Agents → Approvals** in the portal. Then run step 5d to check the status.

## Settings

| Variable | Value |
|---|---|
| `baseUrl` | The address of LumoAuth: `https://app.lumoauth.dev` for US, `https://eu.app.lumoauth.dev` for EU, or `https://localhost:8000` for local development. |
| `org` | The slug of your organization, for example `acme-corp`. |
| `adminToken` | An admin token from `lumo login`. To use an API key of your organization (`lmk_...`) with `admin:agents:write` and `admin:audit:read`, replace `Authorization: Bearer` with `X-API-Key:` on the `/admin/` requests. |
| `mcpUrl` | The address of your MCP server, for example `http://localhost:8081/mcp`. Used as `resource_uri`, `endpoint_url`, and the token audience. |

## Files

| File | What it does |
|---|---|
| `agent-api.http` | HTTP requests that register an MCP server and an agent, mint tokens, call a tool, request just-in-time permissions, and query the audit log. |
| `http-client.env.json` | JetBrains HTTP Client environments for local (`https://localhost:8000`), US (`https://app.lumoauth.dev`), and EU (`https://eu.app.lumoauth.dev`) endpoints. |

## Request order

1. **1 and 1b**: Register the MCP server and read its public RFC 9728 protected resource metadata.
2. **2**: Register an agent with the `invoices:read` capability.
3. **3a and 4**: Mint an audience-bound token for `{{mcpUrl}}` and call the `list_invoices` tool.
4. **5a to 5f**: Mint a token for the LumoAuth API, open a task, request `invoices:refund`, poll for approval, collect the elevated token, and close the task.
5. **6a and 6b**: Query the audit log for that agent and inspect one entry in full detail.

## Notes

- Never put a real token or API key in `http-client.env.json` if you commit this folder. In JetBrains IDEs, store credentials in `http-client.private.env.json`.
- Step 3a passes `"resource": "{{mcpUrl}}"` so that the token is audience-bound to your MCP server. Step 5a omits `"resource"` because the LumoAuth `/jit/*` endpoints accept only an agent token issued for the organization API.
- This collection follows the [AI Agent + MCP in 5 Minutes](https://docs.lumoauth.dev/quickstarts/ai-agent-mcp-5min) quickstart and the [Admin API reference](https://docs.lumoauth.dev/api-reference/).
