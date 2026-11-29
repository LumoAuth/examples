import type { LumoAuthNextConfig } from '@lumoauth/nextjs/server';

export interface MissingSetting {
  name: string;
  reason: string;
  portalLabel: string;
  portalHref?: string;
  command?: string;
}

export interface PublicConfigStatus {
  ready: boolean;
  missing: MissingSetting[];
  baseUrl: string;
  idpOrgId: string;
  wikiOrgId: string;
  idpIssuer: string;
  wikiIssuer: string;
  wikiResourceUri: string;
  idpDelegationUrl: string;
  wikiDelegationUrl: string;
  idpAuditLogsUrl: string;
  wikiAuditLogsUrl: string;
}

export interface ServerConfig {
  baseUrl: string;
  idpOrgId: string;
  idpClientId: string;
  idpClientSecret: string;
  sessionSecret: string;
  idpIssuer: string;
  wikiOrgId: string;
  wikiIssuer: string;
  wikiClientId: string;
  wikiClientSecret: string;
  wikiResourceUri: string;
  wikiApiUrl: string;
}

function cleanUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

export function getPublicConfigStatus(): PublicConfigStatus {
  const env = process.env;
  const baseUrl = cleanUrl(
    env.NEXT_PUBLIC_LUMOAUTH_DOMAIN || env.LUMOAUTH_URL || 'https://app.lumoauth.dev',
  );
  const idpOrgId = (env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || '').trim();
  const idpClientId = (env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '').trim();
  const idpClientSecret = (env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const sessionSecret = (env.LUMOAUTH_SECRET || '').trim();
  const wikiOrgId = (env.WIKI_ORG_ID || '').trim();
  const wikiIssuer = cleanUrl(
    env.WIKI_ISSUER || (wikiOrgId ? `${baseUrl}/orgs/${wikiOrgId}/api/v1` : ''),
  );
  const wikiClientId = (env.WIKI_CLIENT_ID || '').trim();
  const wikiClientSecret = (env.WIKI_CLIENT_SECRET || '').trim();
  const wikiResourceUri = cleanUrl(env.WIKI_RESOURCE_URI || 'http://localhost:8001');

  const idpOrgPlaceholder = idpOrgId || '<org-a>';
  const wikiOrgPlaceholder = wikiOrgId || '<org-b>';

  const missing: MissingSetting[] = [];

  if (!idpOrgId) {
    missing.push({
      name: 'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
      reason: 'Slug of Organization A (the identity provider where employees sign in).',
      portalLabel: 'Open LumoAuth dashboard',
      portalHref: baseUrl,
    });
  }
  if (!idpClientId) {
    missing.push({
      name: 'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
      reason: 'Client ID of the confidential "Deskmate Assistant" app in Organization A.',
      portalLabel: 'Organization A Applications',
      portalHref: `${baseUrl}/orgs/${idpOrgPlaceholder}/portal/applications`,
    });
  }
  if (!idpClientSecret) {
    missing.push({
      name: 'LUMOAUTH_CLIENT_SECRET',
      reason: 'Client secret of "Deskmate Assistant" in Organization A (used for sign-in and ID-JAG token exchange).',
      portalLabel: 'Organization A Applications',
      portalHref: `${baseUrl}/orgs/${idpOrgPlaceholder}/portal/applications`,
    });
  }
  if (sessionSecret.length < 32) {
    missing.push({
      name: 'LUMOAUTH_SECRET',
      reason: 'At least 32 characters used by @lumoauth/nextjs to seal the httpOnly session cookie.',
      portalLabel: 'Generate locally',
      command: 'openssl rand -hex 32',
    });
  }
  if (!wikiIssuer) {
    missing.push({
      name: 'WIKI_ORG_ID',
      reason: 'Slug of Organization B (the Wiki authorization server), or set WIKI_ISSUER directly.',
      portalLabel: 'Organization B Cross-app access',
      portalHref: `${baseUrl}/orgs/${wikiOrgPlaceholder}/portal/delegation`,
    });
  }
  if (!wikiClientId) {
    missing.push({
      name: 'WIKI_CLIENT_ID',
      reason: 'Client ID of the confidential "Northwind Wiki" app in Organization B that redeems ID-JAGs.',
      portalLabel: 'Organization B Applications',
      portalHref: `${baseUrl}/orgs/${wikiOrgPlaceholder}/portal/applications`,
    });
  }
  if (!wikiClientSecret) {
    missing.push({
      name: 'WIKI_CLIENT_SECRET',
      reason: 'Client secret of "Northwind Wiki" in Organization B (used for the RFC 7523 jwt-bearer redemption).',
      portalLabel: 'Organization B Applications',
      portalHref: `${baseUrl}/orgs/${wikiOrgPlaceholder}/portal/applications`,
    });
  }

  const idpIssuer = idpOrgId ? `${baseUrl}/orgs/${idpOrgId}/api/v1` : '';

  return {
    ready: missing.length === 0,
    missing,
    baseUrl,
    idpOrgId,
    wikiOrgId,
    idpIssuer,
    wikiIssuer,
    wikiResourceUri,
    idpDelegationUrl: `${baseUrl}/orgs/${idpOrgPlaceholder}/portal/delegation`,
    wikiDelegationUrl: `${baseUrl}/orgs/${wikiOrgPlaceholder}/portal/delegation`,
    idpAuditLogsUrl: `${baseUrl}/orgs/${idpOrgPlaceholder}/portal/audit-logs`,
    wikiAuditLogsUrl: `${baseUrl}/orgs/${wikiOrgPlaceholder}/portal/audit-logs`,
  };
}

export function getServerConfig(): ServerConfig | null {
  const status = getPublicConfigStatus();
  if (!status.ready) return null;
  const env = process.env;
  return {
    baseUrl: status.baseUrl,
    idpOrgId: status.idpOrgId,
    idpClientId: env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID!.trim(),
    idpClientSecret: env.LUMOAUTH_CLIENT_SECRET!.trim(),
    sessionSecret: env.LUMOAUTH_SECRET!.trim(),
    idpIssuer: status.idpIssuer,
    wikiOrgId: status.wikiOrgId,
    wikiIssuer: status.wikiIssuer,
    wikiClientId: env.WIKI_CLIENT_ID!.trim(),
    wikiClientSecret: env.WIKI_CLIENT_SECRET!.trim(),
    wikiResourceUri: status.wikiResourceUri,
    wikiApiUrl: cleanUrl(env.WIKI_API_URL || status.wikiResourceUri),
  };
}

export function nextAuthOverrides(cfg: ServerConfig): Partial<LumoAuthNextConfig> {
  return {
    domain: cfg.baseUrl,
    orgId: cfg.idpOrgId,
    clientId: cfg.idpClientId,
    clientSecret: cfg.idpClientSecret,
    secret: cfg.sessionSecret,
    scope: 'openid profile email',
    // Keep all tokens (including the ID token) strictly on the server.
    sessionRoute: false,
  };
}
