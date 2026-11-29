import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getCaller, lumoAuth } from '@lumoauth/mcp';
import { z } from 'zod';

interface Invoice {
  id: string;
  customer: string;
  amount: number;
  status: 'open' | 'paid';
}

const invoices: Invoice[] = [
  { id: 'INV-1001', customer: 'Northwind Labs', amount: 1200, status: 'open' },
  { id: 'INV-1002', customer: 'Acme', amount: 300, status: 'paid' },
];

// lumoAuth() reads LUMOAUTH_ORG_ID, LUMOAUTH_MCP_SERVER_ID, and optional LUMOAUTH_URL.
const auth = lumoAuth();

function buildServer(): McpServer {
  const server = new McpServer({ name: 'invoices', version: '1.0.0' });

  server.registerTool(
    'whoami',
    { description: 'Return the verified caller from the LumoAuth access token.' },
    async (extra) => {
      // auth.protect() sets req.auth; StreamableHTTPServerTransport passes it as extra.authInfo.
      const caller = getCaller(extra);
      if (!caller) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'No verified caller on extra.authInfo.' }],
        };
      }

      const identity = caller.isDelegated
        ? `agent ${caller.actor} acting for user ${caller.sub}`
        : caller.isAgent
          ? `agent ${caller.agentId}`
          : `user ${caller.sub}`;

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                identity,
                sub: caller.sub,
                clientId: extra.authInfo?.clientId ?? caller.clientId,
                scopes: extra.authInfo?.scopes ?? caller.scopes,
                isAgent: caller.isAgent,
                isDelegated: caller.isDelegated,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'list_invoices',
    {
      description: 'List invoices for the authenticated caller.',
      inputSchema: {
        status: z.enum(['open', 'paid']).optional(),
      },
    },
    async ({ status }, extra) => {
      const caller = getCaller(extra);
      const scopes = extra.authInfo?.scopes ?? [];
      const items = status ? invoices.filter((invoice) => invoice.status === status) : invoices;

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                caller: caller?.sub ?? 'unknown',
                scopes,
                invoices: items,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}

const app = express();
app.use(express.json());

// Serves /.well-known/oauth-protected-resource/... so MCP clients can discover LumoAuth.
app.use(auth.router());

// Replies 401 with a WWW-Authenticate challenge when no valid token is sent.
app.post('/mcp', auth.protect(), async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

async function main(): Promise<void> {
  // Fetch the MCP server registration at startup so a wrong server ID stops immediately.
  await auth.ready();
  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, () => {
    console.log(`MCP server listening on http://localhost:${port}/mcp`);
  });
}

main().catch((error: unknown) => {
  console.error('Failed to start MCP server:', error);
  process.exit(1);
});
