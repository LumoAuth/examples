// Creates the application that the command-line tool signs in with: a public
// application that may use the device grant and refresh tokens. Run it again
// at any time.
//
//   node sign-in/device-flow/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Acme CLI';
const grantTypes = ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'];

let client = (await list('/admin/clients')).find((c) => c.name === name);
if (client) {
  await call('PATCH', `/admin/clients/${client.id}`, { grantTypes });
} else {
  // A tool on the person's computer cannot keep a secret, so the
  // application is public. It needs no redirect URI.
  client = (await call('POST', '/admin/clients', { name, isConfidential: false, grantTypes })).data;
}

console.log(`Application "${name}" is ready. Its grant types: ${grantTypes.join(', ')}.`);
printEnv({ LUMOAUTH_CLIENT_ID: client.clientId });
