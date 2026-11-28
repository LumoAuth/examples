// Creates what the recipe needs: the confidential application "Acme Support
// desk", with CIBA switched on. Run it again at any time. The client secret is
// shown once, when the application is created: add --new-secret to replace a
// secret that you lost.
//
//   node oauth/ciba/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Acme Support desk';
let client = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (!client) {
  const created = await call('POST', '/admin/clients', {
    name,
    // Only a confidential application may start a backchannel request.
    isConfidential: true,
    grantTypes: ['urn:openid:params:grant-type:ciba'],
    scopes: ['openid', 'profile', 'email'],
    cibaEnabled: true,
  });
  client = created.data;
  secret = client.secret;
} else if (process.argv.includes('--new-secret')) {
  secret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
}

console.log(`The application "${name}" is ready.`);
printEnv({ CLIENT_ID: client.clientId, ...(secret ? { CLIENT_SECRET: secret } : {}) });
if (!secret) console.log('# CLIENT_SECRET was printed when the application was created. Add --new-secret to get a new one.');
