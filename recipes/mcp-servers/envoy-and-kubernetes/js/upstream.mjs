// An MCP server that checks no token: it trusts the gateway in front of it.
// It reads who is calling from the headers that the gateway adds. It listens
// on 127.0.0.1 only, so that callers must pass the gateway.
//
//   node mcp-servers/envoy-and-kubernetes/js/upstream.mjs
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const text = (value) => ({ content: [{ type: 'text', text: value }] });

const app = express();
app.use(express.json());
app.get('/healthz', (req, res) => res.send('ok'));
app.post('/mcp', async (req, res) => {
  const server = new McpServer({ name: 'invoices', version: '1.0.0' });
  server.registerTool('whoami', { description: 'Say who is calling.' }, async (extra) => {
    // The gateway sets these headers after it checked the token.
    const headers = extra.requestInfo.headers;
    return text(
      `${headers['x-lumoauth-subject']} (${headers['x-lumoauth-scopes']}), ` +
        `actor ${headers['x-lumoauth-actor'] ?? 'none'}, approval ${headers['x-lumoauth-is-jit'] ?? 'none'}`,
    );
  });
  server.registerTool('list_invoices', { description: 'List the invoices.' }, async () =>
    text('INV-1001 Northwind Labs 1200, INV-1002 Acme 300'),
  );
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(Number(process.env.UPSTREAM_PORT ?? 8000), '127.0.0.1');
