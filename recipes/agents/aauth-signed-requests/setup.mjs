// Creates the two key pairs of this recipe: one for the agent and one for
// the resource, the API that the agent calls. The private keys go to files
// outside the repository. The script prints the public keys, which you
// register in the portal as the page describes. It calls no API.
//
//   node agents/aauth-signed-requests/setup.mjs
//
// The files are written to the folder that AAUTH_KEY_DIR names. Without that
// variable, the folder is your home folder. A second run keeps the keys.
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dir = process.env.AAUTH_KEY_DIR ?? homedir();

// Returns the file of a private key and its public half as a JWK.
function key(name) {
  const file = join(dir, `aauth-${name}-key.pem`);
  if (!existsSync(file)) {
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    writeFileSync(file, pem, { mode: 0o600 });
  }
  const { kty, crv, x } = createPublicKey(readFileSync(file, 'utf8')).export({ format: 'jwk' });
  return { file, jwk: { kty, crv, x, use: 'sig', kid: 'key-1' } };
}

const agent = key('agent');
const resource = key('resource');

console.log('Public keys of the agent, for the field "JWKS (inline)":');
console.log(JSON.stringify({ keys: [agent.jwk] }));
console.log('\nPublic key of the resource, for the box under "Public keys":');
console.log(JSON.stringify(resource.jwk));

console.log('\n# Set these before you run the recipe:');
console.log(`export LUMOAUTH_AGENT_PRIVATE_KEY="$(cat '${agent.file}')"`);
console.log(`export RESOURCE_PRIVATE_KEY="$(cat '${resource.file}')"`);
