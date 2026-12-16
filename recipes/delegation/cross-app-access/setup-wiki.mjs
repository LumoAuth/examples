// Registers the wiki in its own organization: the scope of its API, and the
// application that redeems the assertions. Run it with the organization and
// an API key of the wiki. Run it again at any time.
//
//   LUMOAUTH_ORG_ID=northwind-wiki LUMOAUTH_API_KEY=lmk_... node delegation/cross-app-access/setup-wiki.mjs
//
// The API key needs the scopes admin:permissions:read,
// admin:permissions:write, admin:clients:read and admin:clients:write.
import { api, call, ensure, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Northwind Wiki';
await ensure('/admin/scopes', (s) => s.name === 'wiki:read', { name: 'wiki:read', description: 'Read the pages of the wiki.' });

let app = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (app) {
  // LumoAuth shows a secret once. A second run therefore makes a new secret,
  // and the old one stops working.
  secret = (await call('POST', `/admin/clients/${app.clientId}/rotate-secret`)).data.secret;
} else {
  app = (
    await call('POST', '/admin/clients', {
      name,
      isConfidential: true,
      redirectUris: ['http://localhost:3000/auth/callback'],
      grantTypes: ['authorization_code'],
      scopes: ['openid', 'profile', 'email', 'wiki:read'],
    })
  ).data;
  secret = app.secret;
}

// The issuer, as the discovery document shows it.
const { issuer } = await (await fetch(`${api}/.well-known/openid-configuration`)).json();
console.log(`The application "${name}" is ready.`);
printEnv({ WIKI_ISSUER: issuer, WIKI_CLIENT_ID: app.clientId, WIKI_CLIENT_SECRET: secret });
