// Creates what the recipe needs: the scope of the Ledger API, and the
// confidential application "Ledger sync", a service that calls that API.
// Run it again at any time. The client secret is shown once, when the
// application is created: add --new-secret to replace a secret that you lost.
//
//   node oauth/dpop/setup.mjs
//
// The API key needs the scopes admin:permissions:read, admin:permissions:write,
// admin:clients:read and admin:clients:write.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

await ensure('/admin/scopes', (s) => s.name === 'ledger:read', { name: 'ledger:read', description: 'Read the balances of the ledger.' });

const name = 'Ledger sync';
let client = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (!client) {
  const created = await call('POST', '/admin/clients', {
    name,
    isConfidential: true,
    grantTypes: ['client_credentials'],
    scopes: ['ledger:read'],
  });
  client = created.data;
  secret = client.secret;
} else if (process.argv.includes('--new-secret')) {
  secret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
}

console.log(`The application "${name}" is ready.`);
printEnv({ CLIENT_ID: client.clientId, ...(secret ? { CLIENT_SECRET: secret } : {}) });
if (!secret) console.log('# CLIENT_SECRET was printed when the application was created. Add --new-secret to get a new one.');
