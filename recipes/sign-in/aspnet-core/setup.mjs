// Creates the application that the ASP.NET Core app signs in with: a
// confidential application with the callback address of the app. Run it again
// at any time.
//
//   node sign-in/aspnet-core/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
// APP_URL is the address of your app. The default is https://localhost:5001.
// The address for the return after sign-out is set in the portal: the Admin
// API has no field for it.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const appUrl = (process.env.APP_URL ?? 'https://localhost:5001').replace(/\/+$/, '');
const name = 'ASP.NET Core sign-in';
// The OpenID Connect handler of the SDK receives the code at this path.
const redirectUris = [`${appUrl}/signin-lumoauth`];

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
});
