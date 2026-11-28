// A backend service gets a token of its own, and another service verifies it.
//
//   node oauth/client-credentials/js/service.mjs
import { accessTokenScopes, issuerFor, verifyAccessToken } from '@lumoauth/agent';

const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);
const clientId = process.env.CLIENT_ID;

// The calling service: one request to the token endpoint, with its own credentials.
async function requestToken(scope) {
  const response = await fetch(`${issuer}/oauth/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${clientId}:${process.env.CLIENT_SECRET}`)}` },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope }),
  });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

// It keeps the token until one minute before expiry, then asks again.
let cached;
async function getToken() {
  if (cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const answer = await requestToken('reports:read');
  cached = { token: answer.access_token, expiresAt: Date.now() + answer.expires_in * 1000 };
  console.log(`token: scope ${answer.scope}, expires in ${answer.expires_in} s`);
  return cached.token;
}

const token = await getToken();
console.log(`second call: ${(await getToken()) === token ? 'the cached token' : 'a new token'}`);

// The receiving service: it checks the signature, the issuer, the expiry and
// the audience with the published keys. Without a `resource` in the token
// request, the audience is the client ID of the caller.
const claims = await verifyAccessToken(token, { issuer, resource: clientId });
if (!accessTokenScopes(claims).includes('reports:read')) throw new Error('The token lacks reports:read.');
console.log(`verified: client ${claims.client_id}, scope ${claims.scope}`);

// The application may not request this scope, so the server refuses.
try {
  await requestToken('reports:write');
  console.log('reports:write -> granted');
} catch (error) {
  console.log(`reports:write -> refused (${error.message})`);
}
