// Registers the requesting application in the organization of the identity
// provider: an assistant that people sign in to. Run it again at any time.
// The roles, the switch of the application and the policy are set in the
// portal (see "Before you start").
//
//   node delegation/cross-app-access/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Acme Assistant';
const redirectUris = [`http://localhost:${process.env.PORT ?? 3000}/auth/callback`];
let app = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (app) {
  // LumoAuth shows a secret once. A second run therefore makes a new secret,
  // and the old one stops working.
  secret = (await call('POST', `/admin/clients/${app.clientId}/rotate-secret`)).data.secret;
  await call('PATCH', `/admin/clients/${app.clientId}`, { redirectUris });
} else {
  app = (
    await call('POST', '/admin/clients', {
      name,
      isConfidential: true,
      redirectUris,
      grantTypes: ['authorization_code'],
      scopes: ['openid', 'profile', 'email'],
    })
  ).data;
  secret = app.secret;
}

console.log(`The application "${name}" is ready.`);
printEnv({ ASSISTANT_CLIENT_ID: app.clientId, ASSISTANT_CLIENT_SECRET: secret });
