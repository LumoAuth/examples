import 'server-only';

import { cookies, headers } from 'next/headers';
import {
  REFRESHED_SESSION_HEADER,
  SESSION_COOKIE,
  isSessionLive,
  type ServerSession,
} from '@lumoauth/nextjs/server';

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const raw = Buffer.from(padded, 'base64');
  const copy = new Uint8Array(new ArrayBuffer(raw.byteLength));
  copy.set(raw);
  return copy;
}

async function unsealCookie(value: string | undefined, secret: string): Promise<ServerSession | null> {
  if (!value || secret.length < 32) return null;
  const parts = value.split('.');
  if (parts.length !== 2) return null;
  try {
    const iv = base64UrlToBytes(parts[0]);
    const ciphertext = base64UrlToBytes(parts[1]);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
    const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['decrypt']);
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plaintext)) as ServerSession;
  } catch {
    return null;
  }
}

/**
 * Reads the server-side `ServerSession` that `@lumoauth/nextjs` sealed into the
 * encrypted `lumo_session` httpOnly cookie, so server routes can obtain the
 * employee's Organization A ID token for RFC 8693 token exchange without ever
 * exposing the raw ID token to browser JavaScript.
 */
export async function readServerSession(secret: string): Promise<ServerSession | null> {
  const hdrs = await headers();
  const jar = await cookies();
  const fromHeader = await unsealCookie(hdrs.get(REFRESHED_SESSION_HEADER) ?? undefined, secret);
  const session = fromHeader ?? (await unsealCookie(jar.get(SESSION_COOKIE)?.value, secret));
  return isSessionLive(session) ? session : null;
}
