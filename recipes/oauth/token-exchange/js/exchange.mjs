// Service A (Acme Orders) receives the token of a person who signed in, and
// exchanges it for a narrower token for service B (the inventory API).
// Service B verifies the new token: it names the same person.
//
//   node oauth/token-exchange/js/exchange.mjs
import http from 'node:http';
import { AuthModule } from '@lumoauth/backend';
import { issuerFor, verifyAccessToken } from '@lumoauth/agent';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const issuer = issuerFor(baseUrl, process.env.LUMOAUTH_ORG_ID);
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';
const { CLIENT_ID: clientId, CLIENT_SECRET: clientSecret } = process.env;
const inventory = 'https://inventory.example.com';

// 1. The person signs in to Acme Orders with the authorization code flow.
const auth = new AuthModule({ baseUrl, orgId: process.env.LUMOAUTH_ORG_ID, clientId });
const { url, codeVerifier, state } = await auth.buildAuthorizationUrl({ redirectUri, scope: 'openid profile inventory:read' });
console.log(`Open this address in a browser and sign in:\n${url}\n`);
const code = await new Promise((resolve, reject) => {
  const server = http.createServer((request, response) => {
    const query = new URL(request.url, redirectUri).searchParams;
    response.end('Signed in. You can close this tab.');
    server.close();
    query.get('state') === state && query.get('code') ? resolve(query.get('code')) : reject(new Error(`Unexpected callback: ${request.url}`));
  });
  server.listen(new URL(redirectUri).port);
});
const { access_token: personToken } = await auth.exchangeCodeForTokens({ code, codeVerifier, redirectUri, clientSecret });
const person = await verifyAccessToken(personToken, { issuer, resource: clientId });
console.log(`Acme Orders: signed in, token for ${[person.aud].flat().join(' ')}, scope ${person.scope}`);

// 2. Acme Orders exchanges the token. It names the API in `resource` and asks
//    for one scope only. The SDKs send an exchange without client
//    authentication, for agents; an application sends its secret, so this
//    request is a plain POST.
const response = await fetch(`${issuer}/oauth/token`, {
  method: 'POST',
  headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}` },
  body: new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: personToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    resource: inventory,
    scope: 'inventory:read',
  }),
});
if (!response.ok) throw new Error(`The exchange failed: ${await response.text()}`);
const { access_token: inventoryToken, issued_token_type: issuedType } = await response.json();
console.log(`exchanged: ${issuedType}`);

// 3. The inventory API verifies the token with its own address as audience.
const claims = await verifyAccessToken(inventoryToken, { issuer, resource: inventory });
console.log(`inventory API: accepted, scope ${claims.scope}, same person: ${claims.sub === person.sub ? 'yes' : 'no'}, client ${claims.client_id === clientId ? 'Acme Orders' : claims.client_id}`);

// 4. The token of Acme Orders itself does not work at the inventory API.
try {
  await verifyAccessToken(personToken, { issuer, resource: inventory });
  console.log('inventory API with the token of Acme Orders: accepted');
} catch {
  console.log('inventory API with the token of Acme Orders: refused');
}
