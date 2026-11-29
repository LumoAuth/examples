export interface MissingSetting {
  name: string;
  reason: string;
  portalHref?: string;
  portalLabel?: string;
  command?: string;
}

export interface PublicConfigStatus {
  ready: boolean;
  domain: string;
  orgId: string;
  erpBrowserUrl: string;
  erpInternalUrl: string;
  portalBase: string;
  ldapPortalUrl: string;
  samlCreateUrl: string;
  signingKeysPortalUrl: string;
  integrationsPortalUrl: string;
  hrisPortalUrl: string;
  missing: MissingSetting[];
}

export function getConfigStatus(): PublicConfigStatus {
  const domain = (process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || '').trim();
  const clientId = (process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const secret = (process.env.LUMOAUTH_SECRET || '').trim();

  const portalSlug = orgId || '<org>';
  const portalBase = `${domain}/orgs/${encodeURIComponent(portalSlug)}/portal`;

  const missing: MissingSetting[] = [];

  if (!orgId) {
    missing.push({
      name: 'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
      reason: 'The slug of your LumoAuth organization (matches LUMOAUTH_ORG_ID).',
      portalHref: `${domain}/`,
      portalLabel: 'Open LumoAuth Portal',
    });
  }
  if (!clientId) {
    missing.push({
      name: 'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
      reason: 'Client ID of the "Northgrid Wiki" OIDC application. Created automatically by `npm run seed`.',
      portalHref: `${portalBase}/applications`,
      portalLabel: 'Open Applications',
      command: 'npm run seed',
    });
  }
  if (!clientSecret) {
    missing.push({
      name: 'LUMOAUTH_CLIENT_SECRET',
      reason: 'Client secret of the confidential "Northgrid Wiki" application. Printed once by `npm run seed`.',
      portalHref: `${portalBase}/applications`,
      portalLabel: 'Open Applications',
      command: 'npm run seed',
    });
  }
  if (secret.length < 32) {
    missing.push({
      name: 'LUMOAUTH_SECRET',
      reason: 'At least 32 characters used by `@lumoauth/nextjs` to encrypt the httpOnly session cookie.',
      command: 'npm run seed',
    });
  }

  const erpInternalUrl = (process.env.ERP_SP_URL || 'http://localhost:4100').replace(/\/+$/, '');
  const erpBrowserUrl = (
    process.env.ERP_PUBLIC_BROWSER_URL ||
    process.env.ERP_PUBLIC_URL ||
    'http://localhost:4100'
  ).replace(/\/+$/, '');

  return {
    ready: missing.length === 0,
    domain,
    orgId,
    erpBrowserUrl,
    erpInternalUrl,
    portalBase,
    ldapPortalUrl: `${portalBase}/ldap/create`,
    samlCreateUrl: `${portalBase}/applications/saml/create`,
    signingKeysPortalUrl: `${portalBase}/signing-keys`,
    integrationsPortalUrl: `${portalBase}/integrations`,
    hrisPortalUrl: `${portalBase}/integrations/hris`,
    missing,
  };
}
