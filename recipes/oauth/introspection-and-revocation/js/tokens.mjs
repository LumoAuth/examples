// Ask LumoAuth whether a token is active, cache the answer, and revoke the token.
//
//   node oauth/introspection-and-revocation/js/tokens.mjs
import { AuthModule } from '@lumoauth/backend';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const orgId = process.env.LUMOAUTH_ORG_ID;
const clientId = process.env.CLIENT_ID;
const clientSecret = process.env.CLIENT_SECRET;
const auth = new AuthModule({ baseUrl, orgId, clientId });

// The SDK has no call for the token request of a service and none for
// introspection: both are one POST with the credentials of the application.
async function post(path, form) {
  const response = await fetch(`${baseUrl}/orgs/${orgId}/api/v1/oauth/${path}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}` },
    body: new URLSearchParams(form),
  });
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${await response.text()}`);
  return response.json();
}

// Answers are kept for 30 seconds, and never longer than the token is valid.
// A longer time means fewer calls, and a revoked token that works longer.
const cache = new Map();
async function introspect(token) {
  const hit = cache.get(token);
  if (hit && hit.until > Date.now()) return { ...hit.answer, source: 'from the cache' };
  const answer = await post('introspect', { token });
  if (answer.active) cache.set(token, { answer, until: Math.min(Date.now() + 30_000, answer.exp * 1000) });
  return { ...answer, source: 'asked LumoAuth' };
}

const { access_token: token } = await post('token', { grant_type: 'client_credentials', scope: 'reports:read' });

for (const label of ['first check', 'second check']) {
  const answer = await introspect(token);
  console.log(`${label}: ${answer.active ? `active, scope ${answer.scope}` : 'not active'} (${answer.source})`);
}

// Revoke the token, for example at sign-out. This process removes its own
// cache entry. Another process holds its entry until the 30 seconds end.
await auth.revokeToken(token, undefined, { clientSecret, tokenTypeHint: 'access_token' });
cache.delete(token);
console.log('revoked');

const after = await introspect(token);
console.log(`after revocation: ${after.active ? 'active' : 'not active'} (${after.source})`);
