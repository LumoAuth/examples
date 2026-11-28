// An MCP server where one tool needs a scope that is not in the basic set.
// A call without that scope gets 403 insufficient_scope, so that the client
// can ask the person for it.
//
//   node mcp-servers/scope-step-up/js/server.mjs
//
// It listens on http://localhost:3000/mcp, the resource URI of the registration.
import { serve } from '@hono/node-server';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { lumoAuth } from '@lumoauth/mcp';
import { z } from 'zod';

const auth = lumoAuth();
await auth.ready();

const text = (value) => ({ content: [{ type: 'text', text: value }] });

const handler = createMcpHandler(() => {
  const server = new McpServer({ name: 'invoices', version: '1.0.0' });

  server.registerTool('list_invoices', { description: 'List the invoices.' }, async () =>
    text(JSON.stringify([{ id: 'INV-1001', customer: 'Northwind Labs', amount: 1200 }])),
  );

  // The tool declares the scopes that a call needs: the scope of every
  // request, and its own. When the token lacks one, the SDK answers 403 with
  // WWW-Authenticate: Bearer error="insufficient_scope", and names them all.
  // The client then asks for a token that carries both.
  server.registerTool(
    'refund',
    {
      description: 'Refund one invoice.',
      inputSchema: z.object({ invoiceId: z.string() }),
      scopeChallenge: auth.scopeChallenge('invoices:read', 'invoices:refund'),
    },
    async ({ invoiceId }) => text(`Refunded ${invoiceId}`),
  );

  return server;
});

async function fetchHandler(request) {
  const discovery = await auth.discovery(request);
  if (discovery) return discovery;
  // Every request needs the basic scope. The 401 challenge names it.
  const authInfo = await auth.gate(request, { requiredScopes: ['invoices:read'] });
  if (authInfo instanceof Response) return authInfo;
  return handler.fetch(request, { authInfo });
}

serve({ fetch: fetchHandler, port: Number(process.env.PORT ?? 3000) });
