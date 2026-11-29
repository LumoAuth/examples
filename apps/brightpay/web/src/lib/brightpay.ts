import { AuthModule, decodeJws } from '@lumoauth/client';

export const PAYMENTS_API_URL = (
  import.meta.env.VITE_PAYMENTS_API_URL || 'http://localhost:8080'
).replace(/\/+$/, '');

export const CONSOLE_URL = (
  import.meta.env.VITE_CONSOLE_URL || 'http://localhost:8082'
).replace(/\/+$/, '');

export interface MissingSetting {
  name: string;
  description: string;
  portalUrl: string;
}

export interface BrightpayConfig {
  configured: boolean;
  missing: MissingSetting[];
  lumoAuthUrl: string;
  orgId: string;
  issuer: string;
  fapiClientId: string;
  resource: string;
  stepUpThresholdCents: number;
  stepUpMaxAgeSeconds: number;
  portalUrl: string;
  siemPortalUrl: string;
}

export interface PaymentRecord {
  id: string;
  payee: string;
  reference: string;
  amountCents: number;
  currency: string;
  channel: 'web-fapi2' | 'call-centre-ciba' | string;
  subject: string;
  acr?: string;
  amr?: string[];
  dpopJkt?: string;
  status: string;
  createdAt: string;
}

export interface SessionResponse {
  signedIn: boolean;
  subject?: string;
  email?: string;
  name?: string;
  acr?: string;
  amr?: string[];
  authTime?: number;
  scope?: string;
  dpopThumbprint?: string;
  expiresAt?: string;
  accessToken?: string;
  claims?: Record<string, unknown>;
  balanceCents: number;
  payments: PaymentRecord[];
}

export interface FlowStep {
  id: string;
  timestamp: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  token?: string;
  details?: Record<string, unknown>;
  docsHref?: string;
}

export interface StepUpChallenge {
  error: string;
  error_description?: string;
  acr_values?: string;
  max_age?: number;
  current_acr?: string;
}

export interface ReplayTestResult {
  test: string;
  label: string;
  status?: number;
  firstStatus?: number;
  secondStatus?: number;
  error: string;
  blocked: boolean;
}

export interface DecodedJwtView {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

/**
 * Decodes a compact JWS using `@lumoauth/client`'s `decodeJws` helper for
 * display in the "How this works" token inspector. Never verifies signatures.
 */
export function decodeTokenForDisplay(compact: string): DecodedJwtView | null {
  try {
    const parts = decodeJws(compact);
    if (!parts) return null;
    return { header: parts.header, payload: parts.payload };
  } catch {
    return null;
  }
}

/**
 * Builds an `@lumoauth/client` AuthModule instance for the active organization
 * so the browser can construct OIDC RP-initiated end-session URLs when signing out.
 */
export function createBrowserAuthModule(cfg: BrightpayConfig): AuthModule | null {
  if (!cfg.lumoAuthUrl || !cfg.orgId || !cfg.fapiClientId) return null;
  return new AuthModule({
    baseUrl: cfg.lumoAuthUrl,
    orgId: cfg.orgId,
    clientId: cfg.fapiClientId,
  });
}

export function parseWwwAuthenticate(header: string | null): Record<string, string> {
  if (!header) return {};
  const entries = [...header.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]);
  return Object.fromEntries(entries);
}

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(cents / 100);
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${PAYMENTS_API_URL}${path}`, {
    credentials: 'include',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T;
  if (!res.ok) {
    const message =
      typeof data === 'object' && data !== null && 'error_description' in data
        ? String((data as Record<string, unknown>).error_description)
        : `HTTP ${res.status}`;
    throw new Error(message);
  }
  return data;
}

export function fetchConfig(): Promise<BrightpayConfig> {
  return apiJson<BrightpayConfig>('/api/config');
}

export function fetchSession(): Promise<SessionResponse> {
  return apiJson<SessionResponse>('/api/session');
}

export function fetchTrace(): Promise<{ steps: FlowStep[] }> {
  return apiJson<{ steps: FlowStep[] }>('/api/trace');
}

export function clearTrace(): Promise<{ cleared: boolean }> {
  return apiJson<{ cleared: boolean }>('/api/trace', { method: 'DELETE' });
}

export function startFapiSignIn(options?: {
  acr_values?: string;
  max_age?: number;
  pending_payment?: { payee: string; reference: string; amountCents: number };
}): Promise<{ authorizeUrl: string; requestUri: string; expiresIn: number; dpopThumbprint: string }> {
  return apiJson('/api/auth/start', {
    method: 'POST',
    body: JSON.stringify(options ?? {}),
  });
}

export async function submitPayment(payload: {
  payee: string;
  reference: string;
  amountCents: number;
}): Promise<
  | { ok: true; payment: PaymentRecord; balanceCents: number }
  | { ok: false; status: number; stepUp?: StepUpChallenge; error: string }
> {
  const res = await fetch(`${PAYMENTS_API_URL}/api/bff/pay`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (res.ok) {
    return {
      ok: true,
      payment: body.payment as PaymentRecord,
      balanceCents: Number(body.balanceCents ?? 0),
    };
  }
  const challenge = parseWwwAuthenticate(res.headers.get('www-authenticate'));
  if (
    res.status === 401 &&
    (challenge.error === 'insufficient_user_authentication' ||
      body.error === 'insufficient_user_authentication')
  ) {
    return {
      ok: false,
      status: res.status,
      error: String(body.error_description || challenge.error_description || 'Step-up required'),
      stepUp: {
        error: 'insufficient_user_authentication',
        error_description: String(body.error_description || challenge.error_description || ''),
        acr_values: String(challenge.acr_values || body.acr_values || 'urn:lumoauth:acr:mfa'),
        max_age: Number(challenge.max_age || body.max_age || 300),
        current_acr: typeof body.current_acr === 'string' ? body.current_acr : undefined,
      },
    };
  }
  return {
    ok: false,
    status: res.status,
    error: String(body.error_description || body.error || `HTTP ${res.status}`),
  };
}

export function runReplayTests(): Promise<{ results: ReplayTestResult[] }> {
  return apiJson('/api/bff/replay-test', { method: 'POST' });
}

export function introspectSessionToken(): Promise<Record<string, unknown>> {
  return apiJson('/api/bff/introspect', { method: 'POST' });
}

export function logoutSession(): Promise<{ signedOut: boolean }> {
  return apiJson('/api/auth/logout', { method: 'POST' });
}

export function fetchAuditEvents(): Promise<{
  available: boolean;
  events: Array<Record<string, unknown>>;
  note?: string;
}> {
  return apiJson('/api/audit-events');
}
