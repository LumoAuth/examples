#!/usr/bin/env node
// `npm run setup`: prepares the local stand-in for your identity provider.
//
// 1. It makes the signing key of the stand-in in .stand-in/ (first run only).
//    The folder is in .gitignore, and no key is in the repository.
// 2. It prints the values with which you register the stand-in in LumoAuth,
//    under "Users from your identity provider", and the same registration as
//    one command of the lumo CLI. LumoAuth reads no keys from a loopback
//    address, so the registration holds the public key itself.
//
// The command sends nothing. It is safe to run again: the key stays, and the
// values are the same.
import { createHash, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = join(dirname(fileURLToPath(import.meta.url)), '..');
const folder = join(project, '.stand-in');
const keyFile = join(folder, 'key.pem');
const configFile = join(folder, 'stand-in.json');

/** The scope that the agent asks for in a token for a user (lib/acting-for.ts). */
const SCOPE = 'invoices:read';
/** The `aud` of a user token of the stand-in. Nothing else issues a token with it. */
const AUDIENCE = 'lumoauth-token-exchange';
const NAME = 'Local stand-in (development only)';

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

// ── 1. The key of the stand-in ────────────────────────────────────────

let made = false;
if (!existsSync(keyFile) || readJson(configFile) === null) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  // `.invalid` is a reserved name (RFC 2606): no real identity provider has this issuer.
  // The random part keeps two projects of one organization apart.
  const config = { version: 1, issuer: `https://stand-in.invalid/${randomBytes(8).toString('hex')}`, audience: AUDIENCE };
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  made = true;
}
const config = readJson(configFile);
const jwk = createPublicKey(readFileSync(keyFile, 'utf8')).export({ format: 'jwk' });
// RFC 7638: the thumbprint of the public key is its key ID.
const kid = createHash('sha256').update(`{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`).digest('base64url');
const jwks = { keys: [{ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, kid, use: 'sig', alg: 'ES256' }] };

console.log(made ? 'Made the signing key of the stand-in in .stand-in/, readable by you only.' : 'The signing key of the stand-in in .stand-in/ exists. It stays.');

// ── 2. The agent that `npx lumoauth init` registered ──────────────────

const record = readJson(join(project, '.lumoauth', 'project.json'));
let agent = null;
if (record && typeof record.base_url === 'string' && typeof record.org_id === 'string') {
  const url = new URL(record.base_url);
  const host = url.port ? `${url.hostname}_${url.port}` : url.hostname;
  agent = readJson(join(project, '.lumoauth', 'agents', host, record.org_id, 'default.json'));
}
if (!agent || typeof agent.agent_id !== 'string') {
  console.log('');
  console.log('This project has no agent in LumoAuth yet. Run these two commands:');
  console.log('  npx lumoauth init --act-for-users');
  console.log('  npm run setup');
  process.exit(1);
}

// ── 3. The registration ───────────────────────────────────────────────

const portal = `${record.base_url}/orgs/${record.org_id}/portal`;
const registration = { name: NAME, issuer: config.issuer, jwks, audiences: [config.audience], scopes: [SCOPE], agentIds: [agent.agent_id] };
writeFileSync(join(folder, 'jwks.json'), `${JSON.stringify(jwks, null, 2)}\n`);
writeFileSync(join(folder, 'registration.json'), `${JSON.stringify(registration, null, 2)}\n`);
// The same registration as one command of the lumo CLI. It reads the public key from the file.
const cliFlags = [
  `--name "${NAME}"`,
  `--issuer ${config.issuer}`,
  '--jwks-file .stand-in/jwks.json',
  `--audience ${config.audience}`,
  `--scope ${SCOPE}`,
  `--agent ${agent.agent_id}`,
  `--org ${record.org_id}`,
  ...(record.base_url === 'https://app.lumoauth.dev' ? [] : [`--base-url ${record.base_url}`]),
];

console.log('');
console.log(`Register the stand-in in LumoAuth, in the organization ${record.org_id}. Open:`);
console.log(`  ${portal}/agents/identity-providers/new?preset=custom`);
console.log('');
console.log('Enter these values, and keep every other field as it is:');
console.log(`  Name             ${NAME}`);
console.log(`  Issuer           ${config.issuer}`);
console.log('  Signing keys     choose "These keys", and paste this JSON Web Key Set:');
console.log(`                   ${JSON.stringify(jwks)}`);
console.log(`  Audiences        ${config.audience}`);
console.log(`  Scopes at most   ${SCOPE}`);
console.log(`  Agents           tick ${agent.agent_id}`);
console.log('');
console.log('Then click "Register the identity provider". LumoAuth asks you to sign in again when your sign-in is not recent.');
if (agent.can_act_on_behalf_of_users !== true) {
  console.log('');
  console.log('The stored agent may not act on behalf of users, so the form cannot add it.');
  console.log('Switch on "Act on behalf of users" on the page of the agent first:');
  console.log(`  ${typeof agent.agent_url === 'string' ? agent.agent_url : `${portal}/agents`}`);
}
if (Array.isArray(agent.capabilities) && !agent.capabilities.includes(SCOPE)) {
  console.log('');
  console.log(`The stored agent does not hold ${SCOPE}. Add it on the page of the agent, or LumoAuth refuses the token for a user.`);
}
console.log('');
console.log('Or register it with the lumo CLI. The command needs an organization API key with the scope');
console.log('admin:external-users:write, in LUMOAUTH_API_KEY:');
console.log(`  lumo agents identity-providers add ${cliFlags.join(' ')}`);
console.log('');
console.log('The same values are in .stand-in/registration.json, in the form of the Admin API.');
console.log('');
console.log('Then start the application: npm run dev');
