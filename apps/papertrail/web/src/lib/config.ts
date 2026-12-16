export interface MissingSetting {
  name: string;
  reason: string;
  portalHref?: string;
  portalLabel?: string;
  command?: string;
}

export interface AppConfig {
  lumoauthUrl: string;
  orgId: string;
  clientId: string;
  apiUrl: string;
  apiAudience: string;
  portalBase: string;
  demoEmails: string[];
  missing: MissingSetting[];
  isReady: boolean;
}

export function getAppConfig(): AppConfig {
  const lumoauthUrl = (import.meta.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').trim().replace(/\/+$/, '');
  const orgId = (import.meta.env.LUMOAUTH_ORG_ID || '').trim();
  const clientId = (import.meta.env.LUMOAUTH_CLIENT_ID || '').trim();
  const apiUrl = (import.meta.env.API_URL || 'http://localhost:8000').trim().replace(/\/+$/, '');
  const apiAudience = (import.meta.env.API_AUDIENCE || apiUrl).trim().replace(/\/+$/, '');
  const orgSegment = orgId || '<org>';
  const portalBase = `${lumoauthUrl}/orgs/${orgSegment}/portal`;

  const missing: MissingSetting[] = [];
  if (!orgId) {
    missing.push({
      name: 'LUMOAUTH_ORG_ID',
      reason: 'The slug of your LumoAuth sandbox or workspace organization (for example, northwind-sandbox).',
      portalHref: lumoauthUrl,
      portalLabel: 'Open LumoAuth console',
    });
  }
  if (!clientId) {
    missing.push({
      name: 'LUMOAUTH_CLIENT_ID',
      reason: 'The client ID of the public PKCE application "Papertrail Web" with JWT access tokens.',
      portalHref: `${portalBase}/applications`,
      portalLabel: 'Open Applications in portal',
      command: 'npm run seed',
    });
  }

  return {
    lumoauthUrl,
    orgId,
    clientId,
    apiUrl,
    apiAudience,
    portalBase,
    demoEmails: (import.meta.env.DEMO_EMAILS || '').split(',').filter(Boolean),
    missing,
    isReady: missing.length === 0,
  };
}
