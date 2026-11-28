// Creates what the recipe needs: the scope of the payroll API, a key pair,
// and the confidential application "Payroll export". Run it again at any
// time: it keeps the key file and the application that exist.
//
//   node oauth/private-key-jwt/setup.mjs
//
// The private key is written to the file that CLIENT_KEY_FILE names. Without
// that variable, the file is payroll-export-key.pem in your home folder.
// The API key needs the scopes admin:permissions:read, admin:permissions:write,
// admin:clients:read and admin:clients:write.
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensure, printEnv } from '../../_lib/admin.mjs';

const keyFile = process.env.CLIENT_KEY_FILE ?? join(homedir(), 'payroll-export-key.pem');

// An RSA key, so that the curl version can sign with openssl. EC and Ed25519
// keys work as well.
if (!existsSync(keyFile)) {
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(keyFile, pem, { mode: 0o600 });
}

// The public half of the key, as a JWK. LumoAuth stores only this half. The
// key ID is the thumbprint of the key (RFC 7638).
const { kty, n, e } = createPublicKey(readFileSync(keyFile, 'utf8')).export({ format: 'jwk' });
const kid = createHash('sha256').update(JSON.stringify({ e, kty, n })).digest('base64url');
const jwks = { keys: [{ kty, n, e, kid, alg: 'RS256', use: 'sig' }] };

await ensure('/admin/scopes', (s) => s.name === 'payroll:read', { name: 'payroll:read', description: 'Read the payroll runs.' });

// The application is created with a secret, as every confidential
// application is. Once the key is set in the portal, the secret is refused.
const client = await ensure('/admin/clients', (c) => c.name === 'Payroll export', {
  name: 'Payroll export',
  isConfidential: true,
  grantTypes: ['client_credentials'],
  scopes: ['payroll:read'],
});

console.log('The application "Payroll export" is ready. In the portal, set its client authentication');
console.log('method to "Private key JWT (private_key_jwt)", and paste this line as its inline JWKS:\n');
console.log(JSON.stringify(jwks));
printEnv({
  CLIENT_ID: client.clientId,
  CLIENT_KEY_ID: kid,
  CLIENT_PRIVATE_KEY: `$(cat '${keyFile}')`,
});
