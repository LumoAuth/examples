// Creates the application that the mobile app signs in with: a public
// application with the redirect URI of the app's own scheme. Run it again at
// any time.
//
//   node sign-in/react-native/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { call, list, printEnv, url, org } from '../../_lib/admin.mjs';

const name = 'Acme Notes mobile app';
// The scheme of app.json. A native app has no web origin, so it needs no
// CORS setting.
const redirectUris = ['com.acme.notes://auth/callback'];

let client = (await list('/admin/clients')).find((c) => c.name === name);
if (client) {
  await call('PATCH', `/admin/clients/${client.id}`, { redirectUris });
} else {
  // An app on a phone cannot keep a secret, so the application is public.
  client = (await call('POST', '/admin/clients', { name, redirectUris, isConfidential: false })).data;
}

console.log(`Application "${name}" is ready. Its redirect URI is ${redirectUris[0]}.`);
printEnv({
  EXPO_PUBLIC_LUMOAUTH_DOMAIN: url,
  EXPO_PUBLIC_LUMOAUTH_ORG_ID: org,
  EXPO_PUBLIC_LUMOAUTH_CLIENT_ID: client.clientId,
});
