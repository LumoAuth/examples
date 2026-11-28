// Creates what the recipe needs: the key pair of your attester, the scope of
// the reports API, and the confidential application "Acme Field app". Run it
// again at any time: it keeps the key file and the application that exist.
//
//   node oauth/client-attestation/setup.mjs
//
// The private key of the attester is written to the file that
// ATTESTER_KEY_FILE names. Without that variable, the file is
// acme-attester-key.pem in your home folder. The API key needs the scopes
// admin:permissions:read, admin:permissions:write, admin:clients:read and
// admin:clients:write.
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensure, printEnv } from '../../_lib/admin.mjs';

const keyFile = process.env.ATTESTER_KEY_FILE ?? join(homedir(), 'acme-attester-key.pem');
// The `iss` of the attestations. Use the address of your attester.
const attesterIssuer = process.env.ATTESTER_ISSUER ?? 'https://attester.example.com';

// The attester is your backend: it vouches for each installed copy of the
// app. An RSA key, so that the curl version can sign with openssl.
if (!existsSync(keyFile)) {
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(keyFile, pem, { mode: 0o600 });
}
const { kty, n, e } = createPublicKey(readFileSync(keyFile, 'utf8')).export({ format: 'jwk' });
const kid = createHash('sha256').update(JSON.stringify({ e, kty, n })).digest('base64url');

await ensure('/admin/scopes', (s) => s.name === 'reports:send', { name: 'reports:send', description: 'Send field reports.' });
const client = await ensure('/admin/clients', (c) => c.name === 'Acme Field app', {
  name: 'Acme Field app',
  isConfidential: true,
  grantTypes: ['client_credentials'],
  scopes: ['reports:send'],
});

console.log('The application "Acme Field app" is ready. Publish this key set at a public https');
console.log('address of your attester, then turn on attestation-based client auth in the portal:\n');
console.log(JSON.stringify({ keys: [{ kty, n, e, kid, alg: 'RS256', use: 'sig' }] }));
printEnv({
  CLIENT_ID: client.clientId,
  ATTESTER_ISSUER: attesterIssuer,
  ATTESTER_KEY_ID: kid,
  ATTESTER_PRIVATE_KEY: `$(cat '${keyFile}')`,
});
