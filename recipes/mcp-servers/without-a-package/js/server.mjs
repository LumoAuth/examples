// An MCP server with no LumoAuth package: Node's HTTP server and the JWT
// library jose. It serves the metadata, answers with the 401 challenge,
// verifies each token and checks the scope of each tool.
//
//   node mcp-servers/without-a-package/js/server.mjs
//
// It listens on http://localhost:3000/mcp, the resource URI of the registration.
import http from 'node:http';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const lumoauthUrl = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
const issuer = `${lumoauthUrl}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

const getJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
};

// 1. LumoAuth publishes the metadata of the registration. This server serves
//    the same document at its own address, where MCP clients look for it.
const metadata = await getJson(`${issuer}/.well-known/oauth-protected-resource/mcp/${process.env.LUMOAUTH_MCP_SERVER_ID}`);
const resource = new URL(metadata.resource);
const metadataPath = `/.well-known/oauth-protected-resource${resource.pathname}`;
const metadataUrl = `${resource.origin}${metadataPath}`;

// The issuer's own metadata names the key set. Never build that path yourself.
const { origin, pathname } = new URL(issuer);
const server = await getJson(`${origin}/.well-known/oauth-authorization-server${pathname}`);
if (server.issuer !== issuer) throw new Error(`The metadata names the issuer ${server.issuer}, not ${issuer}.`);
const keys = createRemoteJWKSet(new URL(server.jwks_uri));

const invoices = [
  { id: 'INV-1001', customer: 'Northwind Labs', amount: 1200 },
  { id: 'INV-1002', customer: 'Acme', amount: 300 },
];
const tools = {
  list_invoices: { scope: 'invoices:read', run: () => invoices.map((i) => `${i.id} ${i.customer} ${i.amount}`).join(', ') },
  refund: { scope: 'invoices:refund', run: (args) => `Refunded ${args.invoice_id}` },
};

// Scopes compare exactly. LumoAuth adds one rule: a granted scope that ends
// in ":*" covers the scopes under it.
const covered = (needed, granted) =>
  granted.some((g) => g === needed || (g.endsWith(':*') && g !== ':*' && needed.startsWith(g.slice(0, -1))));

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

// 2. A request without a valid token gets 401, with the address of the metadata.
function challenge(res, status, error, description, scope) {
  const parts = [];
  if (error) parts.push(`error="${error}"`);
  if (description) parts.push(`error_description="${description}"`);
  parts.push(`resource_metadata="${metadataUrl}"`);
  parts.push(`scope="${scope ?? metadata.scopes_supported.join(' ')}"`);
  send(res, status, { error: error ?? 'invalid_request' }, { 'WWW-Authenticate': `Bearer ${parts.join(', ')}` });
}

// 3. The token check: signature from the key set, type, issuer, audience, expiry.
async function verify(token) {
  const { payload } = await jwtVerify(token, keys, { issuer, audience: metadata.resource, typ: 'at+jwt' });
  return payload;
}

http
  .createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === metadataPath) return send(res, 200, metadata);
    if (req.url !== resource.pathname) return send(res, 404, { error: 'not_found' });
    if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
    // A browser page of another site must not reach a server on your machine.
    if (req.headers.origin && req.headers.origin !== resource.origin) return send(res, 403, { error: 'origin_not_allowed' });

    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!bearer) return challenge(res, 401);
    let claims;
    try {
      claims = await verify(bearer);
    } catch {
      return challenge(res, 401, 'invalid_token', 'the token is not valid for this server');
    }

    let body = '';
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body);
    if (message.id === undefined) return send(res, 202);
    const reply = (result) => send(res, 200, { jsonrpc: '2.0', id: message.id, result });

    if (message.method === 'initialize') {
      return reply({
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'invoices', version: '1.0.0' },
      });
    }
    if (message.method === 'tools/list') {
      return reply({
        tools: Object.keys(tools).map((name) => ({
          name,
          inputSchema: name === 'refund'
            ? { type: 'object', properties: { invoice_id: { type: 'string' } }, required: ['invoice_id'] }
            : { type: 'object', properties: {} },
        })),
      });
    }
    if (message.method === 'tools/call') {
      const tool = tools[message.params.name];
      if (!tool) return send(res, 200, { jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'Unknown tool' } });
      // 4. The scope of the tool. A valid token without it gets 403, which
      //    names the scope, so that the client can ask the person for it.
      const granted = (claims.scope ?? '').split(' ');
      if (!covered(tool.scope, granted)) return challenge(res, 403, 'insufficient_scope', undefined, tool.scope);
      return reply({ content: [{ type: 'text', text: tool.run(message.params.arguments ?? {}) }] });
    }
    send(res, 200, { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
  })
  .listen(Number(process.env.PORT ?? 3000));
