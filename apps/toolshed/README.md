# Toolshed

Internal Model Context Protocol (MCP) servers for Northwind Labs behind one LumoAuth authorization layer: three servers built in three styles, fronted by one Envoy gateway, with a per-tool decision for every caller.

## Architecture

All three MCP servers live under one gateway address (`http://localhost:8080`):

| Route | Server | Stack | Authorization behavior |
|---|---|---|---|
| `http://localhost:8080/warehouse/mcp` | **Warehouse** | Python, FastMCP, `lumoauth-fastmcp` | DPoP off (Claude Code and Cursor friendly), Zanzibar per-tool filtering (`auth.tool_policy()`), RFC 9396 JIT approval on `drop_staging_table`. |
| `http://localhost:8080/issues/mcp` | **Issues** | TypeScript, `@modelcontextprotocol/sdk`, `@lumoauth/mcp`, Express | DPoP required (`requireDpop: true`), RFC 6750 `403 insufficient_scope` step-up on writes, Zanzibar per-tool filtering (`auth.secureTools()`), JIT approval on `delete_project`, Token Vault fetch for upstream tracker API. |
| `http://localhost:8080/vendor/mcp` | **Vendor Legacy** | Unchanged Node.js server + `lumoauth ext-authz` & `npx lumoauth secure` | Zero LumoAuth code in `vendor-mcp/server.mjs`. Envoy strips forged `X-LumoAuth-*` headers, checks tokens via `lumoauth ext-authz`, removes `Authorization`, and forwards verified identity headers. Standalone `npx lumoauth secure` also listens on `http://localhost:3003/vendor/mcp`. |

## Prerequisites

- Node.js 20+
- Docker and Docker Compose (or Python 3.12+ and Node.js 20+ to run services locally)
- A LumoAuth sandbox organization with an Admin API key (`lmk_...`) that holds:
  - `admin:agents:read`, `admin:agents:write`
  - `admin:clients:read`, `admin:clients:write`
  - `admin:users:read`, `admin:users:write`
- Check that your plan includes fine-grained authorization in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/toolshed
cp .env.example .env
```

Edit `.env` and set `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, and `LUMOAUTH_API_KEY`. Then seed your organization:

```bash
npm run seed
```

Copy the printed environment variables into `.env`. Running `npm run seed` a second time updates registrations and Zanzibar grants in place without creating duplicates.

Start all three MCP servers, the `lumoauth ext-authz` service, the standalone `lumoauth secure` proxy, and Envoy:

```bash
npm run dev
```

## Connect a coding agent (Claude Code or Cursor)

Because the Warehouse server keeps DPoP off, coding agents connect directly through OAuth 2.1 + PKCE and Client ID Metadata Documents (CIMD):

```json
{
  "mcpServers": {
    "toolshed-warehouse": {
      "url": "http://localhost:8080/warehouse/mcp"
    }
  }
}
```

Grant your own human account access to the Warehouse tools (`list_tables`, `describe_table`, `run_query`, `drop_staging_table`) in the LumoAuth portal under **Zanzibar** (`https://app.lumoauth.dev/orgs/<org>/portal/zanzibar`) so your coding agent sees the full developer tool list.

## Run the Release Agent walkthrough

Install the agent dependencies once and run the structured "How this works" CLI trace:

```bash
npm --prefix agent install
npm run agent
```

To also test interactive human approval on `delete_project`, pass `--request-approval` and approve the pending request in your LumoAuth portal:

```bash
npm run agent:approve
```

## Walkthrough steps

1. **Start everything with Docker Compose** (`npm run dev`) so Envoy listens on `http://localhost:8080`.
2. **Connect a coding agent to the Warehouse server** at `http://localhost:8080/warehouse/mcp` and complete the 401 -> RFC 9728 metadata -> sign-in -> consent flow.
3. **Compare the tool list of the developer and of the Release Agent** using `npm run agent`: the Release Agent sees only `describe_table`, `list_tables`, and `whoami` on Warehouse, while the developer identity also sees `run_query` and `drop_staging_table`.
4. **Call a write tool (`close_issue`) with a read-only token** and inspect the RFC 6750 `403 insufficient_scope` challenge asking for `issues:read issues:write`.
5. **Send a plain Bearer token to the Issues server** (`http://localhost:8080/issues/mcp`) and inspect the `401` refusal requiring a DPoP-bound token and proof.
6. **Verify the unchanged legacy Vendor server** at `http://localhost:8080/vendor/mcp` (Envoy `ext_authz`) and `http://localhost:3003/vendor/mcp` (`npx lumoauth secure`): forged `X-LumoAuth-*` headers are stripped before the legacy server receives the request.

## Automated verification

Run offline static and local endpoint checks:

```bash
npm run test:e2e:check
```

Run live organization and gateway checks after seeding and starting Docker Compose:

```bash
npm run test:e2e
```
