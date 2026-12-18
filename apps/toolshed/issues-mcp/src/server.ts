// Toolshed Issues MCP server (TypeScript + @lumoauth/mcp + Express).
//
// Demonstrates five LumoAuth MCP protections in one TypeScript server:
//   1. RFC 9449 DPoP-bound tokens required (plain Bearer tokens are refused with 401)
//   2. RFC 6750 `403 insufficient_scope` step-up when write tools are called with read-only tokens
//   3. Zanzibar per-tool filtering and enforcement via `auth.secureTools(server)`
//   4. RFC 9396 just-in-time human approval via `ensureJit()` on `delete_project`
//   5. Token Vault outbound token fetch via `auth.vaultToken()` for live tracker calls

import express, { type NextFunction, type Request, type Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  ensureJit,
  getCaller,
  lumoAuth,
  type LumoCaller,
  type NodeMiddleware,
  type VaultToken,
} from '@lumoauth/mcp';
import { z } from 'zod';

const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const ORG_ID = process.env.LUMOAUTH_ORG_ID || '';
const SERVER_ID = process.env.ISSUES_MCP_SERVER_ID || process.env.LUMOAUTH_MCP_SERVER_ID || '';
const MCP_CLIENT_ID = process.env.LUMOAUTH_MCP_CLIENT_ID || '';
const MCP_CLIENT_SECRET = process.env.LUMOAUTH_MCP_CLIENT_SECRET || '';
const AGENT_CLIENT_ID = process.env.ISSUES_AGENT_CLIENT_ID || process.env.AGENT_CLIENT_ID || '';
const AGENT_CLIENT_SECRET = process.env.ISSUES_AGENT_CLIENT_SECRET || process.env.AGENT_CLIENT_SECRET || '';
const TRACKER_CONNECTION_ID = (process.env.TRACKER_CONNECTION_ID || '').trim();
const TRACKER_API_URL = (process.env.TRACKER_API_URL || 'https://api.github.com/issues').trim();
const PORT = Number(process.env.PORT || 3002);
const HOST = process.env.HOST || '0.0.0.0';

function portalLink(subpath: string): string {
  const slug = ORG_ID || '<org>';
  return `${LUMOAUTH_URL}/orgs/${slug}/portal/${subpath.replace(/^\/+/, '')}`;
}

function requireConfig(): void {
  const missing: Array<[string, string]> = [];
  if (!ORG_ID) missing.push(['LUMOAUTH_ORG_ID', portalLink('')]);
  if (!SERVER_ID) missing.push(['ISSUES_MCP_SERVER_ID', portalLink('mcp-servers')]);
  if (missing.length > 0) {
    console.error('Issues MCP server is missing required LumoAuth settings.');
    console.error('Run `npm run seed` from the Toolshed root directory, or configure them in the portal:');
    for (const [envVar, link] of missing) {
      console.error(`  - ${envVar}: ${link}`);
    }
    process.exit(1);
  }
}

requireConfig();

// requireDpop: true enforces RFC 9449 sender-constrained tokens even if a caller
// tries to replay a valid access token as a plain Bearer header.
const auth = lumoAuth({
  orgId: ORG_ID,
  serverId: SERVER_ID,
  lumoauthUrl: LUMOAUTH_URL,
  requireDpop: true,
  clientId: MCP_CLIENT_ID || undefined,
  clientSecret: MCP_CLIENT_SECRET || undefined,
  agentClientId: AGENT_CLIENT_ID || undefined,
  agentClientSecret: AGENT_CLIENT_SECRET || undefined,
});

const config = await auth.ready();

interface Issue {
  id: string;
  project_id: string;
  title: string;
  status: 'open' | 'closed';
  assignee: string;
  resolution?: string;
}

interface Project {
  id: string;
  name: string;
  owner: string;
  environment: 'production' | 'legacy';
}

// Fictional Northwind Labs sample issue tracker used when TRACKER_CONNECTION_ID
// is not configured or when an autonomous agent calls without a linked user grant.
const projects = new Map<string, Project>([
  ['proj-checkout', { id: 'proj-checkout', name: 'Checkout API', owner: 'Priya Patel', environment: 'production' }],
  [
    'proj-legacy-billing',
    { id: 'proj-legacy-billing', name: 'Legacy Billing Worker', owner: 'Alex Rivera', environment: 'legacy' },
  ],
  [
    'proj-analytics-v2',
    { id: 'proj-analytics-v2', name: 'Warehouse Ingestion v2', owner: 'Priya Patel', environment: 'production' },
  ],
]);

const issues = new Map<string, Issue>([
  [
    'NWL-101',
    {
      id: 'NWL-101',
      project_id: 'proj-checkout',
      title: 'Verify DPoP proof replay window on release v2.14.3',
      status: 'open',
      assignee: 'priya.patel@northwind-labs.example.com',
    },
  ],
  [
    'NWL-102',
    {
      id: 'NWL-102',
      project_id: 'proj-legacy-billing',
      title: 'Archive deprecated invoice webhook queue',
      status: 'open',
      assignee: 'alex.rivera@northwind-labs.example.com',
    },
  ],
  [
    'NWL-103',
    {
      id: 'NWL-103',
      project_id: 'proj-analytics-v2',
      title: 'Backfill November staging_events metrics',
      status: 'closed',
      assignee: 'priya.patel@northwind-labs.example.com',
      resolution: 'Completed in release v2.14.2',
    },
  ],
]);

let nextIssueNumber = 104;

const textResult = (value: unknown) => ({
  content: [
    {
      type: 'text' as const,
      text: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
    },
  ],
});

function logFlow(tool: string, caller: LumoCaller | undefined, note: string, docsPath: string): void {
  const subject = caller?.sub ?? 'anonymous';
  const jkt = caller?.dpopJkt ?? 'none';
  const traceId = caller?.traceId ?? 'none';
  console.log(
    `[issues-mcp] [How this works] tool=${tool} caller=${subject} dpop_jkt=${jkt} trace_id=${traceId} | ${note} | docs=https://docs.lumoauth.dev/${docsPath}`,
  );
}

async function fetchLiveTrackerIssues(
  caller: LumoCaller,
  extra: unknown,
): Promise<{ source: string; issues?: unknown[]; message?: string }> {
  if (!TRACKER_CONNECTION_ID || !AGENT_CLIENT_ID || !AGENT_CLIENT_SECRET) {
    return { source: 'local-sample-tracker', issues: [...issues.values()] };
  }
  // User-delegated Token Vault connections require a human user or delegated agent.
  if (caller.isAgent && !caller.isDelegated) {
    return {
      source: 'local-sample-tracker',
      issues: [...issues.values()],
      message:
        'Caller is an autonomous agent without a delegated user; using Northwind Labs local tracker store instead of user-delegated Token Vault.',
    };
  }

  let vaultToken: VaultToken;
  try {
    vaultToken = await auth.vaultToken(TRACKER_CONNECTION_ID, extra);
  } catch (error) {
    // The error comes from the copy of @lumoauth/agent inside @lumoauth/mcp, so
    // read its body instead of comparing classes.
    const code = (error as { body?: { error?: unknown } } | undefined)?.body?.error;
    if (typeof code === 'string' && ['grant_not_found', 'grant_revoked', 'grant_expired', 'refresh_failed'].includes(code)) {
      return {
        source: 'token-vault-unlinked',
        message: `Link your issue tracker account first under Accounts agents can use: ${LUMOAUTH_URL}/account/connections`,
      };
    }
    throw error;
  }

  const response = await fetch(TRACKER_API_URL, {
    headers: {
      ...vaultToken.headers(),
      Accept: 'application/vnd.github+json',
    },
  });
  if (!response.ok) {
    throw new Error(`Upstream issue tracker at ${TRACKER_API_URL} answered HTTP ${response.status}`);
  }
  const upstream = (await response.json()) as Array<Record<string, unknown>>;
  const mapped = upstream.slice(0, 20).map((item) => ({
    id: item.number ?? item.id,
    title: item.title,
    status: item.state ?? 'open',
    url: item.html_url,
  }));
  return { source: `token-vault:${TRACKER_CONNECTION_ID}`, issues: mapped };
}

function buildServer(): McpServer {
  const server = new McpServer({ name: 'toolshed-issues', version: '1.0.0' });

  // Enables Zanzibar per-tool filtering on tools/list and enforcement on tools/call
  // whenever LUMOAUTH_MCP_CLIENT_ID and LUMOAUTH_MCP_CLIENT_SECRET are configured.
  if (auth.hasToolPolicy) {
    auth.secureTools(server);
  }

  server.registerTool(
    'whoami',
    { description: 'Return the verified caller, DPoP key thumbprint (cnf.jkt), and granted scopes.' },
    async (extra) => {
      const caller = getCaller(extra);
      logFlow('whoami', caller, 'Verified DPoP-bound at+jwt access token.', 'mcp/resource-metadata');
      return textResult({
        subject: caller?.sub,
        kind: caller?.isDelegated ? 'delegated' : caller?.isAgent ? 'agent' : 'user',
        agent_id: caller?.agentId ?? null,
        dpop_jkt: caller?.dpopJkt ?? null,
        scopes: caller?.scopes ?? [],
        is_jit: caller?.isJit ?? false,
        trace_id: caller?.traceId ?? null,
      });
    },
  );

  server.registerTool(
    'list_issues',
    { description: 'List open and closed Northwind Labs engineering issues (uses Token Vault when linked).' },
    async (extra) => {
      const caller = getCaller(extra)!;
      const result = await fetchLiveTrackerIssues(caller, extra);
      logFlow(
        'list_issues',
        caller,
        `Fetched issues via ${result.source}.`,
        result.source.startsWith('token-vault') ? 'agents/token-vault' : 'mcp/server-implementation',
      );
      return textResult(result);
    },
  );

  server.registerTool(
    'create_issue',
    {
      description: 'File a new engineering issue. Requires the issues:write scope (triggers RFC 6750 scope step-up).',
      inputSchema: {
        project_id: z.string().describe('Project identifier, for example proj-checkout.'),
        title: z.string().describe('Short summary of the engineering issue.'),
      },
    },
    async ({ project_id, title }, extra) => {
      const caller = getCaller(extra);
      if (!projects.has(project_id)) {
        throw new Error(`Unknown project '${project_id}'. Known projects: ${[...projects.keys()].join(', ')}`);
      }
      const id = `NWL-${nextIssueNumber++}`;
      const created: Issue = {
        id,
        project_id,
        title,
        status: 'open',
        assignee: caller?.sub ?? 'unassigned',
      };
      issues.set(id, created);
      logFlow('create_issue', caller, `Created issue ${id} after issues:write scope check.`, 'mcp/authorization-flow');
      return textResult({ created });
    },
  );

  server.registerTool(
    'close_issue',
    {
      description:
        'Close an existing issue. Calling without issues:write returns HTTP 403 insufficient_scope so the client can step up.',
      inputSchema: {
        issue_id: z.string().describe('Issue identifier, for example NWL-101.'),
        resolution: z.string().optional().describe('Optional closing note.'),
      },
    },
    async ({ issue_id, resolution }, extra) => {
      const caller = getCaller(extra);
      const issue = issues.get(issue_id);
      if (!issue) {
        throw new Error(`Unknown issue '${issue_id}'. Known issues: ${[...issues.keys()].join(', ')}`);
      }
      issue.status = 'closed';
      issue.resolution = resolution || 'Closed via Toolshed Issues MCP server.';
      logFlow('close_issue', caller, `Closed issue ${issue_id} with issues:write scope.`, 'mcp/authorization-flow');
      return textResult({ closed: issue });
    },
  );

  server.registerTool(
    'delete_project',
    {
      description:
        'Permanently delete a project. Requires an RFC 9396 just-in-time human approval bound to that exact project_id.',
      inputSchema: {
        project_id: z.string().describe('Project identifier to delete, for example proj-legacy-billing.'),
      },
    },
    async ({ project_id }, extra) => {
      const caller = getCaller(extra);
      if (!projects.has(project_id)) {
        throw new Error(`Unknown project '${project_id}'. Known projects: ${[...projects.keys()].join(', ')}`);
      }
      // Enforces an RFC 9396 JIT approval bound to this exact project_id.
      // Without it, throws InsufficientAuthorizationDetailsError with authorization_details_hint.
      ensureJit(extra, 'delete_project', {
        type: 'project_deletion',
        actions: ['delete'],
        identifier: project_id,
      });

      const deleted = projects.get(project_id)!;
      projects.delete(project_id);
      logFlow(
        'delete_project',
        caller,
        `Verified RFC 9396 JIT approval for '${project_id}' and deleted project.`,
        'agents/jit',
      );
      return textResult({ deleted, remaining_projects: [...projects.keys()] });
    },
  );

  return server;
}

function asExpress(middleware: NodeMiddleware) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void middleware(req, res, next).catch(next);
  };
}

const app = express();
app.use(express.json());

// Serves RFC 9728 /.well-known/oauth-protected-resource/issues/mcp (advertising
// dpop_bound_access_tokens_required: true) and authorization server metadata.
app.use(asExpress(auth.router()));

app.get(['/healthz', '/issues/healthz'], (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'issues-mcp',
    serverId: SERVER_ID,
    requireDpop: config.requireDpop,
    resource: config.resource,
    toolPolicy: auth.hasToolPolicy,
    tokenVaultConfigured: Boolean(TRACKER_CONNECTION_ID && AGENT_CLIENT_ID && AGENT_CLIENT_SECRET),
  });
});

// Enforces DPoP-bound tokens on every request plus RFC 6750 403 insufficient_scope
// step-up whenever a write tool is invoked without issues:write.
const mcpProtect = asExpress(
  auth.protect({
    requiredScopes: ['issues:read'],
    toolScopes: {
      create_issue: ['issues:read', 'issues:write'],
      close_issue: ['issues:read', 'issues:write'],
      delete_project: ['issues:read', 'issues:write'],
    },
  }),
);

app.post(['/issues/mcp', '/mcp'], mcpProtect, async (req: Request, res: Response) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(PORT, HOST, () => {
  console.log(
    `[issues-mcp] listening on http://${HOST}:${PORT}/issues/mcp ` +
      `(server_id=${SERVER_ID}, require_dpop=${config.requireDpop}, tool_policy=${auth.hasToolPolicy}, ` +
      `token_vault=${Boolean(TRACKER_CONNECTION_ID)})`,
  );
});
