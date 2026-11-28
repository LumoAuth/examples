// Creates what the recipe needs: a key pair, and the confidential application
// "Acme Treasury", a web app with a server. Run it again at any time: it
// keeps the key file and the application that exist.
//
//   node oauth/fapi-2-client/setup.mjs
//
// The private key is written to the file that CLIENT_KEY_FILE names. Without
// that variable, the file is acme-treasury-key.pem in your home folder.
// The API key needs the scopes admin:clients:read and admin:clients:write.
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensure, printEnv } from '../../_lib/admin.mjs';

const keyFile = process.env.CLIENT_KEY_FILE ?? join(homedir(), 'acme-treasury-key.pem');
// Where LumoAuth sends the browser after sign-in. The program listens there.
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';

// The key signs the client assertions and the request objects. The DPoP key
// is another one: the program makes it at each start.
if (!existsSync(keyFile)) {
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(keyFile, pem, { mode: 0o600 });
}

// The public half of the key, as a JWK. The key ID is its thumbprint (RFC 7638).
const { kty, n, e } = createPublicKey(readFileSync(keyFile, 'utf8')).export({ format: 'jwk' });
const kid = createHash('sha256').update(JSON.stringify({ e, kty, n })).digest('base64url');
const jwks = { keys: [{ kty, n, e, kid, alg: 'PS256', use: 'sig' }] };

const client = await ensure('/admin/clients', (c) => c.name === 'Acme Treasury', {
  name: 'Acme Treasury',
  isConfidential: true,
  grantTypes: ['authorization_code'],
  redirectUris: [redirectUri],
  scopes: ['openid', 'profile'],
});

console.log('The application "Acme Treasury" is ready. In the portal, set its client authentication');
console.log('method to "Private key JWT (private_key_jwt)", paste this line as its inline JWKS,');
console.log('and choose the security profile "FAPI 2.0 Advanced":\n');
console.log(JSON.stringify(jwks));
printEnv({
  CLIENT_ID: client.clientId,
  CLIENT_KEY_ID: kid,
  CLIENT_PRIVATE_KEY: `$(cat '${keyFile}')`,
  REDIRECT_URI: redirectUri,
});
