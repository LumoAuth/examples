// Creates the application that the Next.js app signs in with: a confidential
// application with the callback address of the app. Run it again at any time.
//
//   node sign-in/nextjs-server-session/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
// APP_URL is the address of your app. The default is http://localhost:3000.
import { randomBytes } from 'node:crypto';
import { call, list, org, printEnv, url } from '../../_lib/admin.mjs';

const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const name = 'Next.js server session';
const redirectUris = [`${appUrl}/api/auth/callback`];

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
printEnv({
  NEXT_PUBLIC_LUMOAUTH_DOMAIN: url,
  NEXT_PUBLIC_LUMOAUTH_ORG_ID: org,
  NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: client.clientId,
  LUMOAUTH_CLIENT_SECRET: secret,
  // The app encrypts its session cookie with this value.
  LUMOAUTH_SECRET: randomBytes(32).toString('hex'),
});
