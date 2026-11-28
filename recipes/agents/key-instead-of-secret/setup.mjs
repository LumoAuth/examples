// Registers an agent that signs in with a private key, and rotates that key.
//
//   node agents/key-instead-of-secret/setup.mjs           registers the agent, or ends a rotation
//   node agents/key-instead-of-secret/setup.mjs rotate    starts a rotation
//
// The private key is written to the file that AGENT_KEY_FILE names. Without
// that variable, the file is nightly-reconciler-key.pem in your home folder.
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const keyFile = process.env.AGENT_KEY_FILE ?? join(homedir(), 'nightly-reconciler-key.pem');

// The public half of a private key, as a JWK. LumoAuth stores only this
// half. The key ID is the thumbprint of the key (RFC 7638).
function publicJwk(privateKeyPem) {
  const { kty, crv, x, y } = createPublicKey(privateKeyPem).export({ format: 'jwk' });
  const kid = createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');
  return { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' };
}

// The key that the agent holds now, if any. A rotation adds a new key after
// it, and the new key replaces the old one in the file.
const keys = [];
if (existsSync(keyFile)) keys.push(publicJwk(readFileSync(keyFile, 'utf8')));
if (keys.length === 0 || process.argv[2] === 'rotate') {
  const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(keyFile, pem, { mode: 0o600 });
  keys.push(publicJwk(pem));
}

const agent = await ensure('/admin/agents', (a) => a.name === 'Nightly reconciler', {
  name: 'Nightly reconciler',
  description: 'Compares the ledger with the bank statement each night.',
  identityType: 'private_key_jwt',
  capabilities: ['ledger:read', 'ledger:reconcile'],
  jwks: { keys },
});

// An update replaces the whole key set. During a rotation the set holds the
// old key and the new key. A plain run leaves only the key of the file, and
// LumoAuth then revokes the tokens that the agent holds.
await call('PATCH', `/admin/agents/${agent.agentId}`, { jwks: { keys } });

console.log(`Agent "${agent.name}" accepts ${keys.length === 1 ? 'one key' : 'two keys: the old one and the new one'}.`);
printEnv({
  AGENT_CLIENT_ID: agent.agentId,
  AGENT_KEY_ID: keys.at(-1).kid,
  AGENT_PRIVATE_KEY: `$(cat '${keyFile}')`,
});
