/** Every sign-in asks only for `abac:read`: LumoAuth may then answer checks about the person. */
export const CAREPOINT_SCOPES = 'openid profile email abac:read';
/** An administrator asks for this scope separately, on the roster page. */
export const ROSTER_SCOPES = `${CAREPOINT_SCOPES} abac:write`;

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
  checks: ConfigCheckItem[];
  missingRequired: ConfigCheckItem[];
}

export function getCarepointConfig() {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://eu.app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const clientId = (process.env.LUMOAUTH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const sessionSecret = (process.env.LUMOAUTH_SECRET || '').trim();
  const portalKey = (process.env.PORTAL_KEY || '').trim();
  const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const recordsApiUrl = (process.env.RECORDS_API_URL || 'http://localhost:8000').replace(
    /\/+$/,
    '',
  );
  const webhookSecret = (process.env.BREAK_GLASS_WEBHOOK_SECRET || '').trim();
  const region: 'EU' | 'US' = baseUrl === 'https://eu.app.lumoauth.dev' ? 'EU' : 'US';

  return {
    baseUrl,
    region,
    orgId,
    clientId,
    clientSecret,
    sessionSecret,
    portalKey,
    appUrl,
    recordsApiUrl,
    webhookSecret,
  };
}

/** The settings of `@lumoauth/nextjs`. No page script uses a token, so there is no session route. */
export function getLumoConfig() {
  const cfg = getCarepointConfig();
  return {
    domain: cfg.baseUrl,
    orgId: cfg.orgId,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    secret: cfg.sessionSecret,
    redirectUri: `${cfg.appUrl}/api/auth/callback`,
    scope: CAREPOINT_SCOPES,
    sessionRoute: false,
  };
}

export function getConfigStatus(): ConfigStatus {
  const cfg = getCarepointConfig();
  // Without an organization, every link opens the start page of LumoAuth.
  const portal = (path: string) =>
    cfg.orgId ? `${cfg.baseUrl}/orgs/${cfg.orgId}/portal${path}` : cfg.baseUrl;

  const checks: ConfigCheckItem[] = [
    {
      name: 'LUMOAUTH_ORG_ID',
      required: true,
      present: Boolean(cfg.orgId),
      description:
        'Slug of your LumoAuth organization (create it in the EU region for GDPR residency).',
      portalLabel: 'Organization portal',
      portalHref: portal(''),
    },
    {
      name: 'LUMOAUTH_CLIENT_ID',
      required: true,
      present: Boolean(cfg.clientId),
      description:
        'OAuth client ID for the Carepoint Clinical Portal application (printed by `npm run seed`).',
      portalLabel: 'Applications',
      portalHref: portal('/applications'),
    },
    {
      name: 'LUMOAUTH_CLIENT_SECRET',
      required: true,
      present: Boolean(cfg.clientSecret),
      description: 'Confidential OAuth client secret used by the Next.js server callback route.',
      portalLabel: 'Applications',
      portalHref: portal('/applications'),
    },
    {
      name: 'LUMOAUTH_SECRET',
      required: true,
      present: cfg.sessionSecret.length >= 32,
      description: '32+ character secret that seals the httpOnly session cookie with AES-256-GCM.',
      portalLabel: 'Run npm run seed',
      portalHref: portal('/settings/api-keys'),
    },
    {
      name: 'PORTAL_KEY',
      required: true,
      present: cfg.portalKey.length >= 32,
      description:
        'Secret that the portal shows to the Records API, so that the API believes the address of the browser.',
      portalLabel: 'Run npm run seed',
      portalHref: portal('/settings/api-keys'),
    },
    {
      name: 'BREAK_GLASS_WEBHOOK_SECRET',
      required: true,
      present: Boolean(cfg.webhookSecret),
      description:
        'HMAC-SHA256 signing secret used to verify break-glass and LumoAuth webhook deliveries.',
      portalLabel: 'Webhooks',
      portalHref: portal('/integrations?section=webhooks'),
    },
  ];

  const missingRequired = checks.filter((item) => item.required && !item.present);

  return {
    ready: missingRequired.length === 0,
    baseUrl: cfg.baseUrl,
    region: cfg.region,
    orgId: cfg.orgId,
    checks,
    missingRequired,
  };
}
