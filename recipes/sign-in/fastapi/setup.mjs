// Creates the application that the FastAPI app signs in with: a confidential
// application with the callback address of the app. Run it again at any time.
//
//   node sign-in/fastapi/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
// APP_URL is the address of your app. The default is http://localhost:8000.
import { randomBytes } from 'node:crypto';
import { call, list, printEnv } from '../../_lib/admin.mjs';

const appUrl = (process.env.APP_URL ?? 'http://localhost:8000').replace(/\/+$/, '');
const name = 'FastAPI sign-in';
const redirectUris = [`${appUrl}/auth/callback`];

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
  LUMOAUTH_CLIENT_ID: client.clientId,
  LUMOAUTH_CLIENT_SECRET: secret,
  // The session middleware signs its cookie with this value.
  SESSION_SECRET: randomBytes(32).toString('hex'),
});
