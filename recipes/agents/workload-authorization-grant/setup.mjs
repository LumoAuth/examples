// Creates the signing key of the agent platform that the recipe plays, and
// prints what you enter in the portal. A real platform gives you its own
// issuer identifier and publishes its keys itself. Run it again at any time:
// it keeps the key that is there.
//
//   node agents/workload-authorization-grant/setup.mjs
//
// The private key is written to the file that PLATFORM_KEY_FILE names. Without
// that variable, the file is agent-platform-key.pem in your home folder.
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const keyFile = process.env.PLATFORM_KEY_FILE ?? join(homedir(), 'agent-platform-key.pem');
if (!existsSync(keyFile)) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
}

// Only the public half goes to LumoAuth. The key ID is the thumbprint of the
// key (RFC 7638).
const { e, kty, n } = createPublicKey(readFileSync(keyFile, 'utf8')).export({ format: 'jwk' });
const kid = createHash('sha256').update(JSON.stringify({ e, kty, n })).digest('base64url');

console.log(`Register the platform in the portal with these values:

Issuer identifier         https://agents.platform.example
These keys                ${JSON.stringify({ keys: [{ kty, n, e, kid, alg: 'RS256', use: 'sig' }] })}
Resources                 https://tickets.example.com/mcp
Scopes for every agent    tickets:read
More scopes by claim      roles=databases-team => tickets:write

# Set these before you run the recipe:
export PLATFORM_KEY_ID="${kid}"
export PLATFORM_PRIVATE_KEY="$(cat '${keyFile}')"`);
