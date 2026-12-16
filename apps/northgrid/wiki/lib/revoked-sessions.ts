import type { BackchannelLogoutRecord } from '@/lib/types';

// In-memory store for OIDC Back-Channel Logout notifications received from LumoAuth.
// Next.js bundles a page and a route handler separately, so each has its own copy of
// the variables of this file. `globalThis` gives both the same store. With more than
// one server, or to keep the store over a restart, use Redis or a database.
interface RevocationStore {
  /** User ID -> time of the last logout token, in seconds. */
  endedAt: Map<string, number>;
  recent: BackchannelLogoutRecord[];
}

const globalStore = globalThis as typeof globalThis & { northgridRevocations?: RevocationStore };
const store: RevocationStore = (globalStore.northgridRevocations ??= { endedAt: new Map(), recent: [] });

/**
 * Ends the Wiki sessions of a person. The logout token also names one session (`sid`),
 * but the access token of the Wiki does not carry that value. So the Wiki ends every
 * session of the person that started before the logout, on all devices.
 */
export function recordBackchannelLogout(entry: {
  sid: string | null;
  sub: string;
  jti: string | null;
  iatSeconds: number;
}): void {
  store.endedAt.set(entry.sub, Math.max(entry.iatSeconds, store.endedAt.get(entry.sub) ?? 0));
  store.recent.unshift({ at: new Date().toISOString(), sid: entry.sid, sub: entry.sub, jti: entry.jti });
  if (store.recent.length > 20) store.recent.length = 20;
}

/** `auth_time` is the time of the sign-in. It stays the same when the token is refreshed. */
export function isSessionRevoked(claims: { sub?: unknown; auth_time?: unknown }): boolean {
  const endedAt = typeof claims.sub === 'string' ? store.endedAt.get(claims.sub) : undefined;
  if (endedAt === undefined) return false;
  return typeof claims.auth_time !== 'number' || claims.auth_time <= endedAt;
}

export function listRecentBackchannelLogouts(): BackchannelLogoutRecord[] {
  return [...store.recent];
}
