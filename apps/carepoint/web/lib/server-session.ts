import 'server-only';

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { auth } from '@lumoauth/nextjs/server';
import { getCarepointConfig } from './config';

export const STEP_UP_SESSION_COOKIE = 'carepoint_stepup_token';
export const STEP_UP_PKCE_COOKIE = 'carepoint_stepup_pkce';

export interface StepUpTokenRecord {
  accessToken: string;
  expiresAt: number;
  authTime: number | null;
  acr: string | null;
}

export interface StepUpPkceState {
  codeVerifier: string;
  state: string;
  returnTo: string;
  redirectUri: string;
}

function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

export function sealPayload(payload: unknown, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${encrypted.toString('base64url')}.${tag.toString('base64url')}`;
}

export function unsealPayload<T>(raw: string | undefined, secret: string): T | null {
  if (!raw || !secret) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const encrypted = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

/**
 * Resolves the active access token for server-to-API calls.
 * Prefers a fresh RFC 9470 stepped-up token when present and not expired,
 * otherwise uses the sealed `@lumoauth/nextjs` session token from `auth()`.
 */
export async function getActiveAccessToken(): Promise<{
  token: string | null;
  source: 'step_up' | 'session' | null;
  userId: string | null;
}> {
  const cfg = getCarepointConfig();
  const jar = await cookies();
  const stepUpRaw = jar.get(STEP_UP_SESSION_COOKIE)?.value;
  const stepUp = unsealPayload<StepUpTokenRecord>(stepUpRaw, cfg.sessionSecret);
  const baseAuth = await auth();

  if (stepUp && stepUp.expiresAt > Date.now() + 15_000) {
    const claims = decodeJwtPayload(stepUp.accessToken);
    const sub = typeof claims?.sub === 'string' ? claims.sub : baseAuth.userId;
    if (!baseAuth.userId || sub === baseAuth.userId) {
      return { token: stepUp.accessToken, source: 'step_up', userId: sub };
    }
  }

  const sessionToken = baseAuth.getToken();
  if (baseAuth.isSignedIn && sessionToken) {
    return { token: sessionToken, source: 'session', userId: baseAuth.userId };
  }

  return { token: null, source: null, userId: null };
}

export function resolveRequestOrigin(request: Request): string {
  const proto =
    request.headers.get('x-forwarded-proto') ||
    new URL(request.url).protocol.replace(/:$/, '');
  const host =
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    new URL(request.url).host;
  return `${proto}://${host}`;
}
