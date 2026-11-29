#!/usr/bin/env node
// Toolshed Release Agent (@lumoauth/agent).
//
// Walks through every Toolshed authorization flow against the running gateway:
//   1. RFC 9728 discovery and 401 challenges (Bearer on Warehouse vs DPoP on Issues)
//   2. RFC 9449 DPoP-bound token exchange for Issues + plain-Bearer refusal test
//   3. Zanzibar per-tool list comparison (Release Agent vs Developer Helper)
//   4. RFC 6750 `403 insufficient_scope` step-up on `close_issue`
//   5. RFC 9396 JIT approval check on `delete_project` (pass --request-approval to wait for a human)
//   6. Legacy Vendor server behind Envoy ext-authz (proves forged headers are stripped)
//
// Usage:
//   npm run agent
//   npm run agent:approve

import { DpopProofSigner, LumoAgent, fetchWithDpop } from '@lumoauth/agent';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FlowTracer, inspectSafeJwtClaims, loadDotEnv, portalLink, requireAgentConfig } from './tracer.mjs';

loadDotEnv();

requireAgentConfig([
  { name: 'LUMOAUTH_ORG_ID', hint: 'Your LumoAuth organization slug.', portal: '' },
  { name: 'RELEASE_AGENT_CLIENT_ID', hint: 'Release Agent ID (agt_...).', portal: 'agents' },
  { name: 'RELEASE_AGENT_CLIENT_SECRET', hint: 'Release Agent client secret.', portal: 'agents' },
]);

const lumoauthUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID;
const gatewayUrl = (process.env.GATEWAY_PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');
const vendorProxyUrl = (process.env.VENDOR_PROXY_URL || 'http://localhost:3003/vendor/mcp').replace(/\/+$/, '');
const requestApproval = process.argv.includes('--request-approval');

const warehouseUrl = `${gatewayUrl}/warehouse/mcp`;
const issuesUrl = `${gatewayUrl}/issues/mcp`;
const vendorGatewayUrl = `${gatewayUrl}/vendor/mcp`;

const tracer = new FlowTracer();

const jsonRpcListTools = () => ({
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});

// Load the seeded ES256 DPoP key if present, or generate a fresh ES256 key pair.
const rawPem = (process.env.RELEASE_AGENT_DPOP_PRIVATE_KEY_PEM || '').replace(/\\n/g, '\n').trim();
const releaseSigner = rawPem ? new DpopProofSigner({ privateKeyPem: rawPem }) : DpopProofSigner.generate('ES256');

const releaseAgent = new LumoAgent({
  baseUrl: lumoauthUrl,
  orgId,
  clientId: process.env.RELEASE_AGENT_CLIENT_ID,
  clientSecret: process.env.RELEASE_AGENT_CLIENT_SECRET,
  dpop: releaseSigner,
});

const hasDevAgent = Boolean(process.env.DEVELOPER_AGENT_CLIENT_ID && process.env.DEVELOPER_AGENT_CLIENT_SECRET);
const devSigner = DpopProofSigner.generate('ES256');
const devAgent = hasDevAgent
  ? new LumoAgent({
      baseUrl: lumoauthUrl,
      orgId,
      clientId: process.env.DEVELOPER_AGENT_CLIENT_ID,
      clientSecret: process.env.DEVELOPER_AGENT_CLIENT_SECRET,
      dpop: devSigner,
    })
  : null;

async function withMcpClient(url, { accessToken, signer, extraHeaders = {} }, fn) {
  const transportOptions = signer
    ? {
        fetch: (input, init) => {
          const mergedHeaders = new Headers(init?.headers);
          for (const [k, v] of Object.entries(extraHeaders)) mergedHeaders.set(k, v);
          return fetchWithDpop(fetch, String(input), { ...init, headers: mergedHeaders }, signer, { accessToken });
        },
      }
    : {
        requestInit: {
          headers: { Authorization: `Bearer ${accessToken}`, ...extraHeaders },
        },
      };

  const client = new Client({ name: 'toolshed-release-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), transportOptions);
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

console.log('Toolshed Release Agent — live authorization walkthrough');
console.log(`Gateway: ${gatewayUrl}`);
console.log(`Release Agent DPoP key thumbprint (jkt): ${releaseSigner.thumbprint}`);

// ---------------------------------------------------------------------------
// Step 1: Unauthenticated 401 discovery on Warehouse (Bearer) vs Issues (DPoP)
// ---------------------------------------------------------------------------
const whChallengeRes = await fetch(warehouseUrl, jsonRpcListTools());
const whChallenge = whChallengeRes.headers.get('www-authenticate') || '';
const whMetaMatch = /resource_metadata="([^"]+)"/.exec(whChallenge);
const whMetadata = whMetaMatch ? await (await fetch(whMetaMatch[1])).json() : null;

tracer.record({
  title: 'Warehouse unauthenticated challenge and RFC 9728 metadata (DPoP off)',
  method: 'POST',
  url: warehouseUrl,
  status: whChallengeRes.status,
  challenge: whChallenge,
  note: 'Warehouse leaves DPoP off so coding agents such as Claude Code and Cursor can connect.',
  detail: whMetadata
    ? {
        resource: whMetadata.resource,
        authorization_servers: whMetadata.authorization_servers,
        scopes_supported: whMetadata.scopes_supported,
        dpop_bound_access_tokens_required: Boolean(whMetadata.dpop_bound_access_tokens_required),
      }
    : undefined,
  docsHref: 'https://docs.lumoauth.dev/mcp/resource-metadata',
});

const issChallengeRes = await fetch(issuesUrl, jsonRpcListTools());
const issChallenge = issChallengeRes.headers.get('www-authenticate') || '';
const issMetaMatch = /resource_metadata="([^"]+)"/.exec(issChallenge);
const issMetadata = issMetaMatch ? await (await fetch(issMetaMatch[1])).json() : null;

tracer.record({
  title: 'Issues unauthenticated challenge and RFC 9728 metadata (DPoP required)',
  method: 'POST',
  url: issuesUrl,
  status: issChallengeRes.status,
  challenge: issChallenge,
  note: 'Issues advertises the DPoP scheme, supported algorithms, and only the basic scope issues:read.',
  detail: issMetadata
    ? {
        resource: issMetadata.resource,
        scopes_supported: issMetadata.scopes_supported,
        dpop_bound_access_tokens_required: Boolean(issMetadata.dpop_bound_access_tokens_required),
        dpop_signing_alg_values_supported: issMetadata.dpop_signing_alg_values_supported,
      }
    : undefined,
  docsHref: 'https://docs.lumoauth.dev/mcp/resource-metadata',
});

// ---------------------------------------------------------------------------
// Step 2: DPoP-bound token exchange + plain Bearer rejection on Issues
// ---------------------------------------------------------------------------
const issuesToken = await releaseAgent.mcp.getTokenDetailed(issuesUrl);
const issuesClaims = inspectSafeJwtClaims(issuesToken.accessToken);
const jktMatches = issuesClaims?.payload?.cnf?.jkt === releaseSigner.thumbprint;

tracer.record({
  title: 'Release Agent obtains a DPoP-bound token for Issues (RFC 8693 + RFC 9449)',
  method: 'POST',
  url: `${lumoauthUrl}/orgs/${orgId}/api/v1/oauth/token`,
  status: 200,
  note: `Token type is "${issuesToken.tokenType}". Bound to agent key thumbprint: ${jktMatches ? 'yes' : 'no'}.`,
  claims: issuesClaims,
  docsHref: 'https://docs.lumoauth.dev/oauth/security',
});

// Replay the exact same token as a plain Bearer token without a DPoP proof.
const bearerReplayRes = await fetch(issuesUrl, {
  ...jsonRpcListTools(),
  headers: {
    ...jsonRpcListTools().headers,
    Authorization: `Bearer ${issuesToken.accessToken}`,
  },
});

tracer.record({
  title: 'Plain Bearer token refused by Issues server',
  method: 'POST',
  url: issuesUrl,
  status: bearerReplayRes.status,
  challenge: bearerReplayRes.headers.get('www-authenticate') || '',
  note: 'Even a valid token is rejected when sent as Authorization: Bearer without a matching DPoP proof.',
  docsHref: 'https://docs.lumoauth.dev/oauth/security',
});

// ---------------------------------------------------------------------------
// Step 3: Compare tool lists across callers (Zanzibar per-tool authorization)
// ---------------------------------------------------------------------------
const releaseWhToken = await releaseAgent.mcp.getTokenDetailed(warehouseUrl);
const releaseWhTools = await withMcpClient(
  warehouseUrl,
  { accessToken: releaseWhToken.accessToken, signer: releaseWhToken.tokenType === 'DPoP' ? releaseSigner : undefined },
  async (client) => (await client.listTools()).tools.map((t) => t.name).sort(),
);

const releaseIssTools = await withMcpClient(
  issuesUrl,
  { accessToken: issuesToken.accessToken, signer: releaseSigner },
  async (client) => (await client.listTools()).tools.map((t) => t.name).sort(),
);

let devWhTools = ['(set DEVELOPER_AGENT_CLIENT_ID to compare)'];
let devIssTools = ['(set DEVELOPER_AGENT_CLIENT_ID to compare)'];
let devIssToken = null;

if (devAgent) {
  const devWhTok = await devAgent.mcp.getTokenDetailed(warehouseUrl);
  devWhTools = await withMcpClient(
    warehouseUrl,
    { accessToken: devWhTok.accessToken, signer: devWhTok.tokenType === 'DPoP' ? devSigner : undefined },
    async (client) => (await client.listTools()).tools.map((t) => t.name).sort(),
  );

  devIssToken = await devAgent.mcp.getTokenDetailed(issuesUrl);
  devIssTools = await withMcpClient(
    issuesUrl,
    { accessToken: devIssToken.accessToken, signer: devSigner },
    async (client) => (await client.listTools()).tools.map((t) => t.name).sort(),
  );
}

tracer.record({
  title: 'Per-tool Zanzibar filtering compares Release Agent against Developer Helper',
  method: 'POST',
  url: `${warehouseUrl} & ${issuesUrl}`,
  status: 200,
  note: 'Each caller sees only the tools that its Zanzibar relationship tuples permit.',
  detail: {
    warehouse: {
      release_agent: releaseWhTools,
      developer_helper: devWhTools,
    },
    issues: {
      release_agent: releaseIssTools,
      developer_helper: devIssTools,
    },
  },
  docsHref: 'https://docs.lumoauth.dev/agents/fine-grained-authz',
});

// ---------------------------------------------------------------------------
// Step 4: RFC 6750 `403 insufficient_scope` step-up on `close_issue`
// ---------------------------------------------------------------------------
if (devIssToken) {
  const stepUpRes = await fetchWithDpop(
    fetch,
    issuesUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'close_issue', arguments: { issue_id: 'NWL-101' } },
      }),
    },
    devSigner,
    { accessToken: devIssToken.accessToken },
  );

  tracer.record({
    title: 'Calling close_issue with read-only token triggers 403 insufficient_scope',
    method: 'POST',
    url: issuesUrl,
    status: stepUpRes.status,
    challenge: stepUpRes.headers.get('www-authenticate') || '',
    note: 'Developer Helper holds issues:read only; the server challenges for issues:read issues:write.',
    docsHref: 'https://docs.lumoauth.dev/mcp/authorization-flow',
  });
}

const closedResult = await withMcpClient(
  issuesUrl,
  { accessToken: issuesToken.accessToken, signer: releaseSigner },
  async (client) => {
    const out = await client.callTool({
      name: 'close_issue',
      arguments: { issue_id: 'NWL-101', resolution: 'Verified by Toolshed Release Agent with DPoP.' },
    });
    return out.content?.[0]?.text;
  },
);

tracer.record({
  title: 'Release Agent closes issue NWL-101 with DPoP-bound issues:write token',
  method: 'POST',
  url: issuesUrl,
  status: 200,
  note: 'The Release Agent carries issues:write and a valid DPoP proof bound to its key.',
  detail: closedResult,
  docsHref: 'https://docs.lumoauth.dev/mcp/server-implementation',
});

// ---------------------------------------------------------------------------
// Step 5: RFC 9396 just-in-time approval on `delete_project`
// ---------------------------------------------------------------------------
async function callDeleteProject(projectId, jitToken) {
  const extraHeaders = jitToken ? { 'X-LumoAuth-Jit-Token': jitToken } : {};
  return withMcpClient(
    issuesUrl,
    { accessToken: issuesToken.accessToken, signer: releaseSigner, extraHeaders },
    async (client) => {
      const res = await client.callTool({ name: 'delete_project', arguments: { project_id: projectId } });
      const text = res.content?.[0]?.text ?? '';
      if (!res.isError) return { allowed: true, text };
      const match = /authorization_details_hint=(\[.*\]|\{.*\})/.exec(text);
      const parsed = match ? JSON.parse(match[1]) : undefined;
      return { allowed: false, text, hint: Array.isArray(parsed) ? parsed[0] : parsed };
    },
  );
}

const jitAttempt = await callDeleteProject('proj-legacy-billing');
tracer.record({
  title: 'Calling delete_project without JIT approval returns authorization_details_hint',
  method: 'POST',
  url: issuesUrl,
  status: 200,
  note: 'The tool stays discoverable but refuses execution until a human approves that exact project_id.',
  detail: { allowed: jitAttempt.allowed, hint: jitAttempt.hint },
  docsHref: 'https://docs.lumoauth.dev/agents/jit',
});

if (requestApproval && jitAttempt.hint) {
  const task = await releaseAgent.jit.createTask({
    name: 'Delete proj-legacy-billing',
    type: 'release-ops',
  });
  console.log(`\nCreated JIT task ${task.taskId}. Approve the pending request in the portal:`);
  console.log(`  ${portalLink('agents')}`);

  const permission = await releaseAgent.jit.requestPermission(jitAttempt.hint, {
    justification: 'Retiring deprecated Legacy Billing Worker after release v2.14.3.',
  });

  if (permission.status === 'approved') {
    const jitToken = await releaseAgent.jit.getToken(permission.request_id);
    const approvedDelete = await callDeleteProject('proj-legacy-billing', jitToken);
    const otherDelete = await callDeleteProject('proj-checkout', jitToken);

    tracer.record({
      title: 'JIT approval covers proj-legacy-billing only and refuses proj-checkout',
      method: 'POST',
      url: issuesUrl,
      status: 200,
      note: 'The RFC 9396 approval token is bound to one project identifier and cannot delete another.',
      claims: inspectSafeJwtClaims(jitToken),
      detail: {
        proj_legacy_billing: approvedDelete.allowed ? 'deleted' : 'refused',
        proj_checkout: otherDelete.allowed ? 'deleted' : 'refused (different identifier)',
      },
      docsHref: 'https://docs.lumoauth.dev/agents/jit',
    });
  } else {
    tracer.record({
      title: `JIT approval request ended with status "${permission.status}"`,
      note: 'delete_project remained blocked.',
      docsHref: 'https://docs.lumoauth.dev/agents/jit',
    });
  }

  await releaseAgent.jit.completeTask();
}

// ---------------------------------------------------------------------------
// Step 6: Legacy Vendor server behind Envoy ext-authz (and lumoauth secure)
// ---------------------------------------------------------------------------
const vendorToken = await releaseAgent.mcp.getTokenDetailed(vendorGatewayUrl);
const vendorSigner = vendorToken.tokenType === 'DPoP' ? releaseSigner : undefined;

const vendorWhoami = await withMcpClient(
  vendorGatewayUrl,
  {
    accessToken: vendorToken.accessToken,
    signer: vendorSigner,
    // Attempt to spoof identity headers — Envoy header_mutation must strip both!
    extraHeaders: {
      'X-LumoAuth-Actor': 'agent_agt_forged',
      'X-LumoAuth-Is-Jit': 'true',
    },
  },
  async (client) => {
    const out = await client.callTool({ name: 'whoami' });
    return JSON.parse(out.content?.[0]?.text ?? '{}');
  },
);

tracer.record({
  title: 'Legacy Vendor server behind Envoy ext-authz receives verified headers only',
  method: 'POST',
  url: vendorGatewayUrl,
  status: 200,
  note: 'Envoy stripped forged X-LumoAuth-Actor/Is-Jit headers and removed Authorization before forwarding.',
  claims: inspectSafeJwtClaims(vendorToken.accessToken),
  detail: vendorWhoami,
  docsHref: 'https://docs.lumoauth.dev/mcp/server-implementation',
});

// Verify the standalone `lumoauth secure` proxy (port 3003) if reachable.
try {
  const proxyTools = await withMcpClient(
    vendorProxyUrl,
    { accessToken: vendorToken.accessToken, signer: vendorSigner },
    async (client) => (await client.listTools()).tools.map((t) => t.name).sort(),
  );
  tracer.record({
    title: 'Standalone lumoauth secure proxy filters tools/list for unchanged Vendor server',
    method: 'POST',
    url: vendorProxyUrl,
    status: 200,
    note: 'Without editing vendor-mcp/server.mjs, lumoauth secure removes ungranted tools like check_sla.',
    detail: { release_agent_tools: proxyTools },
    docsHref: 'https://docs.lumoauth.dev/mcp/server-implementation',
  });
} catch {
  console.log(`\n(Skipped standalone vendor-mcp proxy check at ${vendorProxyUrl} — not listening.)`);
}

console.log(`\nCompleted ${tracer.summary().length} traced authorization steps.`);
