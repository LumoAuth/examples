import 'server-only';

export const SUNDRY_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'abac:read',
].join(' ');

export function lumoBaseUrl(): string {
  return (
    process.env.LUMOAUTH_URL ||
    process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN ||
    'https://app.lumoauth.dev'
  ).replace(/\/+$/, '');
}

export function lumoOrgId(): string {
  return (
    process.env.LUMOAUTH_ORG_ID ||
    process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID ||
    ''
  ).trim();
}

export function lumoApiBase(): string {
  const org = lumoOrgId();
  if (!org) throw new Error('LUMOAUTH_ORG_ID is not set.');
  return `${lumoBaseUrl()}/orgs/${org}/api/v1`;
}

export function lumoAccountSecurityUrl(): string {
  const org = lumoOrgId() || '<org>';
  return `${lumoBaseUrl()}/orgs/${org}/account/security`;
}

export function lumoPortalUrl(path = ''): string {
  const org = lumoOrgId() || '<org>';
  const clean = path.replace(/^\/+/, '');
  return `${lumoBaseUrl()}/orgs/${org}/portal/${clean}`;
}

export function ordersApiUrl(): string {
  return (process.env.ORDERS_API_URL || 'http://localhost:4100').replace(/\/+$/, '');
}
