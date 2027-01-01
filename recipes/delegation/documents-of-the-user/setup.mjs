// Creates what the recipe needs: an agent that may act on behalf of users, a
// signing key for a local stand-in of your identity provider, and the
// registration of that stand-in under "Users from your identity provider".
// Run it again at any time.
//
//   node delegation/documents-of-the-user/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write,
// admin:external-users:read and admin:external-users:write.
import { createHash, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// ── The stand-in for your identity provider ───────────────────────────
// Your product has an identity provider already, and you register that one.
// The recipe makes a key on this computer, so that it runs without an account
// at another company. The key is in js/.stand-in/, outside version control.
const folder = join(dirname(fileURLToPath(import.meta.url)), 'js', '.stand-in');
const keyFile = join(folder, 'key.pem');
const configFile = join(folder, 'stand-in.json');
if (!existsSync(keyFile) || !existsSync(configFile)) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  // `.invalid` is a reserved name (RFC 2606): no real identity provider has this issuer.
  const issuer = `https://stand-in.invalid/${randomBytes(8).toString('hex')}`;
  writeFileSync(configFile, `${JSON.stringify({ issuer, audience: 'lumoauth-token-exchange' }, null, 2)}\n`, { mode: 0o600 });
}
const config = JSON.parse(readFileSync(configFile, 'utf8'));
const jwk = createPublicKey(readFileSync(keyFile, 'utf8')).export({ format: 'jwk' });
// RFC 7638: the thumbprint of the public key is its key ID.
const kid = createHash('sha256').update(`{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`).digest('base64url');
const jwks = { keys: [{ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, kid, use: 'sig', alg: 'ES256' }] };

// ── The agent ─────────────────────────────────────────────────────────
const agent = await ensure('/admin/agents', (a) => a.name === 'Documents assistant', {
  name: 'Documents assistant',
  description: 'Reads the documents of the organization of the user that it acts for.',
  identityType: 'client_secret',
  capabilities: ['documents:read'],
  // The switch "May act on behalf of users" of the portal.
  canActOnBehalfOfUsers: true,
});
// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

// ── The registration ──────────────────────────────────────────────────
// It holds the public key itself: LumoAuth reads keys only from a public
// https address, and the stand-in has none.
const registration = await ensure('/admin/external-user-issuers', (r) => r.issuer === config.issuer, {
  name: 'Recipe stand-in (development only)',
  issuer: config.issuer,
  jwks,
  audiences: [config.audience],
  scopes: ['documents:read'],
  agentIds: [agent.agentId],
});

console.log(`The agent "${agent.name}" and the registration "${registration.name}" are ready.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret, USERS_ISSUER: config.issuer });
