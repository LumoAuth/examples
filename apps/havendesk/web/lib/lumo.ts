/**
 * Server-side helpers for talking to the LumoAuth organization API and the
 * local Haven LangGraph runner. Never imported in browser bundles.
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
  const org = process.env.LUMOAUTH_ORG_ID || process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || '';
  if (!org) throw new Error('LUMOAUTH_ORG_ID is not set.');
  return org;
}

export function lumoApiBase(): string {
  return `${lumoBaseUrl()}/orgs/${lumoOrgId()}/api/v1`;
}

export function havenAgentUrl(): string {
  return (process.env.HAVEN_AGENT_URL || 'http://localhost:8003').replace(/\/+$/, '');
}

export const HAVENDESK_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'jit:approve',
  'tickets:read',
  'tickets:write',
  'billing:read',
  'billing:refund',
].join(' ');

/**
 * Calls a LumoAuth Admin API endpoint using the organization's API key.
 * Used for support-lead controls (agent status, kill switch, audit logs).
 */
export async function lumoAdminFetch<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T }> {
  const apiKey = process.env.LUMOAUTH_API_KEY;
  if (!apiKey) {
    throw new Error('LUMOAUTH_API_KEY is not set.');
  }
  const response = await fetch(`${lumoApiBase()}${path}`, {
    ...init,
    cache: 'no-store',
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {}
  return { ok: response.ok, status: response.status, data: parsed as T };
}

/**
 * Calls a user-scoped LumoAuth endpoint using the signed-in person's bearer token.
 * Required for JIT approvals (`jit:approve` is never granted to API keys).
 */
export async function lumoUserFetch<T = unknown>(
  accessToken: string,
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T }> {
  const response = await fetch(`${lumoApiBase()}${path}`, {
    ...init,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {}
  return { ok: response.ok, status: response.status, data: parsed as T };
}
