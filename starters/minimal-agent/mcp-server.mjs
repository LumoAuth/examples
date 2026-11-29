// =============================================================================
// starters/minimal-agent/mcp-server.mjs
// -----------------------------------------------------------------------------
// A minimal MCP (Model Context Protocol) server configured for LumoAuth as its
// authorization server. It demonstrates the two things a real MCP server must
// do to participate in LumoAuth agent authorization:
//
//   1. Serve RFC 9728 Protected Resource Metadata at
//      /.well-known/oauth-protected-resource, pointing at the LumoAuth
//      organization as the authorization server.
//   2. Reject unauthenticated tool calls with HTTP 401 and a WWW-Authenticate
//      challenge that tells clients where to get a token (RFC 9728 / RFC 6750).
//
// Zero external dependencies (Node 20+ built-in node:http only).
// Token validation here checks only that a Bearer token is present so the
// sample runs offline. A production MCP server verifies the JWT against
// LumoAuth's JWKS or introspection endpoint.
// =============================================================================

import http from "node:http";

const PORT = Number(process.env.MCP_PORT || 8081);

// The LumoAuth organization that acts as this MCP server's authorization server.
const LUMO_BASE_URL = (process.env.LUMO_BASE_URL || "https://app.lumoauth.dev").replace(/\/+$/, "");
const LUMO_ORG = process.env.LUMO_ORG || "acme-corp";
const LUMO_MCP_SERVER_ID = process.env.LUMO_MCP_SERVER_ID || "mcp_REPLACE_ME";

// The public URI that this MCP server is registered under in LumoAuth (resource_uri).
const RESOURCE_URI = process.env.MCP_RESOURCE_URI || `http://localhost:${PORT}/mcp`;

const AUTH_SERVER = `${LUMO_BASE_URL}/orgs/${LUMO_ORG}/api/v1`;
// LumoAuth's per-server RFC 9728 metadata (the authoritative discovery document).
const LUMO_RESOURCE_METADATA_URL =
  `${AUTH_SERVER}/.well-known/oauth-protected-resource/mcp/${LUMO_MCP_SERVER_ID}`;
// This server's own metadata URL, referenced from the 401 challenge.
const SELF_METADATA_URL = `http://localhost:${PORT}/.well-known/oauth-protected-resource`;

const SCOPES_SUPPORTED = ["invoices:read", "invoices:refund"];

function json(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // --- RFC 9728 Protected Resource Metadata -------------------------------
  if (url.pathname === "/.well-known/oauth-protected-resource" && req.method === "GET") {
    return json(res, 200, {
      resource: RESOURCE_URI,
      authorization_servers: [AUTH_SERVER],
      // Where LumoAuth publishes the authoritative metadata for this resource.
      lumoauth_resource_metadata: LUMO_RESOURCE_METADATA_URL,
      scopes_supported: SCOPES_SUPPORTED,
      bearer_methods_supported: ["header"],
    });
  }

  // --- The MCP endpoint ----------------------------------------------------
  if (url.pathname === "/mcp" && req.method === "POST") {
    const auth = req.headers["authorization"] || "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";

    // Unauthenticated -> RFC 6750 / RFC 9728 challenge pointing at the
    // resource metadata so the client can discover the authorization server.
    if (!bearer) {
      const challenge =
        `Bearer resource_metadata="${SELF_METADATA_URL}", ` +
        `error="invalid_token", ` +
        `error_description="An MCP-scoped bearer token is required"`;
      return json(
        res,
        401,
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "unauthorized: missing bearer token" },
        },
        { "WWW-Authenticate": challenge }
      );
    }

    const rpc = await readBody(req);

    // Minimal MCP method routing (tools/list, tools/call).
    if (rpc.method === "tools/list") {
      return json(res, 200, {
        jsonrpc: "2.0",
        id: rpc.id ?? 1,
        result: {
          tools: [
            { name: "list_invoices", description: "List invoices (scope: invoices:read)" },
            { name: "refund_invoice", description: "Refund an invoice (scope: invoices:refund, JIT)" },
          ],
        },
      });
    }

    if (rpc.method === "tools/call") {
      const tool = rpc.params?.name;

      // Demo-only per-tool check: refund_invoice requires an elevated (JIT)
      // token. We stand in for an elevated token with an X-Elevated header so
      // the sample runs offline; a real server checks the token's scopes.
      if (tool === "refund_invoice" && req.headers["x-elevated"] !== "true") {
        return json(res, 403, {
          jsonrpc: "2.0",
          id: rpc.id ?? 1,
          error: {
            code: -32002,
            message: "insufficient_scope: invoices:refund requires a JIT-elevated token",
          },
        });
      }

      if (tool === "list_invoices") {
        return json(res, 200, {
          jsonrpc: "2.0",
          id: rpc.id ?? 1,
          result: {
            content: [
              {
                type: "text",
                text: "3 invoices for Northwind Labs: #88231 ($120), #88232 ($64), #88240 ($900)",
              },
            ],
          },
        });
      }

      if (tool === "refund_invoice") {
        return json(res, 200, {
          jsonrpc: "2.0",
          id: rpc.id ?? 1,
          result: {
            content: [
              {
                type: "text",
                text: `Refund issued for ${rpc.params?.arguments?.identifier ?? "invoice"}`,
              },
            ],
          },
        });
      }

      return json(res, 400, {
        jsonrpc: "2.0",
        id: rpc.id ?? 1,
        error: { code: -32602, message: `unknown tool: ${tool}` },
      });
    }

    return json(res, 400, {
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: { code: -32601, message: `method not found: ${rpc.method}` },
    });
  }

  return json(res, 404, { error: "not_found" });
});

server.listen(PORT, () => {
  console.log(`[mcp-server] listening on http://localhost:${PORT}`);
  console.log(`[mcp-server] resource_uri:         ${RESOURCE_URI}`);
  console.log(`[mcp-server] protected metadata:   ${SELF_METADATA_URL}`);
  console.log(`[mcp-server] authorization server: ${AUTH_SERVER}`);
  console.log(`[mcp-server] try: curl -s ${SELF_METADATA_URL}`);
});
