// Creates the confidential application that your API uses to ask LumoAuth
// about requests from personal agents. Its allowed scopes include
// poppy:verify. Run it again at any time: the application is created once.
//
//   node personal-agents/verify-a-session/setup.mjs
//
// The API key needs the scope admin:clients:write. The client secret is
// printed once, when the application is created: keep it in your secret store.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const application = await ensure('/admin/clients', (c) => c.name === 'Northwind Orders API', {
  name: 'Northwind Orders API',
  isConfidential: true,
  grantTypes: ['client_credentials'],
  scopes: ['poppy:verify'],
});
// Also for an application that existed before: the scope must be allowed.
await call('PATCH', `/admin/clients/${application.clientId}`, { scopes: ['poppy:verify'] });

console.log(`Application ${application.name} may call the verification endpoint.`);
printEnv({
  LUMOAUTH_CLIENT_ID: application.clientId,
  ...(application.secret ? { LUMOAUTH_CLIENT_SECRET: application.secret } : {}),
});
