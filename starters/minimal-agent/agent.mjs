// A small agent: Node 20 and no packages. Start mcp-server.mjs first.
//
//   node agent.mjs
//
//   1. Register the MCP server and the agent      (Admin API, once)
//   2. Get a token for the MCP server             (Admin API)
//   3. Call list_invoices: allowed
//   4. Call refund_invoice: refused, because nobody approved it
//   5. Ask a person for the permission to refund one invoice
//   6. After the approval, call refund_invoice with the approved token

const env = (name, fallback) => {
  const value = process.env[name] || fallback;
  if (!value) {
    console.error(`Set ${name} first. See .env.example.`);
    process.exit(1);
  }
  return value;
};

const LUMOAUTH_URL = env("LUMOAUTH_URL", "https://app.lumoauth.dev").replace(/\/+$/, "");
const API = `${LUMOAUTH_URL}/orgs/${env("LUMOAUTH_ORG_ID")}/api/v1`;
const API_KEY = env("LUMOAUTH_API_KEY");
const MCP_URL = env("MCP_URL", "http://localhost:8081/mcp");
const AGENT_OWNER = process.env.AGENT_OWNER;
const AGENT_NAME = "Invoice assistant";

// One call to the LumoAuth API. Returns the parsed answer.
async function call(method, path, headers, body) {
  const response = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text}`);
  return JSON.parse(text);
}
const admin = (method, path, body) => call(method, path, { "X-API-Key": API_KEY }, body);

// The item of a list that matches, or a new one.
async function ensure(path, matches, create) {
  for (let page = 1; ; page++) {
    const answer = await admin("GET", `${path}?page=${page}&limit=100`);
    const found = answer.data.find(matches);
    if (found) return found;
    if (!answer.pagination?.hasNextPage) return (await admin("POST", path, create)).data;
  }
}

// One tool call on the MCP server.
async function callTool(name, args, token) {
  const response = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const answer = await response.json();
  return `${response.status} ${answer.result?.content[0].text ?? answer.error_description ?? answer.error.message}`;
}

async function main() {
  // 1. The MCP server and the agent. A second run finds both.
  await ensure("/admin/mcp/servers", (s) => s.resource_uri === MCP_URL, {
    name: "Minimal agent server",
    resource_uri: MCP_URL,
    endpoint_url: MCP_URL,
    scopes_supported: ["invoices:read"],
    require_dpop: false, // this agent sends plain bearer tokens
  });
  const { agentId } = await ensure("/admin/agents", (a) => a.name === AGENT_NAME && a.status === "active", {
    name: AGENT_NAME,
    description: "Reads invoices, and asks a person before it refunds one.",
    capabilities: ["invoices:read"],
  });
  // The owner of an agent cannot approve its requests.
  if (AGENT_OWNER) await admin("PATCH", `/admin/agents/${agentId}`, { ownerId: AGENT_OWNER });
  console.log(`agent: ${agentId}`);

  // 2. Two short-lived tokens. One works at the MCP server only. The other one
  //    works at the LumoAuth API, where the agent asks for permissions.
  const token = async (extra) =>
    (await admin("POST", `/admin/agents/${agentId}/token`, { expiresIn: 600, scopes: ["invoices:read"], ...extra }))
      .data.accessToken;
  const mcpToken = await token({ resource: MCP_URL });
  const apiToken = await token();
  const agent = (method, path, body) => call(method, path, { Authorization: `Bearer ${apiToken}` }, body);

  // 3. and 4. What the agent may do by itself.
  console.log(`list_invoices without a token: ${await callTool("list_invoices", {})}`);
  console.log(`list_invoices: ${await callTool("list_invoices", {}, mcpToken)}`);
  console.log(`refund_invoice INV-1001: ${await callTool("refund_invoice", { invoice_id: "INV-1001" }, mcpToken)}`);

  // 5. Ask a person. The permission belongs to a task, and ends with it.
  const { task_id } = await agent("POST", "/jit/task", { name: "Refund invoice INV-1001", type: "finance" });
  try {
    let request = await agent("POST", "/jit/request", {
      task_id,
      authorization_details: {
        type: "mcp_action",
        locations: [MCP_URL],
        actions: ["invoices:refund"],
        identifier: "INV-1001",
      },
      justification: "Northwind Labs asked for a refund of INV-1001.",
      requested_ttl: 300,
    });
    const { request_id } = request;
    console.log(`request: ${request.status}. Decide in the portal under AI Agents, Approvals.`);
    while (request.status === "pending") {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      request = await agent("GET", `/jit/request/${request_id}/status`);
    }
    console.log(`request: ${request.status}`);
    if (request.status !== "approved") return; // denied or expired: no refund

    // 6. The token carries the approved action on the approved invoice.
    const { access_token } = await agent("POST", `/jit/request/${request_id}/token`, {});
    console.log(`refund_invoice INV-1002: ${await callTool("refund_invoice", { invoice_id: "INV-1002" }, access_token)}`);
    console.log(`refund_invoice INV-1001: ${await callTool("refund_invoice", { invoice_id: "INV-1001" }, access_token)}`);
  } finally {
    await agent("POST", `/jit/task/${task_id}/complete`, {});
    console.log("task: completed");
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
