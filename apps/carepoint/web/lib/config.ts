export const CAREPOINT_SCOPES = 'openid profile email abac:read abac:write';

export interface ConfigCheckItem {
  name: string;
  required: boolean;
  present: boolean;
  description: string;
  portalLabel: string;
  portalHref: string;
}

export interface ConfigStatus {
  ready: boolean;
  baseUrl: string;
  region: 'EU' | 'US';
  orgId: string;
  recordsApiUrl: string;
  checks: ConfigCheckItem[];
  missingRequired: ConfigCheckItem[];
}

export function getCarepointConfig() {
  const baseUrl = (
    process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN ||
    process.env.LUMOAUTH_URL ||
    'https://eu.app.lumoauth.dev'
  ).replace(/\/+$/, '');
  const orgId = (
    process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID ||
    process.env.LUMOAUTH_ORG_ID ||
    ''
  ).trim();
  const clientId = (
    process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID ||
    process.env.LUMOAUTH_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const sessionSecret = (process.env.LUMOAUTH_SECRET || '').trim();
  const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();
  const recordsApiUrl = (
    process.env.RECORDS_API_URL ||
    process.env.NEXT_PUBLIC_RECORDS_API_URL ||
    'http://localhost:8000'
  ).replace(/\/+$/, '');
  const recordsApiResource = (process.env.RECORDS_API_RESOURCE || '').trim();
  const webhookSecret = (process.env.BREAK_GLASS_WEBHOOK_SECRET || '').trim();
  const region: 'EU' | 'US' = baseUrl.includes('eu.app.lumoauth.dev') ? 'EU' : 'US';

  return {
    baseUrl,
    region,
    orgId,
    clientId,
    clientSecret,
    sessionSecret,
    apiKey,
    recordsApiUrl,
    recordsApiResource,
    webhookSecret,
  };
}

export function getConfigStatus(): ConfigStatus {
  const cfg = getCarepointConfig();
  const orgSlug = cfg.orgId || '<org>';
  const portalBase = `${cfg.baseUrl}/orgs/${orgSlug}/portal`;

  const checks: ConfigCheckItem[] = [
    {
      name: 'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
      required: true,
      present: Boolean(cfg.orgId),
      description: 'Slug of your LumoAuth organization (create it in the EU region for GDPR residency).',
      portalLabel: 'Organization portal',
      portalHref: portalBase,
    },
    {
      name: 'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
      required: true,
      present: Boolean(cfg.clientId),
      description: 'OAuth client ID for the Carepoint Clinical Portal application (printed by `npm run seed`).',
      portalLabel: 'Applications',
      portalHref: `${portalBase}/applications`,
    },
    {
      name: 'LUMOAUTH_CLIENT_SECRET',
      required: true,
      present: Boolean(cfg.clientSecret),
      description: 'Confidential OAuth client secret used by the Next.js server callback route.',
      portalLabel: 'Applications',
      portalHref: `${portalBase}/applications`,
    },
    {
      name: 'LUMOAUTH_SECRET',
      required: true,
      present: cfg.sessionSecret.length >= 32,
      description: '32+ character secret that seals the httpOnly session cookie with AES-256-GCM.',
      portalLabel: 'Run npm run seed',
      portalHref: `${portalBase}/settings/api-keys`,
    },
    {
      name: 'LUMOAUTH_API_KEY',
      required: false,
      present: Boolean(cfg.apiKey),
      description: 'Organization API key for seeding, applying ABAC policies, and reading LumoAuth audit logs.',
      portalLabel: 'API keys',
      portalHref: `${portalBase}/settings/api-keys`,
    },
    {
      name: 'BREAK_GLASS_WEBHOOK_SECRET',
      required: false,
      present: Boolean(cfg.webhookSecret),
      description: 'HMAC-SHA256 signing secret used to verify break-glass and LumoAuth webhook deliveries.',
      portalLabel: 'Webhooks',
      portalHref: `${portalBase}/integrations/webhooks`,
    },
  ];

  const missingRequired = checks.filter((item) => item.required && !item.present);

  return {
    ready: missingRequired.length === 0,
    baseUrl: cfg.baseUrl,
    region: cfg.region,
    orgId: cfg.orgId,
    recordsApiUrl: cfg.recordsApiUrl,
    checks,
    missingRequired,
  };
}
