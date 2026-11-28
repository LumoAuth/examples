// Ask for a token for one API, then show which API accepts it.
//
//   node oauth/resource-indicators/js/audience.mjs
import { issuerFor, verifyAccessToken } from '@lumoauth/agent';

const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);
const orders = 'https://orders.example.com';
const billing = 'https://billing.example.com';

// The client names the API in the token request. The SDK has no parameter
// for `resource` in this grant, so the request is a plain POST.
const response = await fetch(`${issuer}/oauth/token`, {
  method: 'POST',
  headers: { Authorization: `Basic ${btoa(`${process.env.CLIENT_ID}:${process.env.CLIENT_SECRET}`)}` },
  body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'orders:read', resource: orders }),
});
if (!response.ok) throw new Error(await response.text());
const { access_token: token } = await response.json();
console.log(`requested resource: ${orders}`);

// Each API verifies the token with its own identifier as the audience.
for (const [name, resource] of [['orders API', orders], ['billing API', billing]]) {
  try {
    const claims = await verifyAccessToken(token, { issuer, resource });
    console.log(`${name}: accepted, audience ${[claims.aud].flat().join(' ')}`);
  } catch (error) {
    console.log(`${name}: refused`);
  }
}
