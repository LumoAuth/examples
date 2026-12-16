#!/usr/bin/env node
// Invoice Copilot agent (Node.js) — runs all six LumoAuth flows against the
// local Invoices MCP server and prints a structured "How this works" trace:
//
//   1. First call     — unauthenticated POST -> 401 + RFC 9728 metadata discovery
//   2. Token          — client-credentials auth + RFC 8707 MCP token exchange
//   3. Read           — list_invoices and get_invoice with the scoped Bearer token
//   4. Refund refused — Ask API preflight denial + MCP server RFC 9396 JIT hint
//   5. Approval       — JIT task + permission request + polling until approved
//   6. Refund         — approved refund_invoice, single-invoice isolation check,
//                       task completion, refusal of the revoked token, and audit
//                       log lookup
//
// Run:
//   npm run agent          (from examples/apps/invoice-copilot)
//   node src/run.mjs       (from examples/apps/invoice-copilot/agent-js)
//   node src/run.mjs --check
import { LumoAgent } from '@lumoauth/agent';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FlowTracer, checkAgentConfig, isConfigured, loadDotEnv, portalUrl } from './trace.mjs';

loadDotEnv();

const CHECK_ONLY = process.argv.includes('--check');
const JSON_MODE = process.argv.includes('--json');

const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = (process.env.LUMOAUTH_ORG_ID || '').trim();
const MCP_URL = (process.env.MCP_URL || 'http://localhost:3101/mcp').replace(/\/+$/, '');
const TARGET_INVOICE_ID = (process.env.INVOICE_ID || 'INV-88231').trim();
const AGENT_NAME = 'Invoice Copilot';
const OTHER_INVOICE_ID = TARGET_INVOICE_ID === 'INV-88232' ? 'INV-88231' : 'INV-88232';

/** Fetches Protected Resource Metadata, handling Docker network host overrides. */
async function fetchProtectedResourceMetadata(metadataUrl, fallbackMcpUrl) {
  try {
    const resp = await fetch(metadataUrl, { headers: { Accept: 'application/json' } });
    if (resp.ok) return { url: metadataUrl, status: resp.status, body: await resp.json() };
  } catch {
    // Inside Docker Compose, MCP_URL may use http://mcp:3101/mcp while
    // resource_metadata advertises http://localhost:3101/.well-known/...
  }
  const parsedMeta = new URL(metadataUrl);
  const rewritten = new URL(parsedMeta.pathname + parsedMeta.search, fallbackMcpUrl).toString();
  const resp = await fetch(rewritten, { headers: { Accept: 'application/json' } });
  if (!resp.ok) {
    throw new Error(`Protected resource metadata fetch failed (${resp.status}) at ${rewritten}`);
  }
  return { url: rewritten, status: resp.status, body: await resp.json() };
}

/** Opens a short-lived MCP client session carrying the given request headers. */
async function withMcpClient(mcpUrl, headers, callback) {
  const client = new Client({ name: 'invoice-copilot', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers },
  });
  await client.connect(transport);
  try {
    return await callback(client);
  } finally {
    await client.close();
  }
}

/** Extracts the RFC 9396 authorization_details_hint object from a refused tool error. */
function parseAuthorizationDetailsHint(text) {
  const match = /authorization_details_hint=(\[.*\]|\{.*\})/.exec(text);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return Array.isArray(parsed) ? parsed[0] : parsed;
  } catch {
    return null;
  }
}

async function runCheckMode() {
  const missing = checkAgentConfig();
  console.log('Invoice Copilot (Node.js agent) — configuration check\n');
  console.log(`  LUMOAUTH_URL:        ${LUMOAUTH_URL}`);
  console.log(`  LUMOAUTH_ORG_ID:     ${LUMOAUTH_ORG_ID || '(missing)'}`);
  console.log(`  AGENT_CLIENT_ID:     ${isConfigured(process.env.AGENT_CLIENT_ID) ? process.env.AGENT_CLIENT_ID : '(missing)'}`);
  console.log(`  AGENT_CLIENT_SECRET: ${isConfigured(process.env.AGENT_CLIENT_SECRET) ? '(set)' : '(missing)'}`);
  console.log(`  MCP_URL:             ${MCP_URL}`);
  console.log(`  INVOICE_ID:          ${TARGET_INVOICE_ID}`);
  if (missing.length > 0) {
    console.error('\nMissing required settings:');
    for (const item of missing) {
      console.error(`  - ${item.name}: ${item.help}`);
    }
    process.exit(1);
  }
  console.log('\nAll required settings are present. Run `npm run agent` with the MCP server running.');
}

async function main() {
  if (CHECK_ONLY) {
    await runCheckMode();
    return;
  }

  const missing = checkAgentConfig();
  if (missing.length > 0) {
    console.error('Invoice Copilot cannot start because required settings are missing:\n');
    for (const item of missing) {
      console.error(`  - Missing ${item.name}`);
      console.error(`    ${item.help}`);
    }
    console.error('\nCopy .env.example to .env, run `npm run seed`, and start the agent again.');
    process.exit(1);
  }

  const runStartedAt = new Date().toISOString();
  const tracer = new FlowTracer({
    title: 'How this works — Invoice Copilot (Node.js)',
    json: JSON_MODE,
  });

  // ── Flow 1: First call (401 challenge + RFC 9728 discovery) ─────────
  const unauthResp = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });

  const wwwAuthenticate = unauthResp.headers.get('www-authenticate') || '';
  const metadataMatch = /resource_metadata="([^"]+)"/.exec(wwwAuthenticate);
  if (unauthResp.status !== 401 || !metadataMatch) {
    tracer.record({
      id: 'first-call',
      title: 'The agent calls the MCP server without a token',
      state: 'failed',
      request: { method: 'POST', url: MCP_URL },
      status: unauthResp.status,
      error: `Expected HTTP 401 with resource_metadata challenge, got ${unauthResp.status} (${wwwAuthenticate})`,
      docsHref: 'https://docs.lumoauth.dev/mcp/resource-metadata',
    });
    process.exit(1);
  }

  const metadataUrl = metadataMatch[1];
  tracer.record({
    id: 'first-call',
    title: 'The agent calls the MCP server without a token',
    state: 'done',
    request: { method: 'POST', url: MCP_URL },
    status: unauthResp.status,
    note: `The MCP server answered 401 and pointed to its RFC 9728 protected resource metadata (${metadataUrl}).`,
    data: { wwwAuthenticate },
    docsHref: 'https://docs.lumoauth.dev/mcp/resource-metadata',
  });

  const meta = await fetchProtectedResourceMetadata(metadataUrl, MCP_URL);
  const resourceUri = meta.body.resource;
  tracer.record({
    id: 'discover-metadata',
    title: 'The agent discovers the authorization server and Resource URI',
    state: 'done',
    request: { method: 'GET', url: meta.url },
    status: meta.status,
    note: 'The metadata names LumoAuth as the authorization server and gives the exact Resource URI that the token audience must match.',
    data: {
      resource: resourceUri,
      authorization_servers: meta.body.authorization_servers,
      scopes_supported: meta.body.scopes_supported,
    },
    docsHref: 'https://docs.lumoauth.dev/mcp/resource-metadata',
  });

  // ── Flow 2: Token (client credentials + RFC 8707 MCP token exchange) ─
  // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID, and AGENT_CLIENT_SECRET.
  const agent = new LumoAgent();
  await agent.authenticate();
  const mcpCredential = await agent.mcp.getTokenDetailed(resourceUri);
  const mcpToken = mcpCredential.accessToken;

  tracer.record({
    id: 'mint-token',
    title: 'The agent obtains a resource-bound token for the Invoices MCP server',
    state: 'done',
    request: {
      method: 'POST',
      url: `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1/oauth/token`,
    },
    status: 200,
    note: `LumoAuth issued a short-lived at+jwt token whose audience is ${resourceUri} and whose scope covers invoices:read only.`,
    token: mcpToken,
    docsHref: 'https://docs.lumoauth.dev/oauth/resource-indicators',
  });

  // ── Flow 3: Read (list_invoices + get_invoice) ──────────────────────
  let targetInvoice = { id: TARGET_INVOICE_ID, customer: 'Acme', amountUsd: 120 };
  await withMcpClient(MCP_URL, { Authorization: `Bearer ${mcpToken}` }, async (client) => {
    const listed = await client.callTool({ name: 'list_invoices', arguments: {} });
    const listText = listed.content?.[0]?.text ?? '{}';
    const listPayload = JSON.parse(listText);

    tracer.record({
      id: 'read-invoices',
      title: 'The agent calls list_invoices with its scoped token',
      state: listed.isError ? 'failed' : 'done',
      request: { method: 'POST', url: `${MCP_URL} (tools/call: list_invoices)` },
      status: 200,
      note: 'The MCP server verified the JWT signature, issuer, audience, and invoices:read scope locally against LumoAuth JWKS.',
      data: {
        caller: listPayload.caller,
        count: listPayload.invoices?.length ?? 0,
        invoices: (listPayload.invoices ?? []).map((inv) => `${inv.id} ($${inv.amountUsd}, ${inv.status})`),
      },
      docsHref: 'https://docs.lumoauth.dev/mcp/authorization-flow',
    });

    const single = await client.callTool({
      name: 'get_invoice',
      arguments: { invoice_id: TARGET_INVOICE_ID },
    });
    if (!single.isError && single.content?.[0]?.text) {
      targetInvoice = JSON.parse(single.content[0].text);
    }
  });

  // A refund happens once. Do not ask a person to approve one that cannot run.
  if (targetInvoice.status && targetInvoice.status !== 'paid') {
    tracer.record({
      id: 'not-refundable',
      title: `${targetInvoice.id} has the status "${targetInvoice.status}", so there is nothing to refund`,
      state: 'done',
      note:
        'The agent stops before it asks for an approval. Restart the MCP server to reset its ' +
        'invoices, or set INVOICE_ID to another paid invoice.',
    });
    tracer.finish();
    return;
  }

  // ── Flow 4: Refund refused (Ask API preflight + MCP JIT refusal) ────
  const askAnswer = await agent.ask('invoices:refund', {
    invoice_id: targetInvoice.id,
    amount_usd: targetInvoice.amountUsd,
    customer: targetInvoice.customer,
  });

  tracer.record({
    id: 'ask-refund',
    title: 'The agent checks the Ask API before refunding an invoice',
    state: askAnswer.allowed ? 'done' : 'failed',
    request: {
      method: 'POST',
      url: `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1/agents/ask`,
    },
    status: 200,
    note: askAnswer.allowed
      ? 'The Ask API allowed invoices:refund.'
      : `The Ask API denied invoices:refund (decided by ${askAnswer.decided_by ?? 'policy'}): the agent lacks that standing capability.`,
    ...(askAnswer.allowed ? {} : { error: askAnswer.reason }),
    data: {
      allowed: askAnswer.allowed,
      decided_by: askAnswer.decided_by,
      audit_id: askAnswer.audit_id,
    },
    docsHref: 'https://docs.lumoauth.dev/agents/ask-api',
  });

  // Defense in depth: even if the agent calls refund_invoice anyway, the MCP server
  // refuses it and returns the RFC 9396 authorization_details_hint to request.
  let neededDetail = {
    type: 'payment_initiation',
    actions: ['refund'],
    identifier: targetInvoice.id,
  };

  await withMcpClient(MCP_URL, { Authorization: `Bearer ${mcpToken}` }, async (client) => {
    const attempt = await client.callTool({
      name: 'refund_invoice',
      arguments: {
        invoice_id: targetInvoice.id,
        reason: `Duplicate charge for ${targetInvoice.customer} (ticket #4429).`,
      },
    });
    const refusalText = attempt.content?.[0]?.text ?? '';
    const hint = parseAuthorizationDetailsHint(refusalText);
    if (hint) neededDetail = hint;

    tracer.record({
      id: 'mcp-refund-refused',
      title: 'The MCP server also refuses refund_invoice without approval',
      state: attempt.isError ? 'failed' : 'done',
      request: { method: 'POST', url: `${MCP_URL} (tools/call: refund_invoice)` },
      status: 200,
      note: 'The MCP server returned an RFC 9396 authorization_details_hint naming the exact invoice approval needed.',
      error: refusalText,
      data: { authorization_details_hint: neededDetail },
      docsHref: 'https://docs.lumoauth.dev/agents/jit',
    });
  });

  // ── Flow 5: Approval (JIT task + human-in-the-loop inbox) ───────────
  const task = await agent.jit.createTask({
    name: `Refund ${targetInvoice.id} ($${targetInvoice.amountUsd} to ${targetInvoice.customer})`,
    type: 'finance',
  });

  const approvalsUrl = portalUrl('approvals');
  // In JSON mode, stdout holds only the trace.
  const say = JSON_MODE ? console.error : console.log;
  say(`Waiting for human approval in the LumoAuth portal:`);
  say(`  Open ${approvalsUrl}`);
  say(`  Approve the pending refund request for ${targetInvoice.id} ($${targetInvoice.amountUsd}).\n`);

  let jitToken = null;
  try {
    const request = await agent.jit.requestPermission(neededDetail, {
      justification:
        `Customer ${targetInvoice.customer} was charged twice on ${targetInvoice.id} ` +
        `($${targetInvoice.amountUsd}, support ticket #4429).`,
      ttl: 300,
      waitForApproval: true,
      pollIntervalMs: 3000,
      pollTimeoutMs: 300_000,
    });

    if (request.status !== 'approved') {
      tracer.record({
        id: 'jit-approval',
        title: 'The finance lead reviews the refund request in the approvals inbox',
        state: 'failed',
        request: {
          method: 'POST',
          url: `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1/jit/request`,
        },
        status: 201,
        error: `Request ${request.request_id} ended with status "${request.status}".`,
        data: { taskId: task.taskId, requestId: request.request_id, status: request.status },
        docsHref: 'https://docs.lumoauth.dev/agents/jit',
      });
      // No approval, no refund. The agent does not call refund_invoice again.
    } else {
      jitToken = await agent.jit.getToken(request.request_id);
      tracer.record({
        id: 'jit-approval',
        title: 'The finance lead approves the refund and LumoAuth issues a single-invoice JIT token',
        state: 'done',
        request: {
          method: 'POST',
          url: `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1/jit/request/${request.request_id}/token`,
        },
        status: 200,
        note: 'LumoAuth issued a short-lived JIT token bound to this agent, this task, and this single invoice ID.',
        token: jitToken,
        data: {
          taskId: task.taskId,
          requestId: request.request_id,
          status: request.status,
        },
        docsHref: 'https://docs.lumoauth.dev/agents/jit',
      });

      // ── Flow 6: Refund (approved tool call + isolation check + audit) ─
      await withMcpClient(
        MCP_URL,
        {
          Authorization: `Bearer ${mcpToken}`,
          'X-LumoAuth-Jit-Token': jitToken,
        },
        async (client) => {
          const refundResult = await client.callTool({
            name: 'refund_invoice',
            arguments: {
              invoice_id: targetInvoice.id,
              reason: `Approved refund for ${targetInvoice.customer} (ticket #4429).`,
            },
          });
          const refundText = refundResult.content?.[0]?.text ?? '';

          tracer.record({
            id: 'refund-approved',
            title: `The agent retries refund_invoice for ${targetInvoice.id} with the JIT token`,
            state: refundResult.isError ? 'failed' : 'done',
            request: { method: 'POST', url: `${MCP_URL} (tools/call: refund_invoice)` },
            status: 200,
            note: 'The MCP server verified both the MCP access token and X-LumoAuth-Jit-Token, matched the caller and invoice ID, and issued the refund.',
            data: refundResult.isError ? { error: refundText } : JSON.parse(refundText),
            docsHref: 'https://docs.lumoauth.dev/agents/jit',
          });

          // Prove the approval is bound strictly to TARGET_INVOICE_ID, never another invoice.
          const secondAttempt = await client.callTool({
            name: 'refund_invoice',
            arguments: { invoice_id: OTHER_INVOICE_ID },
          });
          tracer.record({
            id: 'refund-isolation',
            title: `The same JIT token cannot refund a different invoice (${OTHER_INVOICE_ID})`,
            state: secondAttempt.isError ? 'done' : 'failed',
            request: { method: 'POST', url: `${MCP_URL} (tools/call: refund_invoice ${OTHER_INVOICE_ID})` },
            status: 200,
            note: secondAttempt.isError
              ? `The MCP server refused ${OTHER_INVOICE_ID} because the approval covers ${targetInvoice.id} only.`
              : `Unexpectedly allowed refund of ${OTHER_INVOICE_ID}.`,
            ...(secondAttempt.isError ? { error: secondAttempt.content?.[0]?.text } : {}),
            docsHref: 'https://docs.lumoauth.dev/agents/jit',
          });
        },
      );
    }
  } finally {
    // Completing the task immediately revokes the JIT token at LumoAuth.
    await agent.jit.completeTask();
    tracer.record({
      id: 'complete-task',
      title: jitToken
        ? 'The agent completes the JIT task to revoke the temporary token'
        : 'The agent completes the JIT task',
      state: 'done',
      request: {
        method: 'POST',
        url: `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1/jit/task/${task.taskId}/complete`,
      },
      status: 200,
      note: 'Ending the task revokes every JIT token issued for it.',
      docsHref: 'https://docs.lumoauth.dev/agents/jit',
    });
  }

  // The token has minutes left before it expires, but its task is over.
  if (jitToken) {
    await withMcpClient(
      MCP_URL,
      { Authorization: `Bearer ${mcpToken}`, 'X-LumoAuth-Jit-Token': jitToken },
      async (client) => {
        const late = await client.callTool({
          name: 'refund_invoice',
          arguments: { invoice_id: targetInvoice.id },
        });
        const lateText = late.content?.[0]?.text ?? '';
        const refusedAsEnded = late.isError === true && lateText.includes('no longer active');
        tracer.record({
          id: 'revoked-token',
          title: 'The revoked JIT token is refused although it has not expired',
          state: refusedAsEnded ? 'done' : 'failed',
          request: { method: 'POST', url: `${MCP_URL} (tools/call: refund_invoice)` },
          status: 200,
          note: 'The MCP server asks LumoAuth before each refund whether the approval is still live (token introspection).',
          error: lateText,
          docsHref: 'https://docs.lumoauth.dev/oauth/introspect',
        });
      },
    );
  }

  // Optional audit log lookup when LUMOAUTH_API_KEY (with admin:audit:read) is present.
  // Search for the name: it finds the agent's own entries and the approver's decision about it.
  const auditUrl = `${LUMOAUTH_URL}/orgs/${encodeURIComponent(LUMOAUTH_ORG_ID)}/api/v1/admin/audit-logs?search=${encodeURIComponent(AGENT_NAME)}&from=${encodeURIComponent(runStartedAt)}&limit=20`;
  if (isConfigured(process.env.LUMOAUTH_API_KEY)) {
    const auditResp = await fetch(auditUrl, {
      headers: { 'X-API-Key': process.env.LUMOAUTH_API_KEY.trim(), Accept: 'application/json' },
    });
    if (auditResp.ok) {
      const auditBody = await auditResp.json();
      const events = (auditBody.data ?? []).map((row) => ({
        id: row.id,
        eventType: row.eventType,
        status: row.status,
        createdAt: row.createdAt,
      }));
      tracer.record({
        id: 'audit-logs',
        title: 'The audit log holds the tokens, the refusal, the decision, and the end of the task',
        state: 'done',
        request: { method: 'GET', url: auditUrl },
        status: auditResp.status,
        note: `Found ${events.length} audit event(s) for ${AGENT_NAME}. Open ${portalUrl('audit-logs')} to inspect them in the portal.`,
        data: { events },
        docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
      });
    } else {
      tracer.record({
        id: 'audit-logs',
        title: 'Inspect the linked audit log in the LumoAuth portal',
        state: 'done',
        request: { method: 'GET', url: auditUrl },
        status: auditResp.status,
        note:
          `Audit API lookup returned HTTP ${auditResp.status} (grant admin:audit:read on LUMOAUTH_API_KEY to query it here). ` +
          `Search for ${AGENT_NAME} in ${portalUrl('audit-logs')}.`,
        docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
      });
    }
  } else {
    tracer.record({
      id: 'audit-logs',
      title: 'Inspect the linked audit log in the LumoAuth portal',
      state: 'done',
      note: `Open ${portalUrl('audit-logs')} and search for ${AGENT_NAME} to view every step.`,
      docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
    });
  }

  tracer.finish();
}

main().catch((error) => {
  console.error(`\nInvoice Copilot failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
