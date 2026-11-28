// Creates what the recipe needs: the scopes of the API, and a confidential
// application that calls the API. Run it again at any time. The client secret
// is shown once, when the application is created: add --new-secret to replace
// a secret that you lost.
//
//   node oauth/verify-access-tokens/setup.mjs
//
// The API key needs the scopes admin:permissions:read, admin:permissions:write,
// admin:clients:read and admin:clients:write.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

for (const [name, description] of [
  ['reports:read', 'Read the reports.'],
  ['reports:write', 'Create and change reports.'],
]) {
  await ensure('/admin/scopes', (s) => s.name === name, { name, description });
}

const name = 'Reports dashboard';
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
