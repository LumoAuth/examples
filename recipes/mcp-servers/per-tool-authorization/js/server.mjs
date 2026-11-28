// An MCP server that asks LumoAuth, for each tool, whether the caller may
// run it.
//
//   node mcp-servers/per-tool-authorization/js/server.mjs
//
// It listens on http://localhost:3002/mcp, the resource URI of the registration.
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { lumoAuth } from '@lumoauth/mcp';
import { z } from 'zod';

// Besides the organization and the server ID, lumoAuth() reads
// LUMOAUTH_MCP_CLIENT_ID and LUMOAUTH_MCP_CLIENT_SECRET: the application of
// the server itself. With them, the policy for each tool is on.
const auth = lumoAuth();
await auth.ready();

const text = (value) => ({ content: [{ type: 'text', text: value }] });

function buildServer() {
  const server = new McpServer({ name: 'invoices', version: '1.0.0' });

  // secureTools() covers every tool of the server. It removes from the list
  // the tools that the caller may not run, and it refuses calls to them.
  // LumoAuth decides. The package keeps a decision for 30 seconds.
  auth.secureTools(server);

  server.registerTool('list_invoices', { description: 'List the invoices.' }, async () =>
    text(JSON.stringify([{ id: 'INV-1001', customer: 'Northwind Labs', amount: 1200 }])),
  );
  server.registerTool(
    'refund',
    { description: 'Refund one invoice.', inputSchema: { invoice_id: z.string() } },
    async ({ invoice_id }) => text(`Refunded ${invoice_id}`),
  );
  server.registerTool(
    'delete_invoice',
    { description: 'Delete one invoice.', inputSchema: { invoice_id: z.string() } },
    async ({ invoice_id }) => text(`Deleted ${invoice_id}`),
  );
  return server;
}

const app = express();
app.use(express.json());
app.use(auth.router());
app.post('/mcp', auth.protect(), async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(Number(process.env.PORT ?? 3002));
