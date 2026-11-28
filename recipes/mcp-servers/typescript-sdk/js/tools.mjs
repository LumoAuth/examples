// The tools of the Invoices server. Both versions of the server use this file.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { getCaller } from '@lumoauth/mcp';
import { z } from 'zod';

const invoices = [
  { id: 'INV-1001', customer: 'Northwind Labs', amount: 1200 },
  { id: 'INV-1002', customer: 'Acme', amount: 300 },
];

const text = (value) => ({ content: [{ type: 'text', text: value }] });

/** A new server for one request. `auth` is the result of `lumoAuth()`. */
export function buildServer(auth) {
  const server = new McpServer({ name: 'invoices', version: '1.0.0' });

  server.registerTool('whoami', { description: 'Say who is calling.' }, async (extra) => {
    // The caller comes from the verified token, never from an argument.
    const caller = getCaller(extra);
    if (caller.isDelegated) return text(`agent ${caller.actor} for user ${caller.sub}`);
    if (caller.isAgent) return text(`agent ${caller.agentId}`);
    return text(`user ${caller.sub}`);
  });

  server.registerTool('list_invoices', { description: 'List the invoices.' }, async () => text(JSON.stringify(invoices)));

  // guard() refuses the call when the token lacks the scope. The refusal is a
  // tool result with isError, so that the model can read the reason.
  server.registerTool(
    'refund',
    { description: 'Refund one invoice.', inputSchema: { invoiceId: z.string() } },
    auth.guard('refund', async ({ invoiceId }) => text(`Refunded ${invoiceId}`), { scopes: ['invoices:refund'] }),
  );

  return server;
}
