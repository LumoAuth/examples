export interface MissingSetting {
  name: string;
  reason: string;
  portalHref?: string;
  portalLabel?: string;
  command?: string;
}

export interface PublicConfigStatus {
  configured: boolean;
  missing: MissingSetting[];
  lumoauthUrl: string;
  orgId: string;
  apiUrl: string;
  portalBase: string;
  samlPortalUrl: string;
  oidcPortalUrl: string;
  scimPortalUrl: string;
  webhooksPortalUrl: string;
  b2bPortalPrefix: string;
  samlIdpUrl: string;
}

export function getPublicConfig(): PublicConfigStatus {
  const lumoauthUrl = (
    process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN ||
    process.env.LUMOAUTH_URL ||
    'https://app.lumoauth.dev'
  ).replace(/\/+$/, '');
  const orgId = (
    process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID ||
    process.env.LUMOAUTH_ORG_ID ||
    ''
  ).trim();
  const customDomain = (process.env.NEXT_PUBLIC_LUMOAUTH_CUSTOM_DOMAIN || '').trim();
  const clientId = (
    process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID ||
    process.env.LUMOAUTH_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const secret = (process.env.LUMOAUTH_SECRET || '').trim();
  const apiUrl = (process.env.CORETABLE_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
  const samlIdpUrl = (process.env.SAML_IDP_URL || 'http://localhost:8080').replace(/\/+$/, '');

  const orgPlaceholder = orgId || '<org>';
  const portalBase = `${lumoauthUrl}/orgs/${orgPlaceholder}/portal`;

  const missing: MissingSetting[] = [];

  if (!orgId && !customDomain) {
    missing.push({
      name: 'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
      reason: 'Slug of your LumoAuth sandbox organization (for example coretable-sandbox).',
      portalHref: `${lumoauthUrl}/`,
      portalLabel: 'Create or select an organization',
    });
  }

  if (!clientId) {
    missing.push({
      name: 'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
      reason: 'OAuth client ID of the confidential "Coretable Web" application with JWT access tokens.',
      portalHref: `${portalBase}/applications`,
      portalLabel: 'Open Applications',
      command: 'npm run seed',
    });
  }

  if (!clientSecret) {
    missing.push({
      name: 'LUMOAUTH_CLIENT_SECRET',
      reason: 'Client secret of "Coretable Web" used on the server for code exchange and live token introspection.',
      portalHref: `${portalBase}/applications`,
      portalLabel: 'Open Applications',
      command: 'npm run seed',
    });
  }

  if (!secret || secret.length < 32) {
    missing.push({
      name: 'LUMOAUTH_SECRET',
      reason: 'At least 32 characters used by @lumoauth/nextjs to encrypt the httpOnly session cookie.',
      command: 'openssl rand -hex 32',
    });
  }

  return {
    configured: missing.length === 0,
    missing,
    lumoauthUrl,
    orgId,
    apiUrl,
    portalBase,
    samlPortalUrl: `${portalBase}/saml-idps/new`,
    oidcPortalUrl: `${portalBase}/oidc-idps/new`,
    scimPortalUrl: `${portalBase}/integrations/scim`,
    webhooksPortalUrl: `${portalBase}/integrations?section=webhooks`,
    b2bPortalPrefix: `${lumoauthUrl}/b2b/${orgPlaceholder}`,
    samlIdpUrl,
  };
}
