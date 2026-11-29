/**
 * Server-only LumoAuth & local service helpers for Concierge's Next.js app.
 */
import 'server-only';

export function lumoBaseUrl(): string {
  return (
    process.env.LUMOAUTH_URL ||
    process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN ||
    'https://app.lumoauth.dev'
  ).replace(/\/+$/, '');
}

export function lumoOrgId(): string {
  return process.env.LUMOAUTH_ORG_ID || process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || '';
}

export function lumoApiBase(): string {
  return `${lumoBaseUrl()}/orgs/${lumoOrgId()}/api/v1`;
}

export function conciergeAgentUrl(): string {
  return (process.env.CONCIERGE_AGENT_URL || 'http://localhost:4101').replace(/\/+$/, '');
}

export function accountUrls() {
  const base = lumoBaseUrl();
  const org = lumoOrgId() || '<org>';
  return {
    connections: `${base}/account/connections`,
    myAgents: `${base}/account/my-agents`,
    security: `${base}/account/security`,
    portalConnections: `${base}/orgs/${org}/portal/connections`,
    portalApprovals: `${base}/orgs/${org}/portal/approvals`,
    portalAgents: `${base}/orgs/${org}/portal/agents`,
    portalAudit: `${base}/orgs/${org}/portal/audit-logs`,
  };
}

export const CONCIERGE_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'calendar:read',
  'calendar:write',
  'travel:search',
  'travel:book',
].join(' ');
