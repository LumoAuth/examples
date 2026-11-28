// Creates the two applications of the recipe: "Acme Store" on port 3001 and
// "Acme Help Center" on port 3002. Run it again at any time.
//
//   node accounts/sign-out-everywhere/setup.mjs
//
// The API key needs the scope admin:clients:write. The logout addresses of an
// application are set in the portal: the page of the recipe has the steps.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const application = async (name, port) => {
  const redirectUris = [`http://localhost:${port}/auth/callback`];
  const found = await ensure('/admin/clients', (c) => c.name === name, {
    name,
    redirectUris,
    // A public application signs in with PKCE and has no secret to keep.
    isConfidential: false,
  });
  // A second run with another port replaces the redirect address.
  await call('PATCH', `/admin/clients/${found.clientId}`, { redirectUris });
  return found;
};

const store = await application('Acme Store', process.env.STORE_PORT ?? 3001);
const help = await application('Acme Help Center', process.env.HELP_PORT ?? 3002);

console.log('The applications "Acme Store" and "Acme Help Center" are ready.');
printEnv({ STORE_CLIENT_ID: store.clientId, HELP_CLIENT_ID: help.clientId });
