// A small MCP server for the agent of this folder: Node 20 and no packages.
//
//   node mcp-server.mjs
//
// It shows the three things that an MCP server does with LumoAuth:
//
//   1. It serves its metadata (RFC 9728), which names your organization as
//      the authorization server.
//   2. It answers a call without a valid token with 401 and a challenge.
//   3. It verifies each token with the public keys of your organization.
//      A refund also needs a token that a person approved for that invoice.
//
// It answers tools/list and tools/call only. For a server that a real MCP
// client can connect to, start from the FastMCP or the TypeScript starter.

import http from "node:http";
import { createPublicKey, verify } from "node:crypto";

if (!process.env.LUMOAUTH_ORG_ID) {
  console.error("Set LUMOAUTH_ORG_ID first. See .env.example.");
  process.exit(1);
}
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || "https://app.lumoauth.dev").replace(/\/+$/, "");
const ISSUER = `${LUMOAUTH_URL}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// The address of this server. It is also the audience of each token for it.
const RESOURCE = process.env.MCP_URL || "http://localhost:8081/mcp";
const { origin, pathname, port } = new URL(RESOURCE);
const METADATA_PATH = `/.well-known/oauth-protected-resource${pathname}`;

// --- Token check -----------------------------------------------------------

let keys = [];
let keysReadAt = 0;

// The public keys of the organization. An unknown key ID makes the server
// read them again, at most once a minute.
async function keyFor(kid) {
  const find = () => keys.find((key) => key.kid === kid);
  if (!find() && Date.now() - keysReadAt > 60_000) {
    const response = await fetch(`${ISSUER}/.well-known/jwks.json`);
    if (!response.ok) throw new Error(`The key set answered ${response.status}`);
    keys = (await response.json()).keys;
    keysReadAt = Date.now();
  }
  return find();
}

// Returns the claims of a token that your organization signed, or null.
async function readToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url"));
  } catch {
    return null;
  }
  // LumoAuth signs with RS256 by default. Accept no other algorithm here.
  if (header?.alg !== "RS256") return null;
  const key = await keyFor(header.kid);
  if (key?.kty !== "RSA") return null;
  const signed = verify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    createPublicKey({ key, format: "jwk" }),
    Buffer.from(parts[2], "base64url")
  );
  if (!signed || claims.iss !== ISSUER || !(claims.exp > Date.now() / 1000)) return null;
  return { ...claims, typ: String(header.typ ?? "").toLowerCase() };
}

// An access token: issued for this server, with the scope of the tool.
const isAccessToken = (claims) => claims.typ === "at+jwt" && [claims.aud].flat().includes(RESOURCE);
const hasScope = (claims, scope) => (claims.scope ?? "").split(" ").includes(scope);

// A just-in-time token: a person approved this action on this record.
const isApproved = (claims, action, identifier) =>
  claims.jit === true &&
  (claims.permissions?.authorization_details ?? []).some(
    (detail) =>
      detail.type === "mcp_action" &&
      detail.locations?.includes(RESOURCE) &&
      detail.actions?.includes(action) &&
      detail.identifier === identifier
  );

// --- Tools -----------------------------------------------------------------

const invoices = [
  { id: "INV-1001", customer: "Northwind Labs", amount: 1200 },
  { id: "INV-1002", customer: "Acme", amount: 300 },
];
const tools = [
  { name: "list_invoices", description: "List the invoices. Needs the scope invoices:read." },
  { name: "refund_invoice", description: "Refund an invoice. Needs an approval by a person." },
];

// --- HTTP ------------------------------------------------------------------

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function challenge(res, status, error, description, scope) {
  send(res, status, { error, error_description: description }, {
    "WWW-Authenticate":
      `Bearer error="${error}", error_description="${description}", ` +
      `resource_metadata="${origin}${METADATA_PATH}"${scope ? `, scope="${scope}"` : ""}`,
  });
}

async function handle(req, res) {
  if (req.method === "GET" && req.url === METADATA_PATH) {
    return send(res, 200, {
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      scopes_supported: ["invoices:read"],
      bearer_methods_supported: ["header"],
    });
  }
  if (req.url !== pathname) return send(res, 404, { error: "not_found" });
  if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" }, { Allow: "POST" });

  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const claims = token ? await readToken(token) : null;
  if (!claims || !(isAccessToken(claims) || claims.jit === true)) {
    return challenge(res, 401, "invalid_token", "Send a valid token for this server", "invoices:read");
  }

  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 100_000) return send(res, 413, { error: "too_large" }, { Connection: "close" });
  }
  let rpc;
  try {
    rpc = JSON.parse(body);
  } catch {
    return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON" } });
  }
  const answer = (part) => send(res, 200, { jsonrpc: "2.0", id: rpc?.id ?? null, ...part });
  const text = (value) => answer({ result: { content: [{ type: "text", text: value }] } });

  if (rpc?.method === "tools/list") return answer({ result: { tools } });
  if (rpc?.method !== "tools/call") return answer({ error: { code: -32601, message: "Method not found" } });

  const { name, arguments: args = {} } = rpc.params ?? {};
  if (name === "list_invoices") {
    if (!isAccessToken(claims) || !hasScope(claims, "invoices:read")) {
      return challenge(res, 403, "insufficient_scope", "The token lacks invoices:read", "invoices:read");
    }
    return text(invoices.map((i) => `${i.id} ${i.customer} ${i.amount}`).join(", "));
  }
  if (name === "refund_invoice") {
    if (!isApproved(claims, "invoices:refund", args.invoice_id)) {
      return challenge(res, 403, "insufficient_authorization_details", "A person must approve this refund");
    }
    const invoice = invoices.find((i) => i.id === args.invoice_id);
    return text(invoice ? `Refunded ${invoice.amount} to ${invoice.customer}` : "Unknown invoice");
  }
  return answer({ error: { code: -32602, message: "Unknown tool" } });
}

http
  .createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(error.message);
      if (!res.headersSent) send(res, 500, { error: "server_error" });
    });
  })
  // Only this computer can connect.
  .listen(Number(port) || 80, "127.0.0.1", () => {
    console.log(`MCP server: ${RESOURCE}`);
    console.log(`Metadata:   ${origin}${METADATA_PATH}`);
  });
