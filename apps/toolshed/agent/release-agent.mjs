#!/usr/bin/env node
// Toolshed Release Agent (@lumoauth/agent).
//
// Calls the three MCP servers through the gateway and prints each decision:
//   1. The 401 answers and their RFC 9728 metadata (Bearer on Warehouse, DPoP on Issues)
//   2. A DPoP-bound token for Issues, and its refusal as a plain Bearer token
//   3. The tool lists of the Release Agent and the Developer Helper
//   4. The `403 insufficient_scope` answer for `close_issue` with a read-only token
//   5. `delete_project`, which a person must approve for one named project
//   6. The unchanged vendor server behind Envoy and behind `lumoauth secure`
//
// Usage:
//   npm run agent
//   npm run agent:approve                              waits for your answer
//   npm run agent:approve -- --project=proj-analytics-v2

import fs from 'node:fs';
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
const projectId = process.argv.find((arg) => arg.startsWith('--project='))?.slice(10) || 'proj-legacy-billing';
const otherProjectId = projectId === 'proj-checkout' ? 'proj-analytics-v2' : 'proj-checkout';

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

// A new key pair for every run, unless .env names a key.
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

const jitAttempt = await callDeleteProject(projectId);
tracer.record({
  title: `Calling delete_project for ${projectId} without an approval`,
  method: 'POST',
  url: issuesUrl,
  status: 200,
  note: 'The tool is in the list, but it needs a person\'s approval for that exact project_id.',
  detail: jitAttempt.hint ? { allowed: jitAttempt.allowed, hint: jitAttempt.hint } : jitAttempt.text,
  docsHref: 'https://docs.lumoauth.dev/agents/jit',
});

if (requestApproval && !jitAttempt.hint) {
  console.log('\nThere is nothing to approve. Restart the issues-mcp service to get the sample projects back.');
}

if (requestApproval && jitAttempt.hint) {
  const task = await releaseAgent.jit.createTask({ name: `Delete ${projectId}`, type: 'release-ops' });
  console.log(`\nThe agent asks for approval in task ${task.taskId}. Answer in the portal:`);
  console.log(`  ${portalLink('approvals')}`);

  const permission = await releaseAgent.jit.requestPermission(jitAttempt.hint, {
    // The approval page shows this sentence, so it names the project.
    justification: `Delete project ${projectId}, which release v2.14.3 replaced.`,
  });

  if (permission.status === 'approved') {
    const jitToken = await releaseAgent.jit.getToken(permission.request_id);
    // The other project first: the approval must not cover it.
    const otherDelete = await callDeleteProject(otherProjectId, jitToken);
    const approvedDelete = await callDeleteProject(projectId, jitToken);

    tracer.record({
      title: `The approval covers ${projectId} and no other project`,
      method: 'POST',
      url: issuesUrl,
      status: 200,
      note: 'The approval token names one project.',
      claims: inspectSafeJwtClaims(jitToken),
      detail: {
        [projectId]: approvedDelete.allowed ? 'deleted' : 'refused',
        [otherProjectId]: otherDelete.allowed ? 'deleted' : 'refused',
      },
      docsHref: 'https://docs.lumoauth.dev/agents/jit',
    });
  } else {
    tracer.record({
      title: `The approval request ended with status "${permission.status}"`,
      note: `${projectId} was not deleted.`,
      detail: { [projectId]: 'refused' },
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
    // Forged identity headers. Envoy must remove both.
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

// The second way to protect the same server: the `lumoauth secure` proxy.
const proxyRunning = await fetch(new URL('/healthz', vendorProxyUrl)).then((res) => res.ok, () => false);
if (proxyRunning) {
  const proxyTools = await withMcpClient(
    vendorProxyUrl,
    { accessToken: vendorToken.accessToken, signer: vendorSigner },
    async (client) => (await client.listTools()).tools.map((t) => t.name).sort(),
  );
  tracer.record({
    title: 'The lumoauth secure proxy filters the tool list of the unchanged Vendor server',
    method: 'POST',
    url: vendorProxyUrl,
    status: 200,
    note: 'vendor-mcp/server.mjs offers check_sla. The Release Agent has no grant for it.',
    detail: { release_agent: proxyTools },
    docsHref: 'https://docs.lumoauth.dev/mcp/server-implementation',
  });
} else {
  console.log(`\nThe vendor proxy does not answer at ${vendorProxyUrl}, so its check was skipped.`);
}

console.log(`\nCompleted ${tracer.summary().length} traced authorization steps.`);
// The end-to-end test reads the steps from this file.
if (process.env.TRACE_FILE) fs.writeFileSync(process.env.TRACE_FILE, JSON.stringify(tracer.summary(), null, 2));
