export interface MissingSetting {
  name: string;
  reason: string;
  command?: string;
  portalHref?: string;
  portalLabel?: string;
}

export interface AppConfig {
  lumoAuthUrl: string;
  orgId: string;
  clientId: string;
  apiUrl: string;
  householdId: string;
  portalBase: string;
  accountAppsUrl: string;
  householdUrl: string;
  missing: MissingSetting[];
  isComplete: boolean;
}

export function loadConfig(): AppConfig {
  const lumoAuthUrl = (import.meta.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (import.meta.env.LUMOAUTH_ORG_ID || '').trim();
  const clientId = (import.meta.env.LUMOAUTH_CLIENT_ID || '').trim();
  const apiUrl = (import.meta.env.API_URL || 'http://localhost:4100').replace(/\/+$/, '');
  const householdId = (import.meta.env.HOUSEHOLD_ID || 'northwind-home').trim();

  const portalOrg = orgId || '<org>';
  const portalBase = `${lumoAuthUrl}/orgs/${portalOrg}/portal`;
  const accountAppsUrl = `${lumoAuthUrl}/account/consents`;
  const householdUrl = `${apiUrl}/household`;

  const missing: MissingSetting[] = [];

  if (!orgId) {
    missing.push({
      name: 'LUMOAUTH_ORG_ID',
      reason: 'Slug of your LumoAuth sandbox organization (found in the portal address).',
      portalHref: lumoAuthUrl,
      portalLabel: 'Open LumoAuth dashboard',
    });
  }

  if (!clientId) {
    missing.push({
      name: 'LUMOAUTH_CLIENT_ID',
      reason:
        'Client ID of the public "Kinocast Living Room TV" application with the device grant and refresh tokens enabled.',
      command: 'npm run seed',
      portalHref: `${portalBase}/applications`,
      portalLabel: 'View applications in portal',
    });
  }

  return {
    lumoAuthUrl,
    orgId,
    clientId,
    apiUrl,
    householdId,
    portalBase,
    accountAppsUrl,
    householdUrl,
    missing,
    isComplete: missing.length === 0,
  };
}
