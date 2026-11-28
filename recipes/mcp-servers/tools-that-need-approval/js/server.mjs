// An MCP server on the MCP TypeScript SDK with one tool that needs the
// approval of a person.
//
//   node mcp-servers/tools-that-need-approval/js/server.mjs
//
// It listens on http://localhost:3000/mcp, the resource URI of the registration.
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { InsufficientAuthorizationDetailsError, getCaller, lumoAuth, missingAuthorizationDetails } from '@lumoauth/mcp';
import { z } from 'zod';

// lumoAuth() reads LUMOAUTH_ORG_ID and LUMOAUTH_MCP_SERVER_ID.
const auth = lumoAuth();
await auth.ready();

const text = (value) => ({ content: [{ type: 'text', text: value }] });

function buildServer() {
  const server = new McpServer({ name: 'invoices', version: '1.0.0' });

  server.registerTool('list_invoices', { description: 'List the invoices.' }, async () =>
    text(JSON.stringify([
      { id: 'INV-1001', customer: 'Northwind Labs', amount: 1200 },
      { id: 'INV-1002', customer: 'Acme', amount: 300 },
    ])),
  );

  server.registerTool(
    'refund',
    { description: 'Refund one invoice. Needs an approval for this invoice.', inputSchema: { invoice_id: z.string() } },
    async ({ invoice_id: invoiceId }, extra) => {
      // The caller needs a just-in-time permission for this type, this action
      // and this invoice. Without it, the call fails with
      // insufficient_authorization_details, and the error names the detail to
      // ask for. The check is in the handler, so the tool stays in the list.
      const needed = [{ type: 'payment_initiation', actions: ['refund'], identifier: invoiceId }];
      const missing = missingAuthorizationDetails(needed, getCaller(extra).authorizationDetails);
      if (missing.length > 0) throw new InsufficientAuthorizationDetailsError('refund', missing);
      return text(`Refunded ${invoiceId}`);
    },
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

app.listen(Number(process.env.PORT ?? 3000));
