// Creates the application "Acme deploy check", which a deploy pipeline uses
// with the client credentials grant. Run it again at any time.
//
//   node operations/secrets-managers/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { ensure, org, printEnv, url } from '../../_lib/admin.mjs';

const app = await ensure('/admin/clients', (c) => c.name === 'Acme deploy check', {
  name: 'Acme deploy check',
  description: 'Gets a token from a deploy pipeline, to check the synced credentials.',
  grantTypes: ['client_credentials'],
});

// The answer of the create call holds the client secret once. The script
// does not print it: you sync a new secret to your deploy target instead.
console.log(`Application "${app.name}" is ready.`);
console.log(`Open it in the portal, rotate its secret and sync it: ${url}/orgs/${org}/portal/applications`);
printEnv({ LUMO_CLIENT_ID: app.clientId });
