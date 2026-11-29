# TypeScript MCP server starter

An Express server on the MCP TypeScript SDK with two tools, protected by LumoAuth.

## What you get

- An Express server in TypeScript that calls `auth.ready()` at start-up to load its registration.
- `auth.router()` at the root to serve protected resource metadata (RFC 9728) and metadata for your authorization server.
- `POST /mcp` behind `auth.protect()`, which verifies access tokens from LumoAuth and sets `req.auth`.
- A `StreamableHTTPServerTransport` connected to an `McpServer` with `whoami` and `list_invoices` tools that read `extra.authInfo`.
- A `.env.example` template for your organization and the ID of your registered MCP server.

## Create it

Register an MCP server in LumoAuth first with `http://localhost:3000/mcp` as its Resource URI. Copy the server ID (`mcp_...`) from the server page in the portal.

From this folder, copy the environment template and install the packages:

```bash
cp .env.example .env
npm install
```

Add your `LUMOAUTH_ORG_ID` and `LUMOAUTH_MCP_SERVER_ID` to `.env`, then start the server:

```bash
npm run dev
```

Send a request without a token to confirm that `auth.protect()` returns `401 Unauthorized` with a `WWW-Authenticate` challenge:

```bash
curl -i -X POST http://localhost:3000/mcp
```

## Settings

`lumoAuth()` reads your organization and the ID of your registered server from the environment. This server verifies tokens locally and holds no client secret.

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMOAUTH_MCP_SERVER_ID` | The ID of the MCP server that you registered in LumoAuth (`mcp_...`). |
| `PORT` | Optional port for the Express server. Defaults to `3000`, which matches `http://localhost:3000/mcp`. |

## Files

| File | What it does |
|---|---|
| `src/server.ts` | Starts Express with `auth.router()`, protects `POST /mcp` with `auth.protect()`, and registers the `whoami` and `list_invoices` tools. |
| `package.json` | Lists the published npm dependencies and the scripts for running and type-checking the server. |
| `tsconfig.json` | Configures strict TypeScript settings and ESM output for Node.js. |
| `.env.example` | Environment template with placeholder values for LumoAuth. |

## Scripts

- `npm run dev` starts the server with `tsx watch` and loads `.env`.
- `npm start` starts the server once with `tsx` and loads `.env`.
- `npm run typecheck` runs `tsc --noEmit`.
- `npm run build` compiles TypeScript output to `dist/`.
