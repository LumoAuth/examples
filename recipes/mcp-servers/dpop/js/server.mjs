// An MCP server that accepts only DPoP-bound tokens. The code has no DPoP
// setting: lumoAuth() reads the switch from the registration.
//
//   node mcp-servers/dpop/js/server.mjs
//
// It listens on http://localhost:3003/mcp, the resource URI of the registration.
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getCaller, lumoAuth } from '@lumoauth/mcp';

const auth = lumoAuth();
const { requireDpop } = await auth.ready();
console.log(`DPoP required: ${requireDpop}`);

const app = express();
app.use(express.json());
app.use(auth.router());

// protect() checks the proof of each request: the method, the address, the
// hash of the token, and that the key of the proof is the key of the token.
app.post('/mcp', auth.protect(), async (req, res) => {
  const server = new McpServer({ name: 'payments', version: '1.0.0' });
  server.registerTool('whoami', { description: 'Say who is calling.' }, async (extra) => {
    const caller = getCaller(extra);
    // dpopJkt is the thumbprint of the key that the token is bound to.
    return { content: [{ type: 'text', text: `${caller.sub}, key ${caller.dpopJkt}` }] };
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(Number(process.env.PORT ?? 3003));
