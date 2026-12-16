import 'server-only';

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { auth } from '@lumoauth/nextjs/server';
import {
  CAREPOINT_SCOPES,
  ROSTER_SCOPES,
  getCarepointConfig,
  getConfigStatus,
  getLumoConfig,
} from './config';

/**
 * Two actions need a stronger token than the normal session. Each one starts
 * its own sign-in and keeps the token in its own short-lived cookie.
 */
export const ELEVATIONS = {
  break_glass: { cookie: 'carepoint_break_glass', scope: CAREPOINT_SCOPES },
  roster: { cookie: 'carepoint_roster', scope: ROSTER_SCOPES },
} as const;

export type Elevation = keyof typeof ELEVATIONS;
export const PENDING_COOKIE = 'carepoint_pending';
export const ELEVATED_MAX_AGE = 3600;

interface ElevatedToken {
  accessToken: string;
  expiresAt: number;
}

export interface PendingElevation {
  purpose: Elevation;
  codeVerifier: string;
  state: string;
  returnTo: string;
  userId: string;
}

const deriveKey = (secret: string): Buffer => createHash('sha256').update(secret).digest();

/** AES-256-GCM. `context` names the cookie, so one sealed value cannot replace another. */
export function seal(payload: unknown, secret: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv).setAAD(Buffer.from(context));
  const sealed = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return [iv, sealed, cipher.getAuthTag()].map((part) => part.toString('base64url')).join('.');
}

export function unseal<T>(raw: string | undefined, secret: string, context: string): T | null {
  if (!raw || secret.length < 32) return null;
  const [iv, sealed, tag] = raw.split('.').map((part) => Buffer.from(part, 'base64url'));
  if (!iv || !sealed || tag?.length !== 16) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), iv);
    decipher.setAAD(Buffer.from(context)).setAuthTag(tag);
    return JSON.parse(
      Buffer.concat([decipher.update(sealed), decipher.final()]).toString('utf8'),
    ) as T;
  } catch {
    return null;
  }
}

export function cookie(name: string, value: string, maxAge: number): string {
  const secure = getCarepointConfig().appUrl.startsWith('https:') ? '; Secure' : '';
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax; HttpOnly${secure}`;
}

type Claims = Record<string, unknown>;

export function decodeJwt(token: string): { header: Claims; payload: Claims } | null {
  try {
    const [header, payload] = token
      .split('.')
      .slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Claims);
    return header && payload ? { header, payload } : null;
  } catch {
    return null;
  }
}

/** The tokens that a request may use: the elevated one while it is valid, or the session's. */
async function activeToken(purpose?: Elevation): Promise<string | null> {
  const session = await auth(getLumoConfig());
  const sessionToken = session.getToken();
  if (!session.isSignedIn || !sessionToken) return null;
  if (!purpose) return sessionToken;

  const { cookie: name } = ELEVATIONS[purpose];
  const elevated = unseal<ElevatedToken>(
    (await cookies()).get(name)?.value,
    getCarepointConfig().sessionSecret,
    name,
  );
  const valid =
    elevated &&
    elevated.expiresAt > Date.now() + 15_000 &&
    decodeJwt(elevated.accessToken)?.payload.sub === session.userId;
  return valid ? elevated.accessToken : sessionToken;
}

/** A request that changes something must come from a page of this application. */
export function refuseOtherSites(request: Request): Response | null {
  if (request.headers.get('origin') === new URL(getCarepointConfig().appUrl).origin) return null;
  return Response.json({ error: 'cross_site_request' }, { status: 403 });
}

/**
 * The address of the browser, as the last proxy in front of this server saw it.
 * Without such a proxy, Next.js puts the address of the connection here.
 */
function clientAddress(request: Request): string {
  return (request.headers.get('x-forwarded-for') ?? '').split(',').pop()?.trim() ?? '';
}

export interface ApiAnswer {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

/** Calls the Records API as the signed-in person. Answers 401 without a session. */
export async function callRecordsApi(
  request: Request,
  path: string,
  options: { purpose?: Elevation; body?: unknown } = {},
): Promise<ApiAnswer & { claims: ReturnType<typeof decodeJwt> }> {
  if (!getConfigStatus().ready) {
    return {
      status: 503,
      body: { error: 'carepoint_unconfigured' },
      headers: new Headers(),
      claims: null,
    };
  }
  const cfg = getCarepointConfig();
  const token = await activeToken(options.purpose);
  if (!token) {
    return {
      status: 401,
      body: { error: 'unauthenticated' },
      headers: new Headers(),
      claims: null,
    };
  }
  try {
    const upstream = await fetch(`${cfg.recordsApiUrl}${path}`, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'X-Portal-Key': cfg.portalKey,
        'X-Client-Address': clientAddress(request),
        'X-View-From-Outside':
          new URL(request.url).searchParams.get('view') === 'outside' ? '1' : '0',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
    });
    const parsed = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
    // FastAPI puts its errors under `detail`.
    const detail = parsed.detail;
    const body =
      detail && typeof detail === 'object' && !Array.isArray(detail)
        ? (detail as Record<string, unknown>)
        : Array.isArray(detail)
          ? { error: 'invalid_request', error_description: 'The Records API refused the input.' }
          : parsed;
    // The page shows the claims of the token. The token itself stays on this server.
    return { status: upstream.status, body, headers: upstream.headers, claims: decodeJwt(token) };
  } catch {
    return {
      status: 502,
      body: {
        error: 'records_api_unreachable',
        error_description: `The Records API does not answer at ${cfg.recordsApiUrl}.`,
      },
      headers: new Headers(),
      claims: null,
    };
  }
}
