# Toolshed

Three internal MCP servers of the fictional company Northwind Labs, behind one address. LumoAuth decides for each caller and each tool.

| Address | Server | What LumoAuth protects |
|---|---|---|
| `http://localhost:8080/warehouse/mcp` | Warehouse: Python, FastMCP, `lumoauth-fastmcp` | Plain Bearer tokens, so coding agents can connect. A person approves `drop_staging_table` for one table. |
| `http://localhost:8080/issues/mcp` | Issues: TypeScript, `@lumoauth/mcp`, Express | DPoP-bound tokens only. Write tools need the scope `issues:write`. A person approves `delete_project` for one project. |
| `http://localhost:8080/vendor/mcp` | Vendor: an unchanged Node.js server | Envoy asks `lumoauth ext-authz` about each request. The check service refuses a body that it cannot read. The server receives verified `X-LumoAuth-*` headers and no token. |

`http://localhost:3003/vendor/mcp` shows a second way to protect the vendor server: the proxy `lumoauth secure`, without Envoy.

## What you need

- Node.js 20 or later, and Docker with Docker Compose.
- A LumoAuth organization and an API key (`lmk_…`) with these scopes: `admin:agents:read`, `admin:agents:write`, `admin:clients:read`, `admin:clients:write`, `admin:users:read`, and `admin:users:write`.
- Fine-grained authorization in your plan. See the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Set up

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/toolshed
cp .env.example .env
```

Set `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, and `LUMOAUTH_API_KEY` in `.env`. Then create the resources:

```bash
npm run seed
```

Copy the printed values into `.env`. Keep the password of Alex Rivera, because the seed prints it once. A second run creates no duplicates.

The seed gives tools to the two agents and to Alex Rivera. Alex may run `run_query` on the Warehouse server and `check_sla` on the Vendor server. The Release Agent may run neither.

Start everything:

```bash
npm run dev
```

## Walkthrough

1. Install the packages of the two command-line clients, and run the Release Agent:

   ```bash
   npm --prefix agent install
   npm run agent
   ```

   It prints each step: the 401 answers, the refused Bearer token, the tool lists, the `403 insufficient_scope` answer, and the headers that the vendor server receives.
2. Compare the tool lists. On the Warehouse server, the Release Agent sees `describe_table`, `list_tables`, and `whoami`. The Developer Helper also sees `run_query` and `drop_staging_table`.
3. Ask for an approval:

   ```bash
   npm run agent:approve
   ```

   Open **AI Agents → Approvals** in the portal and approve the request. The agent deletes `proj-legacy-billing`, and the same approval does not delete `proj-checkout`. Run `npm run agent:approve -- --project=proj-analytics-v2` and deny the request: the project stays.
4. Sign in as Alex Rivera:

   ```bash
   npm run developer
   ```

   The program follows the same steps as a coding agent: 401 answer, metadata, sign-in, consent, and a token for the Warehouse server. It lists the tools of Alex and runs a query. A person without grants sees an empty list.
5. Let the Release Agent act for Alex:

   ```bash
   npm run delegate
   ```

   Sign in as Alex again. The Release Agent exchanges Alex's token for a token for each server. The token names Alex in `sub` and the agent in `act`. The servers ask LumoAuth about the agent, not about Alex, so the agent receives its own tools. `run_query` and `check_sla` are refused, although Alex may run them.

The sample data is in memory. Restart the services to get the deleted project back: `docker compose restart issues-mcp warehouse-mcp`.

An MCP server remembers a decision for 30 seconds. Wait that long after you change a grant.

## Connect a coding agent

The Warehouse server accepts plain Bearer tokens, so a coding agent needs only its address:

```json
{
  "mcpServers": {
    "toolshed-warehouse": {
      "type": "http",
      "url": "http://localhost:8080/warehouse/mcp"
    }
  }
}
```

Sign in with an account that has tool grants, for example Alex Rivera.

## Run it in Kubernetes

`gateway/k8s/gateway.yaml` has all services, and `gateway/envoy.yaml` is the same file that Docker Compose uses. A network policy lets only the gateway reach the vendor server, so your cluster needs a network plugin that enforces network policies.

```bash
docker compose build
grep -E '^(LUMOAUTH_(URL|ORG_ID|MCP_CLIENT_ID|MCP_CLIENT_SECRET)|(WAREHOUSE|ISSUES|VENDOR)_MCP_SERVER_ID)=' .env > k8s.env
kubectl create namespace toolshed
kubectl -n toolshed create secret generic toolshed-lumoauth --from-env-file=k8s.env
kubectl apply -k gateway
kubectl -n toolshed port-forward svc/toolshed-gateway 8080:8080
```

Push the four `toolshed/*` images to a registry that your cluster can read, and change the image names in the manifest.

## Test

```bash
npm run test:e2e:check
```

This command checks the files. The next one runs the whole walkthrough in a browser. It needs the running application and fresh sample data:

```bash
npm install
npx playwright install chromium
APPROVER_EMAIL='you@example.com' APPROVER_PASSWORD='…' DEVELOPER_PASSWORD='…' npm run test:e2e
```

The approver is an administrator of your organization who does not own the agents. `DEVELOPER_PASSWORD` is the password that the seed printed for Alex Rivera.
