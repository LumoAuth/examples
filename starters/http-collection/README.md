# HTTP request collection

The agent, MCP, approval, and audit calls as requests that you can run from an editor, one at a time.

## What you get

- `agent-api.http`, a request file for VS Code REST Client and JetBrains HTTP Client.
- Requests that register an MCP server, read its RFC 9728 metadata, register an agent, and mint short-lived tokens.
- A JSON-RPC call to a tool on a local MCP server using an audience-bound bearer token.
- Just-in-time calls that open a task, submit a permission request, poll for a decision, collect the elevated token, and close the task.
- Queries against the Admin API for the audit log of that agent and for a single entry with its full context.
- `http-client.env.json` with the environments `us` and `eu` for JetBrains HTTP Client.

## Use it

In the portal, open **Developer tools**, **API keys**, and create a key with the scopes `admin:agents:write` and `admin:audit:read`. Then open **Identity**, **Users**, and create a user who becomes the owner of the agent. The owner of an agent cannot approve its requests, and the owner is you until step 2b.

**VS Code with the REST Client extension**: set the first five variables at the top of `agent-api.http`.

**JetBrains HTTP Client**: comment out those five lines, and select the environment `us` or `eu` from `http-client.env.json`. Put your real key into `http-client.private.env.json`, which Git ignores in this folder:

```json
{ "us": { "apiKey": "lmk_..." } }
```

Run the requests from top to bottom. Copy each returned ID or token into its variable at the top of the file, as the comment of the request says.

Step 4 calls a tool, so it needs an MCP server at `http://localhost:8081/mcp`. Start `mcp-server.mjs` of the [minimal agent](../minimal-agent/), with `LUMOAUTH_URL` and `LUMOAUTH_ORG_ID` set.

After step 5c, open **AI Agents**, **Approvals** in the portal within 5 minutes. Open the menu **…** at the end of the row, and click **Approve** or **Deny**. Then run step 5d to read the decision. After a denial, step 5e answers `403`.

## Settings

| Variable | Value |
|---|---|
| `baseUrl` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `org` | Your organization, for example `acme-corp`. |
| `apiKey` | An API key of your organization (`lmk_…`) with the scopes `admin:agents:write` and `admin:audit:read`. |
| `mcpUrl` | The address of your MCP server, for example `http://localhost:8081/mcp`. It is the Resource URI of the registration and the audience of the token. |
| `agentOwner` | The email address of the user who becomes the owner of the agent. The owner cannot approve its requests. |

## Files

| File | What it does |
|---|---|
| `agent-api.http` | HTTP requests that register an MCP server and an agent, mint tokens, call a tool, request just-in-time permissions, and query the audit log. |
| `http-client.env.json` | Environments of the JetBrains HTTP Client for the US region and the EU region. |

## Request order

1. **1 and 1b**: Register the MCP server and read its public RFC 9728 protected resource metadata.
2. **2 and 2b**: Register an agent with the capability `invoices:read`, and give it an owner.
3. **3a and 4**: Mint an audience-bound token for `{{mcpUrl}}` and call the `list_invoices` tool.
4. **5a to 5f**: Mint a token for the LumoAuth API, open a task, request `invoices:refund`, poll for approval, collect the elevated token, and close the task.
5. **6a and 6b**: Query the audit log for that agent and inspect one entry in full detail.

## Limits

- Step 1 works once for each address. A second run answers `409`, because the server is registered already.
- Check that your plan includes just-in-time permissions in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Notes

- Never put a real token or API key in `http-client.env.json` if you commit this folder. In JetBrains IDEs, store credentials in `http-client.private.env.json`.
- Step 3a passes `"resource": "{{mcpUrl}}"` so that the token is audience-bound to your MCP server. Step 5a omits `"resource"` because the LumoAuth `/jit/*` endpoints accept only an agent token issued for the organization API.
- This collection follows the [AI Agent + MCP in 5 Minutes](https://docs.lumoauth.dev/quickstarts/ai-agent-mcp-5min) quickstart and the [Admin API reference](https://docs.lumoauth.dev/api-reference/).
