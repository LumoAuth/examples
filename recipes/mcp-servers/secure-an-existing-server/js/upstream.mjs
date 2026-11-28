// An MCP server over HTTP that checks nothing: the stand-in for a server that
// you cannot change. It listens on 127.0.0.1 only, so that callers must pass
// the proxy.
//
//   node mcp-servers/secure-an-existing-server/js/upstream.mjs
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const invoices = [
  { id: 'INV-1001', customer: 'Northwind Labs', amount: 1200 },
  { id: 'INV-1002', customer: 'Acme', amount: 300 },
];

const app = express();
app.use(express.json());
app.post('/mcp', async (req, res) => {
  // The proxy adds these headers after it verified the token. It removes
  // headers with these names from the request of the client.
  console.log(`upstream: ${req.body.method} from ${req.headers['x-lumoauth-subject']} (${req.headers['x-lumoauth-scopes']})`);

  const server = new McpServer({ name: 'invoices', version: '1.0.0' });
  server.registerTool('list_invoices', { description: 'List the invoices.' }, async () => ({
    content: [{ type: 'text', text: JSON.stringify(invoices) }],
  }));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(Number(process.env.UPSTREAM_PORT ?? 3001), '127.0.0.1');
