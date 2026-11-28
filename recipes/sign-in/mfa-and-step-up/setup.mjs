// Creates the application that the payouts app signs in with: a confidential
// application with the callback address of the app. It also prints the MFA
// policy of the organization. Run it again at any time.
//
//   node sign-in/mfa-and-step-up/setup.mjs
//
// The API key needs admin:clients:read, admin:clients:write and admin:settings:read.
// APP_URL is the address of your app. The default is http://localhost:3000.
import { randomBytes } from 'node:crypto';
import { call, list, printEnv } from '../../_lib/admin.mjs';

const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const name = 'Payouts dashboard';
const redirectUris = [`${appUrl}/callback`];

let secret;
let client = (await list('/admin/clients')).find((c) => c.name === name);
if (client) {
  // LumoAuth shows a client secret only once, so a second run makes a new one.
  await call('PATCH', `/admin/clients/${client.id}`, { redirectUris });
  secret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
} else {
  client = (await call('POST', '/admin/clients', { name, redirectUris, isConfidential: true })).data;
  secret = client.secret;
}
console.log(`Application "${name}" is ready. Its redirect URI is ${redirectUris[0]}.`);

// The policy says who must use a second factor and which factors count.
const policy = (await call('GET', '/admin/policies/mfa')).data;
console.log(`MFA policy: requirement ${policy.requirement}, factors ${policy.allowed_factors.join(', ')}`);

printEnv({
  LUMOAUTH_CLIENT_ID: client.clientId,
  LUMOAUTH_CLIENT_SECRET: secret,
  // express-session and Starlette sign their cookie with this value.
  SESSION_SECRET: randomBytes(32).toString('hex'),
});
