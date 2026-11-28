// An agent calls a tool that needs approval, asks a person, and calls again.
//
//   node mcp-servers/tools-that-need-approval/js/agent.mjs
//
// Start the server first, in another terminal. The program waits until a
// person approves the request in the portal.
import { LumoAgent } from '@lumoauth/agent';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3000/mcp';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

// The normal token of the agent for this MCP server.
const mcpToken = await agent.mcp.getToken(mcpUrl);

/** Calls the tool. Returns the result, or the detail that the server asks for. */
async function refund(invoiceId, jitToken) {
  const headers = { Authorization: `Bearer ${mcpToken}` };
  // The approval travels in its own header, next to the normal token.
  if (jitToken) headers['X-LumoAuth-Jit-Token'] = jitToken;
  const client = new Client({ name: 'refund-desk-agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers } }));
  try {
    const result = await client.callTool({ name: 'refund', arguments: { invoice_id: invoiceId } });
    const message = result.content[0].text;
    if (!result.isError) return { result: message };
    // The error text ends with the detail that the server asks for.
    // The hint is one object, or a list with one object in older package versions.
    const hint = /authorization_details_hint=(\[.*\]|\{.*\})/.exec(message);
    const parsed = hint ? JSON.parse(hint[1]) : undefined;
    return { needed: Array.isArray(parsed) ? parsed[0] : parsed };
  } finally {
    await client.close();
  }
}

// 0. Without a token, the server answers 401 and says where its metadata is.
const answer = await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
console.log(`no token: ${answer.status} ${answer.headers.get('www-authenticate')}`);

// 1. With the normal token, the server names the approval that it needs.
const { needed } = await refund('INV-1001');
console.log(`refund INV-1001: needs approval for ${JSON.stringify(needed)}`);

// 2. The agent asks for exactly that detail, for one task. A refund is
//    outside its capabilities, so the call waits for a person.
const task = await agent.jit.createTask({ name: 'Refund invoice INV-1001', type: 'finance' });
console.log(`task: ${task.taskId}`);
console.log('request: waiting for a person');
const request = await agent.jit.requestPermission(needed, {
  justification: 'Northwind Labs was charged twice for INV-1001.',
});
console.log(`request: ${request.status}`);

if (request.status === 'approved') {
  const jitToken = await agent.jit.getToken(request.request_id);

  // 3. The same call, now with the approval.
  const first = await refund('INV-1001', jitToken);
  console.log(`refund INV-1001: ${first.result ?? `refused, needs ${JSON.stringify(first.needed)}`}`);

  // 4. The approval names one invoice. It does not cover another.
  const second = await refund('INV-1002', jitToken);
  console.log(`refund INV-1002: ${second.result ?? `refused, needs ${JSON.stringify(second.needed)}`}`);
}

// The end of the task ends the permission: LumoAuth revokes the token.
await agent.jit.completeTask();
console.log('task: completed');
