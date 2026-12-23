/**
 * Checks Havendesk environment settings on the server and maps every missing
 * variable to the exact LumoAuth portal page that creates it.
 */

export interface SettingCheck {
  name: string;
  present: boolean;
  required: boolean;
  description: string;
  portalLabel: string;
  portalHref: string;
}

export interface ConfigStatus {
  ready: boolean;
  baseUrl: string;
  orgId: string;
  checks: SettingCheck[];
  missingRequired: SettingCheck[];
}

export function getConfigStatus(): ConfigStatus {
  const baseUrl = (
    process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN ||
    process.env.LUMOAUTH_URL ||
    'https://app.lumoauth.dev'
  ).replace(/\/+$/, '');
  const orgId = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || process.env.LUMOAUTH_ORG_ID || '';
  const orgSegment = orgId || '<org>';
  const portal = `${baseUrl}/orgs/${orgSegment}/portal`;

  const checks: SettingCheck[] = [
    {
      name: 'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
      present: Boolean(process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID),
      required: true,
      description: 'The slug of your test organization (also set LUMOAUTH_ORG_ID).',
      portalLabel: 'Organization portal',
      portalHref: portal,
    },
    {
      name: 'LUMOAUTH_API_KEY',
      present: Boolean(process.env.LUMOAUTH_API_KEY),
      required: true,
      description: 'API key of the organization (lmk_...) for the seed, the kill switch and the audit timeline.',
      portalLabel: 'Developer tools -> API keys',
      portalHref: `${portal}/settings/api-keys`,
    },
    {
      name: 'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
      present: Boolean(process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID),
      required: true,
      description: 'Client ID of the Havendesk Dashboard OAuth application (`npm run seed` creates it).',
      portalLabel: 'Applications',
      portalHref: `${portal}/applications`,
    },
    {
      name: 'LUMOAUTH_CLIENT_SECRET',
      present: Boolean(process.env.LUMOAUTH_CLIENT_SECRET),
      required: true,
      description: 'Client secret of the confidential Havendesk Dashboard OAuth application.',
      portalLabel: 'Applications',
      portalHref: `${portal}/applications`,
    },
    {
      name: 'LUMOAUTH_SECRET',
      present: Boolean(process.env.LUMOAUTH_SECRET && process.env.LUMOAUTH_SECRET.length >= 32),
      required: true,
      description: 'At least 32 characters used to seal the httpOnly session cookie (`npm run seed` generates it).',
      portalLabel: 'Applications',
      portalHref: `${portal}/applications`,
    },
    {
      name: 'AGENT_CLIENT_ID',
      present: Boolean(process.env.AGENT_CLIENT_ID),
      required: true,
      description: 'Agent ID (`agt_...`) of the agent Haven (`npm run seed` creates it).',
      portalLabel: 'AI Agents -> Agents',
      portalHref: `${portal}/agents`,
    },
    {
      name: 'AGENT_CLIENT_SECRET',
      present: Boolean(process.env.AGENT_CLIENT_SECRET),
      required: true,
      description: 'Client secret of Haven for OAuth client credentials and RFC 8693 token exchange.',
      portalLabel: 'AI Agents -> Agents',
      portalHref: `${portal}/agents`,
    },
    {
      name: 'TICKETING_MCP_SERVER_ID',
      present: Boolean(process.env.TICKETING_MCP_SERVER_ID),
      required: true,
      description: 'Registered MCP server ID (`mcp_...`) for the Havendesk Ticketing FastMCP server.',
      portalLabel: 'MCP Servers',
      portalHref: `${portal}/mcp-servers`,
    },
    {
      name: 'BILLING_MCP_SERVER_ID',
      present: Boolean(process.env.BILLING_MCP_SERVER_ID),
      required: true,
      description: 'Registered MCP server ID (`mcp_...`) for the Havendesk Billing FastMCP server.',
      portalLabel: 'MCP Servers',
      portalHref: `${portal}/mcp-servers`,
    },
    {
      name: 'LUMOAUTH_WEBHOOK_SECRET',
      present: Boolean(process.env.LUMOAUTH_WEBHOOK_SECRET),
      required: false,
      description: 'Optional. Checks the signature of the webhooks that LumoAuth sends.',
      portalLabel: 'Integrations -> Webhooks',
      portalHref: `${portal}/integrations?section=webhooks`,
    },
  ];

  const missingRequired = checks.filter((item) => item.required && !item.present);
  return {
    ready: missingRequired.length === 0,
    baseUrl,
    orgId,
    checks,
    missingRequired,
  };
}
