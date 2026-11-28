// Turns on transaction tokens in the organization, and registers the entry
// service that asks for them. Run it again at any time.
//
//   node delegation/transaction-tokens/setup.mjs
//
// The API key needs the scopes admin:settings:write, admin:clients:read and
// admin:clients:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

// Transaction tokens are off by default. The switch is for the whole organization.
await call('PATCH', '/admin/settings/auth', { txn_tokens_enabled: true });

// The entry service is a confidential application: it signs in with its secret.
const name = 'Calendar gateway';
let app = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (app) {
  // LumoAuth shows a secret once. A second run therefore makes a new secret,
  // and the old one stops working.
  secret = (await call('POST', `/admin/clients/${app.clientId}/rotate-secret`)).data.secret;
} else {
  app = (await call('POST', '/admin/clients', { name, isConfidential: true, grantTypes: ['client_credentials'] })).data;
  secret = app.secret;
}

console.log(`Transaction tokens are on. The application "${name}" is ready.`);
console.log('Turn on its token exchange in the portal: see "Before you start".');
printEnv({ GATEWAY_CLIENT_ID: app.clientId, GATEWAY_CLIENT_SECRET: secret });
