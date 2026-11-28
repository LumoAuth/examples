// Creates the application of the invoice API. The API uses it to ask
// LumoAuth about each token that it receives. Run it again at any time.
//
//   node approvals/check-a-jit-token/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Invoice API';
let app = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (app) {
  // LumoAuth shows a secret once. A second run therefore makes a new secret,
  // and the old one stops working.
  secret = (await call('POST', `/admin/clients/${app.clientId}/rotate-secret`)).data.secret;
} else {
  // A confidential application: only an application with a secret may ask
  // LumoAuth about a token.
  app = (await call('POST', '/admin/clients', { name, isConfidential: true, grantTypes: ['client_credentials'] })).data;
  secret = app.secret;
}

console.log(`The application "${name}" is ready.`);
printEnv({ API_CLIENT_ID: app.clientId, API_CLIENT_SECRET: secret });
