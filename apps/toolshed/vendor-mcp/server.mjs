// Unchanged legacy vendor catalog MCP server.
//
// This file has NO LumoAuth imports and checks NO OAuth tokens on its own —
// it represents an older vendor MCP server whose source code cannot be edited.
// It listens on 127.0.0.1 by default (or the private Docker network) so callers
// must pass through `npx lumoauth secure` or Envoy + `lumoauth ext-authz`.

import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const HOST = process.env.VENDOR_UPSTREAM_HOST || '127.0.0.1';
const PORT = Number(process.env.VENDOR_UPSTREAM_PORT || 3013);

const VENDORS = [
  {
    vendor_id: 'vnd-acme',
    name: 'Acme Cloud Storage',
    tier: 'critical',
    contract_id: 'CTR-2026-014',
    renewal_date: '2027-03-31',
    annual_spend_usd: 84000,
    sla_uptime_pct: 99.95,
    observed_uptime_30d_pct: 99.98,
  },
  {
    vendor_id: 'vnd-globex',
    name: 'Globex Telemetry',
    tier: 'standard',
    contract_id: 'CTR-2026-029',
    renewal_date: '2027-06-15',
    annual_spend_usd: 36000,
    sla_uptime_pct: 99.9,
    observed_uptime_30d_pct: 99.92,
  },
  {
    vendor_id: 'vnd-contoso',
    name: 'Contoso Build Runners',
    tier: 'standard',
    contract_id: 'CTR-2026-041',
    renewal_date: '2026-12-31',
    annual_spend_usd: 42000,
    sla_uptime_pct: 99.5,
    observed_uptime_30d_pct: 99.31,
  },
];

const textResult = (value) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

function buildLegacyServer() {
  const server = new McpServer({ name: 'vendor-legacy', version: '1.0.0' });

  server.registerTool(
    'whoami',
    { description: 'Echo the verified caller headers injected by lumoauth secure or Envoy ext-authz.' },
    async (extra) => {
      const headers = extra.requestInfo?.headers ?? {};
      return textResult({
        subject: headers['x-lumoauth-subject'] ?? 'unknown',
        subject_type: headers['x-lumoauth-subject-type'] ?? 'unknown',
        scopes: headers['x-lumoauth-scopes'] ?? '',
        actor: headers['x-lumoauth-actor'] ?? 'none',
        is_jit: headers['x-lumoauth-is-jit'] ?? 'none',
        trace_id: headers['x-lumoauth-trace-id'] ?? 'none',
        authorization_header_present: Boolean(headers.authorization),
      });
    },
  );

  server.registerTool('list_vendors', { description: 'List active third-party vendors for Northwind Labs.' }, async () =>
    textResult(
      VENDORS.map(({ vendor_id, name, tier, contract_id }) => ({
        vendor_id,
        name,
        tier,
        contract_id,
      })),
    ),
  );

  server.registerTool(
    'get_contract',
    {
      description: 'Read contract renewal and annual spend details for a vendor.',
      inputSchema: { vendor_id: z.string().describe('Vendor identifier, for example vnd-acme.') },
    },
    async ({ vendor_id }) => {
      const vendor = VENDORS.find((v) => v.vendor_id === vendor_id);
      if (!vendor) return textResult({ error: `Unknown vendor '${vendor_id}'.` });
      return textResult({
        vendor_id: vendor.vendor_id,
        name: vendor.name,
        contract_id: vendor.contract_id,
        renewal_date: vendor.renewal_date,
        annual_spend_usd: vendor.annual_spend_usd,
      });
    },
  );

  server.registerTool(
    'check_sla',
    {
      description: 'Compare 30-day observed uptime against the contracted SLA threshold for a vendor.',
      inputSchema: { vendor_id: z.string().describe('Vendor identifier, for example vnd-contoso.') },
    },
    async ({ vendor_id }) => {
      const vendor = VENDORS.find((v) => v.vendor_id === vendor_id);
      if (!vendor) return textResult({ error: `Unknown vendor '${vendor_id}'.` });
      return textResult({
        vendor_id: vendor.vendor_id,
        name: vendor.name,
        sla_uptime_pct: vendor.sla_uptime_pct,
        observed_uptime_30d_pct: vendor.observed_uptime_30d_pct,
        in_compliance: vendor.observed_uptime_30d_pct >= vendor.sla_uptime_pct,
      });
    },
  );

  return server;
}

const app = express();
app.use(express.json());

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', service: 'vendor-legacy' });
});

app.post('/mcp', async (req, res) => {
  // The proxy / Envoy ext_authz strips Authorization and sets X-LumoAuth-* headers.
  console.log(
    `[vendor-legacy] ${req.body?.method ?? 'request'} from ${req.headers['x-lumoauth-subject'] ?? 'unauthenticated'} ` +
      `(scopes="${req.headers['x-lumoauth-scopes'] ?? ''}", auth_header=${Boolean(req.headers.authorization)})`,
  );

  const server = buildLegacyServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(PORT, HOST, () => {
  console.log(`[vendor-legacy] unchanged upstream server listening on http://${HOST}:${PORT}/mcp`);
});
