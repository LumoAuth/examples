/**
 * Checks Concierge environment settings on the server and maps every missing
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
      name: 'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
      present: Boolean(process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID),
      required: true,
      description: 'Client ID of the Concierge App OAuth application (`npm run seed` creates it).',
      portalLabel: 'Applications',
      portalHref: `${portal}/applications`,
    },
    {
      name: 'LUMOAUTH_CLIENT_SECRET',
      present: Boolean(process.env.LUMOAUTH_CLIENT_SECRET),
      required: true,
      description: 'Client secret of the confidential Concierge App OAuth application.',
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
      name: 'LUMOAUTH_AGENT_CLIENT_ID',
      present: Boolean(process.env.LUMOAUTH_AGENT_CLIENT_ID),
      required: true,
      description: 'Agent ID (`agt_...`) of Concierge with delegation enabled and a daily budget.',
      portalLabel: 'AI Agents -> Agents',
      portalHref: `${portal}/agents`,
    },
    {
      name: 'LUMOAUTH_AGENT_CLIENT_SECRET',
      present: Boolean(process.env.LUMOAUTH_AGENT_CLIENT_SECRET),
      required: true,
      description: 'Client secret of Concierge for token exchange, approvals, and the Token Vault.',
      portalLabel: 'AI Agents -> Agents',
      portalHref: `${portal}/agents`,
    },
    {
      name: 'TRAVEL_MCP_SERVER_ID',
      present: Boolean(process.env.TRAVEL_MCP_SERVER_ID),
      required: true,
      description: 'Registered MCP server ID (`mcp_...`) for the Travel & Calendar MCP server.',
      portalLabel: 'MCP Servers',
      portalHref: `${portal}/mcp-servers`,
    },
    {
      name: 'CALENDAR_CONNECTION_ID',
      present: Boolean(process.env.CALENDAR_CONNECTION_ID),
      required: true,
      description: 'Connection ID (`conn_...`) of Northwind Calendar. README.md shows how to make the connection.',
      portalLabel: 'AI Agents -> Connections',
      portalHref: `${portal}/connections/create`,
    },
    {
      name: 'TRAVEL_CONNECTION_ID',
      present: Boolean(process.env.TRAVEL_CONNECTION_ID),
      required: true,
      description: 'Connection ID (`conn_...`) of Globex Travel. README.md shows how to make the connection.',
      portalLabel: 'AI Agents -> Connections',
      portalHref: `${portal}/connections/create`,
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
