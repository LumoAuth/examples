// Creates what the recipe needs: the authorization details type
// "payment_initiation", and the confidential application "Northwind Payables",
// which may request it. Run it again at any time. The client secret is shown
// once, when the application is created: add --new-secret to replace a secret
// that you lost.
//
//   node oauth/authorization-details/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

// Where LumoAuth sends the browser after sign-in. The programs listen there.
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';

// The type is what a request names. The consent page shows its name and its
// description, and LumoAuth refuses every field and action that is not listed.
const type = await ensure('/admin/authorization-details-types', (t) => t.type === 'payment_initiation', {
  type: 'payment_initiation',
  name: 'Payment',
  description: 'Pay one invoice from your account.',
  allowedFields: ['actions', 'identifier'],
  allowedActions: ['initiate', 'status'],
});

const name = 'Northwind Payables';
let client = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (!client) {
  const created = await call('POST', '/admin/clients', {
    name,
    isConfidential: true,
    grantTypes: ['authorization_code', 'refresh_token'],
    redirectUris: [redirectUri],
    scopes: ['openid'],
    // Without this list, the application cannot send authorization_details.
    authorizationDetailsTypes: [type.type],
  });
  client = created.data;
  secret = client.secret;
} else if (process.argv.includes('--new-secret')) {
  secret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
}

console.log(`The type "${type.type}" and the application "${name}" are ready.`);
printEnv({ CLIENT_ID: client.clientId, ...(secret ? { CLIENT_SECRET: secret } : {}), REDIRECT_URI: redirectUri });
if (!secret) console.log('# CLIENT_SECRET was printed when the application was created. Add --new-secret to get a new one.');
