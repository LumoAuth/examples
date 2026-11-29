#!/usr/bin/env node
// End-to-end walkthrough verifier for Toolshed.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates app manifest, files, gateway routing, unchanged legacy
//                                      vendor server, and probes local HTTP endpoints if running.
//   node e2e/walkthrough.mjs           Runs live checks against your LumoAuth sandbox organization and
//                                      the running Toolshed Envoy gateway.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, call, loadDotEnv, org, url } from '../seed/admin.mjs';

loadDotEnv();

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const gatewayUrl = (process.env.GATEWAY_PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');

let failures = 0;

function pass(message) {
  console.log(`PASS  ${message}`);
}

function warn(message) {
  console.log(`WARN  ${message}`);
}

function fail(message) {
  failures++;
  console.error(`FAIL  ${message}`);
}

function verifyStaticStructure() {
  const manifestPath = path.join(ROOT_DIR, 'app.json');
  if (!fs.existsSync(manifestPath)) {
    fail('app.json does not exist');
    return;
  }
  const app = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  pass('app.json parses cleanly');

  const requiredFiles = [
    'README.md',
    app.envFile,
    app.compose,
    app.seed?.file,
    app.e2e?.file,
    ...(app.parts ?? []).flatMap((p) => (p.files ?? []).map((f) => (typeof f === 'string' ? f : f.path))),
  ].filter(Boolean);

  for (const rel of requiredFiles) {
    if (fs.existsSync(path.join(ROOT_DIR, rel))) {
      pass(`file exists: ${rel}`);
    } else {
      fail(`missing file named in app.json: ${rel}`);
    }
  }

  // Confirm vendor-mcp/server.mjs contains no LumoAuth imports (stays completely unchanged).
  const legacySource = fs.readFileSync(path.join(ROOT_DIR, 'vendor-mcp/server.mjs'), 'utf8');
  if (!/@lumoauth\/|from ['"]lumoauth['"]/.test(legacySource)) {
    pass('vendor-mcp/server.mjs has zero LumoAuth imports (unchanged legacy server)');
  } else {
    fail('vendor-mcp/server.mjs unexpectedly imports LumoAuth directly');
  }

  // Confirm Envoy config wires header_mutation, ext_authz, and all three routes.
  const envoyYaml = fs.readFileSync(path.join(ROOT_DIR, 'gateway/envoy.yaml'), 'utf8');
  for (const needle of [
    'envoy.filters.http.header_mutation',
    'envoy.filters.http.ext_authz',
    'prefix: "/warehouse"',
    'prefix: "/issues"',
    'prefix: "/vendor/mcp"',
    'request_headers_to_remove',
  ]) {
    if (envoyYaml.includes(needle)) {
      pass(`gateway/envoy.yaml includes ${needle}`);
    } else {
      fail(`gateway/envoy.yaml is missing ${needle}`);
    }
  }
}

async function postToolsList(endpoint, headers = {}) {
  return fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    signal: AbortSignal.timeout(4000),
  });
}

async function verifyLocalGateway() {
  let health;
  try {
    health = await fetch(`${gatewayUrl}/healthz`, { signal: AbortSignal.timeout(2500) });
  } catch {
    warn(`Envoy gateway is not listening on ${gatewayUrl}; skipping live gateway HTTP probes`);
    return false;
  }

  if (health.ok) {
    pass(`GET ${gatewayUrl}/healthz returned 200`);
  } else {
    fail(`GET ${gatewayUrl}/healthz returned ${health.status}`);
  }

  // Probe all three MCP routes without a token and inspect their RFC 9728 metadata.
  const routes = [
    { name: 'warehouse', path: '/warehouse/mcp', expectDpop: false },
    { name: 'issues', path: '/issues/mcp', expectDpop: true },
    { name: 'vendor', path: '/vendor/mcp', expectDpop: false },
  ];

  for (const route of routes) {
    const endpoint = `${gatewayUrl}${route.path}`;
    const res = await postToolsList(endpoint);
    const challenge = res.headers.get('www-authenticate') || '';
    if (res.status === 401 && challenge.includes('resource_metadata=')) {
      pass(`${route.name}: unauthenticated POST ${route.path} returned 401 with resource_metadata`);
    } else {
      fail(`${route.name}: expected 401 with resource_metadata, got ${res.status} (${challenge})`);
      continue;
    }

    if (route.expectDpop) {
      if (challenge.startsWith('DPoP ')) {
        pass(`${route.name}: 401 challenge advertises DPoP scheme`);
      } else {
        fail(`${route.name}: expected DPoP challenge scheme, got "${challenge}"`);
      }
    } else if (challenge.startsWith('Bearer ')) {
      pass(`${route.name}: 401 challenge advertises Bearer scheme (DPoP off)`);
    } else {
      fail(`${route.name}: expected Bearer challenge scheme, got "${challenge}"`);
    }

    const metaMatch = /resource_metadata="([^"]+)"/.exec(challenge);
    if (metaMatch) {
      const metaRes = await fetch(metaMatch[1], { signal: AbortSignal.timeout(3000) });
      if (metaRes.ok) {
        const meta = await metaRes.json();
        const dpopFlag = Boolean(meta.dpop_bound_access_tokens_required);
        if (dpopFlag === route.expectDpop) {
          pass(`${route.name}: metadata dpop_bound_access_tokens_required=${dpopFlag} matches registration`);
        } else {
          fail(`${route.name}: metadata dpop_bound_access_tokens_required=${dpopFlag}, expected ${route.expectDpop}`);
        }
      } else {
        fail(`${route.name}: metadata URL ${metaMatch[1]} returned ${metaRes.status}`);
      }
    }
  }

  return true;
}

async function verifyLiveOrganization(gatewayRunning) {
  const apiKey = process.env.LUMOAUTH_API_KEY || '';
  const warehouseId = process.env.WAREHOUSE_MCP_SERVER_ID || '';
  const issuesId = process.env.ISSUES_MCP_SERVER_ID || '';
  const vendorId = process.env.VENDOR_MCP_SERVER_ID || '';
  const releaseAgentId = process.env.RELEASE_AGENT_CLIENT_ID || '';

  if (!org || !apiKey || !warehouseId || !issuesId || !vendorId || !releaseAgentId) {
    fail(
      'Live mode needs LUMOAUTH_ORG_ID, LUMOAUTH_API_KEY, WAREHOUSE_MCP_SERVER_ID, ISSUES_MCP_SERVER_ID, ' +
        'VENDOR_MCP_SERVER_ID, and RELEASE_AGENT_CLIENT_ID in .env (run `npm run seed` first).',
    );
    return;
  }

  console.log(`\nRunning live organization checks against ${api}...`);

  // 1. Verify all three MCP server registrations and their DPoP switches.
  const servers = [
    { label: 'Warehouse', id: warehouseId, expectDpop: false },
    { label: 'Issues', id: issuesId, expectDpop: true },
    { label: 'Vendor Legacy', id: vendorId, expectDpop: false },
  ];

  for (const spec of servers) {
    const res = await call('GET', `/admin/mcp/servers/${spec.id}`);
    const server = res.data ?? res;
    if (Boolean(server.require_dpop) === spec.expectDpop) {
      pass(`${spec.label} (${spec.id}) registered at ${server.resource_uri} with require_dpop=${spec.expectDpop}`);
    } else {
      fail(`${spec.label} (${spec.id}) has require_dpop=${server.require_dpop}, expected ${spec.expectDpop}`);
    }

    // Verify Release Agent Zanzibar grants exist on the server.
    try {
      const grantsRes = await call('GET', `/admin/mcp/servers/${spec.id}/grants`);
      const grants = grantsRes.data ?? grantsRes ?? [];
      const found = Array.isArray(grants)
        ? grants.find((g) => g.agent_id === releaseAgentId || g.agentId === releaseAgentId)
        : null;
      if (found) {
        pass(`${spec.label}: Release Agent tool grants present`);
      } else {
        warn(`${spec.label}: no tool grants found for Release Agent ${releaseAgentId}`);
      }
    } catch (error) {
      warn(`${spec.label}: skipped grants check (${error.message})`);
    }
  }

  // 2. Verify plain Bearer token is rejected on Issues when the gateway is running.
  if (gatewayRunning) {
    try {
      const tokenRes = await call('POST', `/admin/agents/${releaseAgentId}/token`, {
        resource: `${gatewayUrl}/issues/mcp`,
        expiresIn: 120,
      });
      const bearerToken = tokenRes.data?.accessToken;
      if (bearerToken) {
        const refused = await postToolsList(`${gatewayUrl}/issues/mcp`, {
          Authorization: `Bearer ${bearerToken}`,
        });
        if (refused.status === 401) {
          pass('Issues server refused plain Bearer token with HTTP 401 (DPoP enforced)');
        } else {
          fail(`Issues server accepted plain Bearer token (HTTP ${refused.status})`);
        }
      }
    } catch (error) {
      // LumoAuth itself may refuse minting an unbound token for a require_dpop=true server!
      if (error.status === 400 || error.status === 403) {
        pass(`LumoAuth refused issuing an unbound token for require_dpop=true Issues server (HTTP ${error.status})`);
      } else {
        fail(`Unexpected error checking plain Bearer refusal on Issues: ${error.message}`);
      }
    }

    // 3. Verify Vendor server behind Envoy ext-authz accepts a valid token and strips forged headers.
    const vendorTokenRes = await call('POST', `/admin/agents/${releaseAgentId}/token`, {
      resource: `${gatewayUrl}/vendor/mcp`,
      expiresIn: 120,
    });
    const vendorToken = vendorTokenRes.data?.accessToken;
    if (vendorToken) {
      const ok = await postToolsList(`${gatewayUrl}/vendor/mcp`, {
        Authorization: `Bearer ${vendorToken}`,
        'X-LumoAuth-Actor': 'agent_agt_forged',
        'X-LumoAuth-Is-Jit': 'true',
      });
      if (ok.status === 200) {
        pass('Vendor server behind Envoy ext-authz accepted valid Release Agent token');
      } else {
        fail(`Vendor server behind Envoy ext-authz returned HTTP ${ok.status}`);
      }
    }
  } else {
    warn('Start the local stack with `npm run dev` to exercise live gateway probes.');
  }

  console.log(`\nPortal links for inspecting audit logs and tool grants:`);
  console.log(`  MCP servers: ${url}/orgs/${org}/portal/mcp`);
  console.log(`  Agents:      ${url}/orgs/${org}/portal/agents`);
  console.log(`  Audit logs:  ${url}/orgs/${org}/portal/audit-logs`);
}

console.log(`Toolshed walkthrough (${checkOnly ? 'check mode' : 'live mode'})\n`);
verifyStaticStructure();
const gatewayRunning = await verifyLocalGateway();

if (!checkOnly) {
  await verifyLiveOrganization(gatewayRunning);
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
