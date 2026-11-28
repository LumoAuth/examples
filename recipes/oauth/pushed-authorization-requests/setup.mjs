// Creates what the recipe needs: the confidential application "Northwind
// Payroll", a web app with a server. Run it again at any time. The client
// secret is shown once, when the application is created: add --new-secret to
// replace a secret that you lost.
//
//   node oauth/pushed-authorization-requests/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

// Where LumoAuth sends the browser after sign-in. The programs listen there.
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';

const name = 'Northwind Payroll';
let client = (await list('/admin/clients')).find((c) => c.name === name);
let secret;
if (!client) {
  const created = await call('POST', '/admin/clients', {
    name,
    // The pushed request is sent from the server, with the client secret.
    isConfidential: true,
    grantTypes: ['authorization_code'],
    redirectUris: [redirectUri],
    scopes: ['openid', 'profile'],
  });
  client = created.data;
  secret = client.secret;
} else if (process.argv.includes('--new-secret')) {
  secret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
}

console.log(`The application "${name}" is ready. Turn on "Require PAR" for it in the portal.`);
printEnv({ CLIENT_ID: client.clientId, ...(secret ? { CLIENT_SECRET: secret } : {}), REDIRECT_URI: redirectUri });
if (!secret) console.log('# CLIENT_SECRET was printed when the application was created. Add --new-secret to get a new one.');
