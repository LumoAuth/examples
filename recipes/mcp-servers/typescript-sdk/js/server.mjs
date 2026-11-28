// An MCP server on the MCP TypeScript SDK and Express that accepts only
// tokens from LumoAuth.
//
//   node mcp-servers/typescript-sdk/js/server.mjs
//
// It listens on http://localhost:3000/mcp, the resource URI of the registration.
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { lumoAuth } from '@lumoauth/mcp';
import { buildServer } from './tools.mjs';

// lumoAuth() reads LUMOAUTH_ORG_ID and LUMOAUTH_MCP_SERVER_ID. ready() reads
// the registration from LumoAuth now, so that a wrong server ID stops the start.
const auth = lumoAuth();
await auth.ready();

const app = express();
app.use(express.json());

// The metadata document that tells a client where LumoAuth is.
app.use(auth.router());

// protect() answers a request without a valid token with the challenge. It
// puts the verified caller on req.auth, and the transport passes it to the tools.
app.post('/mcp', auth.protect({ requiredScopes: ['invoices:read'] }), async (req, res) => {
  const server = buildServer(auth);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(Number(process.env.PORT ?? 3000));
