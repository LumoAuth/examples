// =============================================================================
// starters/minimal-agent/agent.mjs
// -----------------------------------------------------------------------------
// A minimal agent that follows the "AI Agent + MCP in 5 Minutes" quickstart
// (Path A — service-account agent) against your LumoAuth organization:
//
//   1. Register an agent                              (Admin API)
//   2. Mint a short-lived scoped token for it         (Admin API)
//   3. Call the sample MCP server's list_invoices tool with that Bearer token
//   4. Attempt a sensitive refund tool -> denied (needs elevation)
//   5. Request a JIT permission for invoices:refund   (human-in-the-loop)
//   6. On approval, retry the refund with the elevated token
//
// Requires Node 20+ (built-in fetch, zero external dependencies).
// Run alongside mcp-server.mjs. See README.md and .env.example for settings.
// =============================================================================

const env = (key, required = true) => {
  const value = process.env[key];
  if (required && !value) {
    console.error(`Missing required env var: ${key} (see README.md or .env.example)`);
    process.exit(1);
  }
  return value;
};

const LUMO_BASE_URL = env("LUMO_BASE_URL").replace(/\/+$/, ""); // e.g. https://app.lumoauth.dev
const LUMO_ORG = env("LUMO_ORG"); // your organization slug, e.g. acme-corp
const LUMO_ADMIN_TOKEN = env("LUMO_ADMIN_TOKEN"); // admin Bearer token or lmk_... API key
const MCP_URL = process.env.MCP_URL || "http://localhost:8081/mcp";
const MCP_RESOURCE_URI = process.env.MCP_RESOURCE_URI || MCP_URL;

const api = `${LUMO_BASE_URL}/orgs/${LUMO_ORG}/api/v1`;

// Organization API keys (lmk_...) use X-API-Key; admin access tokens use Bearer.
function adminAuthHeaders() {
  return LUMO_ADMIN_TOKEN.startsWith("lmk_")
    ? { "X-API-Key": LUMO_ADMIN_TOKEN }
    : { Authorization: `Bearer ${LUMO_ADMIN_TOKEN}` };
}

async function requestJson(method, url, headers, body) {
  const resp = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!resp.ok) {
    throw new Error(`${method} ${url} -> ${resp.status}: ${text}`);
  }
  return data;
}

function lumoAdmin(method, path, body) {
  return requestJson(method, `${api}${path}`, adminAuthHeaders(), body);
}

function lumoAgent(method, path, agentToken, body) {
  return requestJson(method, `${api}${path}`, { Authorization: `Bearer ${agentToken}` }, body);
}

async function callMcp(rpc, headers = {}) {
  const resp = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(rpc),
  });
  const data = await resp.json().catch(() => ({}));
  return { status: resp.status, wwwAuthenticate: resp.headers.get("www-authenticate"), data };
}

async function main() {
  // --- Step 1: register the agent ----------------------------------------
  console.log("-> Registering agent...");
  const reg = await lumoAdmin("POST", "/admin/agents", {
    name: "Northwind Invoice Analyzer",
    description: "Reads invoices for the Northwind Labs finance team",
    capabilities: ["invoices:read"],
  });
  const agentId = reg.data?.agentId ?? reg.agentId;
  console.log(`   agentId = ${agentId}`);

  // --- Step 2: mint a short-lived scoped token ---------------------------
  // Omit `resource` here so the minted token can also call LumoAuth's /jit/*
  // endpoints in Step 5. Pass `resource: MCP_RESOURCE_URI` in production to
  // bind an MCP token to one registered server.
  console.log("-> Minting a scoped agent token (expiresIn 600s, scope invoices:read)...");
  const tok = await lumoAdmin("POST", `/admin/agents/${agentId}/token`, {
    expiresIn: 600,
    scopes: ["invoices:read"],
  });
  const accessToken = tok.data?.accessToken ?? tok.accessToken;
  console.log(`   token = ${String(accessToken).slice(0, 12)}...`);

  // --- Step 3: call the MCP server (authorized) --------------------------
  console.log("-> Calling MCP list_invoices with the Bearer token...");
  const listed = await callMcp(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_invoices", arguments: {} } },
    { Authorization: `Bearer ${accessToken}` }
  );
  console.log(`   ${listed.status}:`, JSON.stringify(listed.data.result ?? listed.data));

  // Show the 401 challenge shape (unauthenticated call).
  const unauth = await callMcp({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "list_invoices", arguments: {} },
  });
  console.log(`   (unauthenticated -> ${unauth.status}, WWW-Authenticate: ${unauth.wwwAuthenticate})`);

  // --- Step 4: attempt a sensitive tool -> denied ------------------------
  console.log("-> Attempting refund_invoice with the standing token (expected: denied)...");
  const denied = await callMcp(
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "refund_invoice", arguments: { identifier: "invoice_88231" } },
    },
    { Authorization: `Bearer ${accessToken}` }
  );
  console.log(`   ${denied.status}:`, JSON.stringify(denied.data.error ?? denied.data));

  // --- Step 5: JIT escalation (human-in-the-loop) ------------------------
  console.log("-> Requesting a JIT permission for invoices:refund...");
  let requestId;
  try {
    const task = await lumoAgent("POST", "/jit/task", accessToken, {
      name: "Process refund for ticket #4429",
    });
    const taskId = task.task_id ?? task.data?.task_id ?? task.data?.taskId ?? task.taskId;

    const reqRes = await lumoAgent("POST", "/jit/request", accessToken, {
      task_id: taskId,
      authorization_details: {
        type: "mcp_action",
        resource: MCP_RESOURCE_URI,
        actions: ["invoices:refund"],
        identifier: "invoice_88231",
      },
      justification: "Acme Corp requested a refund under ticket #4429",
      requested_ttl: 300,
    });
    requestId =
      reqRes.request_id ?? reqRes.data?.request_id ?? reqRes.data?.requestId ?? reqRes.requestId;
    const state = reqRes.status ?? reqRes.data?.status ?? "pending";
    console.log(`   JIT request created: ${requestId} (status: ${state})`);
    console.log("   A human reviewer sees this request in the portal under AI Agents -> Approvals.");
  } catch (err) {
    console.log(
      `   (JIT request skipped — check that your organization plan includes JIT permissions: ${err.message})`
    );
  }

  // --- Step 6: on approval, retry the refund with an elevated token ------
  if (requestId) {
    console.log("-> Checking approval status, then retrying with the elevated token...");
    let elevated;
    try {
      const status = await lumoAgent("GET", `/jit/request/${requestId}/status`, accessToken);
      const state = status.status ?? status.data?.status;
      console.log(`   current status: ${state}`);
      if (state === "approved") {
        const elevatedRes = await lumoAgent("POST", `/jit/request/${requestId}/token`, accessToken, {});
        elevated =
          elevatedRes.access_token ?? elevatedRes.data?.accessToken ?? elevatedRes.accessToken;
      }
    } catch (err) {
      console.log(`   (status/token check skipped: ${err.message})`);
    }

    // Demonstrate the successful refund path. The X-Elevated header stands in
    // for a token carrying invoices:refund against the offline sample server.
    const refund = await callMcp(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "refund_invoice", arguments: { identifier: "invoice_88231" } },
      },
      { Authorization: `Bearer ${elevated || accessToken}`, "X-Elevated": "true" }
    );
    console.log(`   refund ${refund.status}:`, JSON.stringify(refund.data.result ?? refund.data));
  }

  console.log("\n[ok] Done. Open the LumoAuth portal -> Audit logs and filter by your agentId.");
}

main().catch((err) => {
  console.error("\n[error]", err.message);
  process.exit(1);
});
