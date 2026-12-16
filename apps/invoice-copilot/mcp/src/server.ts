// Northwind Labs Invoices MCP server protected by @lumoauth/mcp.
//
// Responsibilities:
//   1. Serve RFC 9728 Protected Resource Metadata via `auth.router()`.
//   2. Reject unauthenticated /mcp calls with 401 + WWW-Authenticate challenge
//      and verify at+jwt tokens (+ optional X-LumoAuth-Jit-Token) via `auth.protect()`.
//   3. Expose `list_invoices`, `get_invoice`, and `refund_invoice` tools.
//      `refund_invoice` requires either the `invoices:refund` scope or a verified
//      just-in-time approval covering that exact invoice ID. Before money moves,
//      the server asks LumoAuth whether that approval is still live.
//   4. Expose `GET /how-this-works` with sanitized caller claims, recent tool
//      decisions, and links to LumoAuth documentation.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  InsufficientAuthorizationDetailsError,
  getCaller,
  lumoAuth,
  missingAuthorizationDetails,
  scopeCovered,
  type AuthorizationDetail,
  type LumoCaller,
  type ResolvedConfig,
} from '@lumoauth/mcp';
import { z } from 'zod';
import { InvoiceStore } from './invoices.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..', '..');

/** Loads KEY=VALUE pairs from ../.env when the process environment leaves them unset. */
function loadDotEnv(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const stripped = line.startsWith('export ') ? line.slice(7).trim() : line;
    const idx = stripped.indexOf('=');
    if (idx <= 0) continue;
    const key = stripped.slice(0, idx).trim();
    let value = stripped.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
    }
  }
}

loadDotEnv(path.join(APP_ROOT, '.env'));

const PLACEHOLDERS = new Set(['', 'REPLACE_ME', 'your-org-slug', 'mcp_REPLACE_ME']);

function isSet(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '' && !PLACEHOLDERS.has(value.trim());
}

/** First-run check naming every missing setting and the portal page that creates it. */
function assertConfiguration(): void {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const org = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const orgDisplay = isSet(org) ? org : '<org>';
  const missing: Array<{ name: string; help: string }> = [];

  if (!isSet(org)) {
    missing.push({
      name: 'LUMOAUTH_ORG_ID',
      help: `Find your organization slug at ${baseUrl}/orgs/${orgDisplay}/portal/onboarding`,
    });
  }
  if (!isSet(process.env.LUMOAUTH_MCP_SERVER_ID) && !isSet(process.env.LUMOAUTH_MCP_RESOURCE)) {
    missing.push({
      name: 'LUMOAUTH_MCP_SERVER_ID',
      help:
        `Run \`npm run seed\` from examples/apps/invoice-copilot, or register an MCP server at ` +
        `${baseUrl}/orgs/${orgDisplay}/portal/mcp-servers`,
    });
  }

  if (missing.length > 0) {
    console.error('Invoices MCP server configuration is incomplete:\n');
    for (const item of missing) {
      console.error(`  - Missing ${item.name}`);
      console.error(`    ${item.help}`);
    }
    console.error('\nCopy .env.example to .env, run `npm run seed`, and start the server again.');
    process.exit(1);
  }
}

interface TraceEvent {
  timestamp: string;
  event: string;
  method: string;
  path: string;
  status: number;
  tool?: string;
  invoiceId?: string;
  outcome: 'allowed' | 'challenge' | 'denied';
  caller?: {
    sub: string;
    isAgent: boolean;
    agentId?: string;
    scopes: string[];
    isJit: boolean;
    authorizationDetails: AuthorizationDetail[];
    jitTokenError?: string;
  };
  note: string;
  docsHref: string;
}

const MAX_TRACE_EVENTS = 40;
const traceEvents: TraceEvent[] = [];

function recordTrace(entry: Omit<TraceEvent, 'timestamp'>): void {
  traceEvents.push({ timestamp: new Date().toISOString(), ...entry });
  if (traceEvents.length > MAX_TRACE_EVENTS) {
    traceEvents.splice(0, traceEvents.length - MAX_TRACE_EVENTS);
  }
}

function summarizeCaller(caller: LumoCaller | undefined): TraceEvent['caller'] {
  if (!caller) return undefined;
  return {
    sub: caller.sub,
    isAgent: caller.isAgent,
    ...(caller.agentId ? { agentId: caller.agentId } : {}),
    scopes: caller.scopes,
    isJit: caller.isJit,
    authorizationDetails: caller.authorizationDetails,
    ...(caller.jitTokenError ? { jitTokenError: caller.jitTokenError } : {}),
  };
}

/**
 * Asks LumoAuth whether a just-in-time token is still live (RFC 7662).
 *
 * `auth.protect()` verifies the signature, expiry and caller of the token without a
 * call to LumoAuth. A token can end earlier: the agent completes its task, or an
 * administrator suspends the agent. A refund cannot be taken back, so ask every time.
 */
async function liveJitTask(
  issuer: string,
  jitToken: string,
): Promise<{ active: true; taskId?: string } | { active: false }> {
  const basic = Buffer.from(
    `${encodeURIComponent(process.env.MCP_CLIENT_ID!.trim())}:${encodeURIComponent(process.env.MCP_CLIENT_SECRET!.trim())}`,
  ).toString('base64');
  const response = await fetch(`${issuer}/oauth/introspect`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
    body: new URLSearchParams({ token: jitToken }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`LumoAuth answered HTTP ${response.status} to the check of the approval. No refund was made.`);
  }
  const body = (await response.json()) as { active?: boolean; jit?: boolean; task_id?: string };
  if (body.active !== true || body.jit !== true) return { active: false };
  return { active: true, ...(body.task_id ? { taskId: body.task_id } : {}) };
}

const store = new InvoiceStore();

function buildMcpServer(issuer: string): McpServer {
  const server = new McpServer({ name: 'northwind-invoices', version: '1.0.0' });

  server.registerTool(
    'list_invoices',
    {
      description: 'List Northwind Labs invoices. Requires the invoices:read scope.',
      inputSchema: {
        status: z.enum(['open', 'paid', 'refunded']).optional(),
      },
    },
    async ({ status }, extra) => {
      const caller = getCaller(extra);
      const invoices = store.list(status);
      recordTrace({
        event: 'tool.list_invoices',
        method: 'POST',
        path: '/mcp',
        status: 200,
        tool: 'list_invoices',
        outcome: 'allowed',
        caller: summarizeCaller(caller),
        note: `Returned ${invoices.length} invoice(s) to verified caller ${caller?.sub ?? 'unknown'}.`,
        docsHref: 'https://docs.lumoauth.dev/mcp/server-implementation',
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                caller: caller?.sub ?? 'unknown',
                scopes: caller?.scopes ?? [],
                invoices,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'get_invoice',
    {
      description: 'Inspect one Northwind Labs invoice by ID. Requires the invoices:read scope.',
      inputSchema: {
        invoice_id: z.string().min(1),
      },
    },
    async ({ invoice_id: invoiceId }, extra) => {
      const caller = getCaller(extra);
      const invoice = store.get(invoiceId);
      if (!invoice) {
        recordTrace({
          event: 'tool.get_invoice',
          method: 'POST',
          path: '/mcp',
          status: 200,
          tool: 'get_invoice',
          invoiceId,
          outcome: 'denied',
          caller: summarizeCaller(caller),
          note: `Invoice ${invoiceId} does not exist.`,
          docsHref: 'https://docs.lumoauth.dev/mcp/server-implementation',
        });
        return {
          isError: true,
          content: [{ type: 'text', text: `Invoice ${invoiceId} was not found.` }],
        };
      }

      recordTrace({
        event: 'tool.get_invoice',
        method: 'POST',
        path: '/mcp',
        status: 200,
        tool: 'get_invoice',
        invoiceId,
        outcome: 'allowed',
        caller: summarizeCaller(caller),
        note: `Returned invoice ${invoiceId} (${invoice.customer}, $${invoice.amountUsd}).`,
        docsHref: 'https://docs.lumoauth.dev/mcp/server-implementation',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(invoice, null, 2) }],
      };
    },
  );

  server.registerTool(
    'refund_invoice',
    {
      description:
        'Refund one paid invoice. Requires either the invoices:refund scope or a verified ' +
        'just-in-time approval in X-LumoAuth-Jit-Token for this invoice ID.',
      inputSchema: {
        invoice_id: z.string().min(1),
        reason: z.string().optional(),
      },
    },
    async ({ invoice_id: invoiceId, reason }, extra) => {
      const caller = getCaller(extra);
      if (!caller) {
        throw new Error('Verified caller context is missing on extra.authInfo.');
      }

      // Check whether the caller holds standing `invoices:refund` scope OR an approved
      // RFC 9396 JIT detail scoped to this exact invoice identifier.
      const hasRefundScope = scopeCovered('invoices:refund', caller.scopes);
      const requiredDetail: AuthorizationDetail[] = [
        { type: 'payment_initiation', actions: ['refund'], identifier: invoiceId },
      ];
      const missingDetails = missingAuthorizationDetails(requiredDetail, caller.authorizationDetails);
      const hasJitApproval = missingDetails.length === 0;

      if (!hasRefundScope && !hasJitApproval) {
        recordTrace({
          event: 'tool.refund_invoice.refused',
          method: 'POST',
          path: '/mcp',
          status: 200,
          tool: 'refund_invoice',
          invoiceId,
          outcome: 'denied',
          caller: summarizeCaller(caller),
          note:
            `Refused refund for ${invoiceId}: caller lacks invoices:refund scope and valid ` +
            'JIT approval for this invoice. Returned RFC 9396 authorization_details_hint.',
          docsHref: 'https://docs.lumoauth.dev/agents/jit',
        });
        throw new InsufficientAuthorizationDetailsError(
          'refund_invoice',
          missingDetails,
          undefined,
          caller.jitTokenError,
        );
      }

      // The approval matched. Check that nobody ended it since it was issued.
      let taskId: string | undefined;
      if (!hasRefundScope) {
        const header = extra.requestInfo?.headers['x-lumoauth-jit-token'];
        const jitToken = (Array.isArray(header) ? header[0] : header)?.trim() ?? '';
        const live = await liveJitTask(issuer, jitToken);
        if (!live.active) {
          const message = `The approval for ${invoiceId} is no longer active in LumoAuth. Request a new approval.`;
          recordTrace({
            event: 'tool.refund_invoice.approval_ended',
            method: 'POST',
            path: '/mcp',
            status: 200,
            tool: 'refund_invoice',
            invoiceId,
            outcome: 'denied',
            caller: summarizeCaller(caller),
            note: message,
            docsHref: 'https://docs.lumoauth.dev/oauth/introspect',
          });
          return { isError: true, content: [{ type: 'text', text: message }] };
        }
        taskId = live.taskId;
      }

      const result = store.refund(invoiceId, {
        refundedBy: caller.sub,
        authorizationMethod: hasRefundScope ? 'invoices_refund_scope' : 'jit_approval',
        reason,
        taskId,
      });

      if (!result.ok) {
        recordTrace({
          event: 'tool.refund_invoice.rejected',
          method: 'POST',
          path: '/mcp',
          status: 200,
          tool: 'refund_invoice',
          invoiceId,
          outcome: 'denied',
          caller: summarizeCaller(caller),
          note: result.message,
          docsHref: 'https://docs.lumoauth.dev/agents/jit',
        });
        return {
          isError: true,
          content: [{ type: 'text', text: result.message }],
        };
      }

      recordTrace({
        event: 'tool.refund_invoice.succeeded',
        method: 'POST',
        path: '/mcp',
        status: 200,
        tool: 'refund_invoice',
        invoiceId,
        outcome: 'allowed',
        caller: summarizeCaller(caller),
        note:
          `Refunded ${invoiceId} ($${result.invoice.amountUsd} to ${result.invoice.customer}) ` +
          `via ${result.invoice.refund?.authorizationMethod}.`,
        docsHref: 'https://docs.lumoauth.dev/agents/jit',
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                message: `Refunded ${invoiceId} ($${result.invoice.amountUsd} to ${result.invoice.customer}).`,
                invoice: result.invoice,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}

async function main(): Promise<void> {
  assertConfiguration();

  // lumoAuth() reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, and LUMOAUTH_MCP_SERVER_ID.
  const auth = lumoAuth();
  const config: ResolvedConfig = await auth.ready();

  const app = express();
  app.use(express.json());

  // Serves RFC 9728 Protected Resource Metadata (/.well-known/oauth-protected-resource/mcp)
  // and Authorization Server Metadata (/.well-known/oauth-authorization-server).
  app.use(auth.router());

  // Record 401/403 authentication challenges issued by auth.protect() for /how-this-works.
  app.use('/mcp', (req, res, next) => {
    res.on('finish', () => {
      if (res.statusCode === 401 || res.statusCode === 403) {
        recordTrace({
          event: `http.${res.statusCode}`,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          outcome: 'challenge',
          note:
            res.statusCode === 401
              ? 'Rejected unauthenticated call with 401 and WWW-Authenticate pointing at RFC 9728 metadata.'
              : 'Rejected token with 403 insufficient_scope.',
          docsHref: 'https://docs.lumoauth.dev/mcp/resource-metadata',
        });
      }
    });
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'invoice-copilot-mcp',
      orgId: config.orgId,
      serverId: config.serverId,
      resource: config.resource,
      resourceMetadataUrl: config.resourceMetadataUrl,
      invoiceCount: store.list().length,
    });
  });

  app.get('/how-this-works', (_req, res) => {
    res.json({
      service: 'Northwind Labs Invoices MCP Server',
      configuration: {
        issuer: config.issuer,
        orgId: config.orgId,
        serverId: config.serverId,
        resource: config.resource,
        resourceMetadataUrl: config.resourceMetadataUrl,
        scopesSupported: config.scopesSupported,
        requiredScopes: ['invoices:read'],
        requireDpop: config.requireDpop,
      },
      tools: [
        {
          name: 'list_invoices',
          requiredScope: 'invoices:read',
          jitApproval: false,
          description: 'Reads Northwind Labs invoices.',
        },
        {
          name: 'get_invoice',
          requiredScope: 'invoices:read',
          jitApproval: false,
          description: 'Reads one invoice by ID.',
        },
        {
          name: 'refund_invoice',
          requiredScope: 'invoices:read + (invoices:refund OR X-LumoAuth-Jit-Token)',
          jitApproval: true,
          authorizationDetailShape: {
            type: 'payment_initiation',
            actions: ['refund'],
            identifier: '<invoice_id>',
          },
          description: 'Refunds one paid invoice after human approval for that invoice ID.',
        },
      ],
      recentEvents: traceEvents,
      docs: {
        resourceMetadata: 'https://docs.lumoauth.dev/mcp/resource-metadata',
        serverImplementation: 'https://docs.lumoauth.dev/mcp/server-implementation',
        authorizationFlow: 'https://docs.lumoauth.dev/mcp/authorization-flow',
        jitApprovals: 'https://docs.lumoauth.dev/agents/jit',
        resourceIndicators: 'https://docs.lumoauth.dev/oauth/resource-indicators',
      },
    });
  });

  // Protect /mcp with JWT access token verification (aud = Resource URI, scope = invoices:read)
  // and automatic verification of any X-LumoAuth-Jit-Token header bound to the same caller.
  app.post('/mcp', auth.protect({ requiredScopes: ['invoices:read'] }), async (req, res) => {
    const server = buildMcpServer(config.issuer);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  // /how-this-works needs no token, so listen on this computer only. The container sets HOST.
  const port = Number(process.env.PORT || 3101);
  const host = process.env.HOST || '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`Invoices MCP server listening on http://localhost:${port}/mcp`);
    console.log(`  Resource URI:        ${config.resource}`);
    console.log(`  RFC 9728 metadata:   ${config.resourceMetadataUrl}`);
    console.log(`  How this works:      http://localhost:${port}/how-this-works`);
    console.log(`  Health check:        http://localhost:${port}/health`);
  });
}

main().catch((error: unknown) => {
  console.error('Failed to start Invoices MCP server:', error);
  process.exit(1);
});
