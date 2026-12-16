/** Addresses and scopes for the server side of the app. */
import 'server-only';

export function accountUrls() {
  const base = (
    process.env.LUMOAUTH_URL ||
    process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN ||
    'https://app.lumoauth.dev'
  ).replace(/\/+$/, '');
  return {
    /** Here the person links accounts and chooses the agents that may use them. */
    connections: `${base}/account/connections`,
    /** Here the person answers requests of agents and ends their access. */
    myAgents: `${base}/account/my-agents`,
  };
}
export type AccountUrls = ReturnType<typeof accountUrls>;

/** The seed registers the same list on the application. */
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
