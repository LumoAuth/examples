// Creates what the recipe needs: a public application for a browser app,
// with the refresh token grant. Run it again at any time.
//
//   node oauth/refresh-token-rotation/setup.mjs
//
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { ensure, printEnv } from '../../_lib/admin.mjs';

// Where LumoAuth sends the browser after sign-in. The programs listen there.
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';

const client = await ensure('/admin/clients', (c) => c.name === 'Acme Notes', {
  name: 'Acme Notes',
  // A browser app cannot keep a secret. It signs in with PKCE.
  isConfidential: false,
  // Without refresh_token in this list, the application gets no refresh tokens.
  grantTypes: ['authorization_code', 'refresh_token'],
  redirectUris: [redirectUri],
  scopes: ['openid', 'profile', 'email'],
});

console.log('The application "Acme Notes" is ready.');
printEnv({ CLIENT_ID: client.clientId, REDIRECT_URI: redirectUri });
