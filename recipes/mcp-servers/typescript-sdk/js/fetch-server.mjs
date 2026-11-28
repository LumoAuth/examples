// The same server as a fetch handler: a function from Request to Response.
// Hono, Bun, Deno and Cloudflare-style runtimes take such a function.
//
//   node mcp-servers/typescript-sdk/js/fetch-server.mjs
//
// It listens on http://localhost:3000/mcp, the resource URI of the registration.
import { serve } from '@hono/node-server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { lumoAuth } from '@lumoauth/mcp';
import { buildServer } from './tools.mjs';

const auth = lumoAuth();
await auth.ready();

async function handler(request) {
  // discovery() answers a request for the metadata document.
  const discovery = await auth.discovery(request);
  if (discovery) return discovery;

  // gate() returns the verified caller, or the Response with the challenge.
  const authInfo = await auth.gate(request, { requiredScopes: ['invoices:read'] });
  if (authInfo instanceof Response) return authInfo;

  const server = buildServer(auth);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await server.connect(transport);
  return transport.handleRequest(request, { authInfo });
}

// On Node.js, this adapter serves a fetch handler. Bun and Deno need none.
serve({ fetch: handler, port: Number(process.env.PORT ?? 3000) });
