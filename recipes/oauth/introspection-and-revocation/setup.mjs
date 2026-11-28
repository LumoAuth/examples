// Creates what the recipe needs: a scope, and a confidential application that
// gets tokens and asks about them. Run it again at any time. The client secret
// is shown once, when the application is created: add --new-secret to replace
// a secret that you lost.
//
//   node oauth/introspection-and-revocation/setup.mjs
//
// The API key needs the scopes admin:permissions:read, admin:permissions:write,
// admin:clients:read and admin:clients:write.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

await ensure('/admin/scopes', (s) => s.name === 'reports:read', { name: 'reports:read', description: 'Read the reports.' });

const name = 'Reports backend';
let client = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (!client) {
  const created = await call('POST', '/admin/clients', {
    name,
    isConfidential: true,
    grantTypes: ['client_credentials'],
    scopes: ['reports:read'],
  });
  client = created.data;
  secret = client.secret;
} else if (process.argv.includes('--new-secret')) {
  secret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
}

console.log(`The application "${name}" is ready. It may request reports:read.`);
printEnv({ CLIENT_ID: client.clientId, ...(secret ? { CLIENT_SECRET: secret } : {}) });
if (!secret) console.log('# CLIENT_SECRET was printed when the application was created. Add --new-secret to get a new one.');
