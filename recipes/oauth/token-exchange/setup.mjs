// Creates what the recipe needs: the scope of the inventory API, and the
// confidential application "Acme Orders", where the person signs in. Run it
// again at any time. The client secret is shown once, when the application is
// created: add --new-secret to replace a secret that you lost.
//
//   node oauth/token-exchange/setup.mjs
//
// The API key needs the scopes admin:permissions:read, admin:permissions:write,
// admin:clients:read and admin:clients:write.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

// Where LumoAuth sends the browser after sign-in. The programs listen there.
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';

await ensure('/admin/scopes', (s) => s.name === 'inventory:read', {
  name: 'inventory:read',
  description: 'Read the stock levels.',
});

const name = 'Acme Orders';
let client = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (!client) {
  const created = await call('POST', '/admin/clients', {
    name,
    // Only a confidential application may exchange tokens.
    isConfidential: true,
    grantTypes: ['authorization_code', 'refresh_token'],
    redirectUris: [redirectUri],
    scopes: ['openid', 'profile', 'inventory:read'],
  });
  client = created.data;
  secret = client.secret;
} else if (process.argv.includes('--new-secret')) {
  secret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
}

console.log(`The application "${name}" is ready. Turn on token exchange for it in the portal.`);
printEnv({ CLIENT_ID: client.clientId, ...(secret ? { CLIENT_SECRET: secret } : {}), REDIRECT_URI: redirectUri });
if (!secret) console.log('# CLIENT_SECRET was printed when the application was created. Add --new-secret to get a new one.');
