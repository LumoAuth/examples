# Minimal agent in Node and Python

One file with no dependencies: register an agent, get a token, call an MCP tool, and ask for a permission.

## What you get

- `agent.mjs` for Node.js 20 and `agent.py` for Python 3.10, with the standard library only. Both do the same.
- `mcp-server.mjs`, a sample MCP server with no packages. It serves RFC 9728 metadata, answers with a `401` challenge, and verifies each token with the public keys of your organization.
- A refund that the agent cannot do by itself. It asks a person, waits for the decision, and uses the approved token for that one invoice.

## Run it

Copy this folder. It needs Node.js 20 or later, and Python 3.10 or later for `agent.py`.

1. In the portal, open **Developer tools**, **API keys**. Create a key with the scopes `admin:agents:read` and `admin:agents:write`.
2. Open **Identity**, **Users**, and create a user who becomes the owner of the agent. The owner of an agent cannot approve its requests, and without this step the owner is you.
3. Copy the settings file, and fill it in. `AGENT_OWNER` is the email address of the user from step 2.

```bash
cp .env.example .env
```

Start the server in one terminal:

```bash
set -a && source .env && set +a
node mcp-server.mjs
```

Run one of the agents in a second terminal:

```bash
set -a && source .env && set +a
node agent.mjs
# or:
python3 agent.py
```

The agent stops at "request: pending". Open **AI Agents**, **Approvals** in the portal. Open the menu **…** at the end of the row, and click **Approve** or **Deny**.

After an approval, the output is:

```text
agent: agt_...
list_invoices without a token: 401 Send a valid token for this server
list_invoices: 200 INV-1001 Northwind Labs 1200, INV-1002 Acme 300
refund_invoice INV-1001: 403 A person must approve this refund
request: pending. Decide in the portal under AI Agents, Approvals.
request: approved
refund_invoice INV-1002: 403 A person must approve this refund
refund_invoice INV-1001: 200 Refunded 1200 to Northwind Labs
task: completed
```

After a denial, or after 5 minutes without a decision, the agent refunds nothing.

## Settings

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMOAUTH_API_KEY` | An API key of your organization (`lmk_…`) with the scopes `admin:agents:read` and `admin:agents:write`. |
| `AGENT_OWNER` | Optional. The email address of the user who owns the agent. The owner cannot approve its requests. Leave it empty when another administrator approves. |
| `MCP_URL` | Optional. The address of the sample MCP server, and the audience of the tokens for it. Default: `http://localhost:8081/mcp`. |

## Files

| File | What it does |
|---|---|
| `mcp-server.mjs` | Sample MCP server that serves RFC 9728 metadata, answers with the `401` challenge, and verifies each token with the keys of your organization. |
| `agent.mjs` | Node.js agent that registers itself once, gets a token, calls the server, and asks a person before a refund. |
| `agent.py` | The same agent in Python, with `urllib` from the standard library. |

## Limits

- Check that your plan includes just-in-time permissions in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).
- The agent gets its tokens with your API key, which keeps the script short. A deployed agent uses credentials of its own: see [An agent gets its first token](../../recipes/agents/first-token/).
- The server verifies the approved token by itself, and does not see when LumoAuth revokes it. For a real refund, ask LumoAuth on every call: see [Accept a just-in-time token in your API](../../recipes/approvals/check-a-jit-token/).
- The server answers `tools/list` and `tools/call` only. An MCP client such as Claude Code needs a complete server: see [FastMCP server](../fastmcp-server/) and [TypeScript MCP server](../typescript-mcp-server/).
