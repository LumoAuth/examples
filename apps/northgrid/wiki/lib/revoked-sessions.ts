import type { BackchannelLogoutRecord } from '@/lib/types';

// In-memory store for OIDC Back-Channel Logout notifications received from LumoAuth.
// In production across multiple Next.js instances, back this with Redis or a database.
const revokedSids = new Set<string>();
const revokedSubs = new Map<string, number>();
const recentLogouts: BackchannelLogoutRecord[] = [];

export function recordBackchannelLogout(entry: {
  sid: string | null;
  sub: string | null;
  jti: string | null;
  iatSeconds?: number;
}): void {
  if (entry.sid) {
    revokedSids.add(entry.sid);
  }
  if (entry.sub && !entry.sid) {
    // A logout token without `sid` ends every session of the person issued before this moment.
    revokedSubs.set(entry.sub, entry.iatSeconds ?? Math.floor(Date.now() / 1000));
  }
  recentLogouts.unshift({
    at: new Date().toISOString(),
    sid: entry.sid,
    sub: entry.sub,
    jti: entry.jti,
  });
  if (recentLogouts.length > 20) recentLogouts.length = 20;
}

export function isSessionRevoked(claims: {
  sid?: unknown;
  sub?: unknown;
  iat?: unknown;
}): boolean {
  const sid = typeof claims.sid === 'string' ? claims.sid : null;
  const sub = typeof claims.sub === 'string' ? claims.sub : null;
  const iat = typeof claims.iat === 'number' ? claims.iat : 0;

  if (sid && revokedSids.has(sid)) return true;
  if (sub && revokedSubs.has(sub)) {
    const revokedAt = revokedSubs.get(sub) ?? 0;
    if (iat <= revokedAt) return true;
  }
  return false;
}

export function listRecentBackchannelLogouts(): BackchannelLogoutRecord[] {
  return [...recentLogouts];
}
