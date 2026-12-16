// Ask a person to approve one payment, not payments in general. The access
// token then carries that payment, and the payments API reads it.
//
//   node oauth/authorization-details/js/pay.mjs
import { once } from 'node:events';
import http from 'node:http';
import { issuerFor, verifyAccessToken } from '@lumoauth/agent';
import { AuthModule } from '@lumoauth/backend';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const orgId = process.env.LUMOAUTH_ORG_ID;
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';
const { CLIENT_ID: clientId, CLIENT_SECRET: clientSecret } = process.env;
const issuer = issuerFor(baseUrl, orgId);
const auth = new AuthModule({ baseUrl, orgId, clientId });

const payment = { type: 'payment_initiation', actions: ['initiate', 'status'], identifier: 'INV-2048' };
const text = (details = []) => details.map((d) => `${d.type} ${d.actions.join(', ')} on ${d.identifier}`).join('; ') || 'nothing';

// The payments API. It verifies the token, then looks for a detail that
// covers exactly this action on exactly this invoice.
async function paymentsApi(token, action, invoice) {
  const claims = await verifyAccessToken(token, { issuer, resource: clientId });
  const allowed = (claims.authorization_details ?? []).some(
    (d) => d.type === 'payment_initiation' && d.actions?.includes(action) && d.identifier === invoice,
  );
  console.log(`payments API: ${action} ${invoice} -> ${allowed ? 'allowed' : 'refused'}`);
}

// 1. The type does not list the action "refund". LumoAuth refuses the request
//    before anybody signs in, and sends the error to the redirect address.
const refund = await auth.buildAuthorizationUrl({ redirectUri, scope: 'openid', authorizationDetails: [{ ...payment, actions: ['refund'] }] });
const early = await fetch(refund.url, { redirect: 'manual' });
console.log(`asking for a refund: ${new URL(early.headers.get('location')).searchParams.get('error')}`);

// 2. The person signs in and approves this one payment.
const { url, state, codeVerifier } = await auth.buildAuthorizationUrl({ redirectUri, scope: 'openid', authorizationDetails: [payment] });
const server = http.createServer().listen(new URL(redirectUri).port);
console.log(`Open this address in a browser, sign in and approve:\n${url}\n`);
const [request, response] = await once(server, 'request');
response.end('Done. You can close this tab.');
server.close();
server.closeAllConnections();
const callback = new URL(request.url, redirectUri).searchParams;
if (callback.get('state') !== state || !callback.get('code')) throw new Error(`No code: ${callback.get('error')}`);

const tokens = await auth.exchangeCodeForTokens({ code: callback.get('code'), codeVerifier, redirectUri, clientSecret });
console.log(`approved: ${text(tokens.authorization_details)}`);

// 3. The payments API reads the details from the access token.
await paymentsApi(tokens.access_token, 'initiate', 'INV-2048');
await paymentsApi(tokens.access_token, 'initiate', 'INV-9999');

// 4. A token request may ask for less. This token can only read the status.
const less = [{ ...payment, actions: ['status'] }];
const narrowed = await auth.refreshToken(tokens.refresh_token, { clientSecret, authorizationDetails: less });
console.log(`a token for less: ${text(narrowed.authorization_details)}`);
await paymentsApi(narrowed.access_token, 'initiate', 'INV-2048');

// 5. It can never ask for more than the person approved.
try {
  const more = [{ ...payment, identifier: 'INV-9999' }];
  await auth.refreshToken(narrowed.refresh_token, { clientSecret, authorizationDetails: more });
  console.log('a token for another invoice: issued');
} catch (error) {
  console.log(`a token for another invoice: ${error.code}`);
}
