// An agent gets an AAuth token for one API and signs a request with its own
// key. The API, which AAuth calls the resource, verifies the token and the
// signature. One program plays both parts, so that you can read the whole
// exchange in one file.
//
//   node agents/aauth-signed-requests/js/aauth.mjs
import { createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto';
import {
  AAuthClient,
  buildSignatureBase,
  contentDigestSha256,
  signRequest,
  verifyAuthToken,
  verifySignatureBase,
} from '@lumoauth/agent';

const AGENT = process.env.AAUTH_AGENT ?? 'https://supplier-lookup.example.com';
const RESOURCE = process.env.AAUTH_RESOURCE ?? 'https://suppliers.example.com';
const KEY_ID = 'key-1';

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
const agent = new AAuthClient({ agentIdentifier: AGENT, privateKeyPem: process.env.LUMOAUTH_AGENT_PRIVATE_KEY, kid: KEY_ID });
const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

// ----- The agent -----

// 1. The agent token says which key signs the requests of the agent. The
//    agent signs this JWT itself, with a key of its registered key set.
function agentToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = { typ: 'agent+jwt', alg: 'EdDSA', kid: KEY_ID };
  const claims = {
    iss: AGENT,
    sub: `${AGENT}/session/main`,
    aud: agent.issuer,
    iat: now,
    exp: now + 300,
    jti: randomUUID(),
    cnf: { jwk: agent.publicJwk },
  };
  const input = `${base64url(header)}.${base64url(claims)}`;
  const signature = sign(null, Buffer.from(input), createPrivateKey(process.env.LUMOAUTH_AGENT_PRIVATE_KEY));
  return `${input}.${signature.toString('base64url')}`;
}

// ----- The resource -----

// 2. The resource asks LumoAuth for a resource token. The token names the
//    agent, the key of the agent and the scope that the resource allows.
//    The resource signs this request with its own key.
async function resourceToken(agentIdentifier, agentKeyThumbprint) {
  const url = `${agent.issuer}/aauth/resource/token`;
  const body = JSON.stringify({
    resource: RESOURCE,
    agent: agentIdentifier,
    agent_jkt: agentKeyThumbprint,
    scope: 'suppliers:read',
  });
  const headers = signRequest(process.env.RESOURCE_PRIVATE_KEY, 'POST', url, { body });
  const answer = await fetch(url, { method: 'POST', headers, body });
  if (!answer.ok) throw new Error(`The resource token was refused: ${answer.status} ${await answer.text()}`);
  return (await answer.json()).resource_token;
}

// 5. The resource verifies a request. It checks the auth token, the digest
//    of the body, and that the key of the token signed this request.
async function verifyRequest({ method, url, headers, body }) {
  let claims;
  try {
    const token = headers.Authorization.replace(/^Bearer /, '');
    claims = await verifyAuthToken(token, { issuer: agent.issuer, resource: RESOURCE });
  } catch (error) {
    return `refused: ${error.message}`;
  }

  if (headers['Content-Digest'] !== contentDigestSha256(body)) return 'refused: the body does not match its digest';

  // The signature must cover the parts that matter, and it must be recent.
  const [, list, created, nonce] = headers['Signature-Input'].match(/^sig1=\(([^)]*)\);created=(\d+);nonce="([^"]+)"$/);
  const components = list.split(' ').map((name) => name.replaceAll('"', ''));
  for (const name of ['@method', '@authority', '@path', 'content-digest', 'authorization']) {
    if (!components.includes(name)) return `refused: the signature does not cover ${name}`;
  }
  if (Math.abs(Date.now() / 1000 - Number(created)) > 60) return 'refused: the signature is too old';

  // Rebuild the text that the agent signed, from the request as it arrived.
  const { host, pathname } = new URL(url);
  const values = {
    '@method': method,
    '@authority': host,
    '@path': pathname,
    'signature-key': headers['Signature-Key'] ?? '',
    'content-digest': headers['Content-Digest'],
    'content-type': headers['Content-Type'],
    authorization: headers.Authorization,
  };
  const base = buildSignatureBase(components, values, Number(created), nonce);
  const signature = headers.Signature.slice('sig1=:'.length, -1);
  const key = createPublicKey({ key: claims.cnf.jwk, format: 'jwk' });
  if (!verifySignatureBase(base, signature, key)) return 'refused: the signature does not fit the key of the token';

  return `accepted, agent ${claims.agent}, scope ${claims.scope}`;
}

// ----- The exchange -----

// 3. The agent sends both tokens to LumoAuth in a signed request, and
//    receives an auth token for this resource. The token carries its key.
const authorization = await agent.requestAuthToken({
  agentToken: agentToken(),
  resourceToken: await resourceToken(AGENT, agent.publicJwkThumbprint),
});
if ('authorizationRequired' in authorization) throw new Error('A person must approve first. See "Before you start".');
console.log(`auth token: ${authorization.tokenType}, valid for ${authorization.expiresIn} seconds`);

// 4. The agent signs one request: the method, the address, the digest of the
//    body and the Authorization header.
const url = `${RESOURCE}/v1/suppliers/search`;
const body = JSON.stringify({ name: 'Northwind Labs' });
const bearer = `Bearer ${authorization.authToken}`;
const headers = { Authorization: bearer, ...agent.signRequest('POST', url, { body, authorization: bearer }) };
console.log(`signed: ${headers['Signature-Input'].match(/\(([^)]*)\)/)[1].replaceAll('"', '')}`);

console.log(`request as signed: ${await verifyRequest({ method: 'POST', url, headers, body })}`);

// 6. Somebody changes the body on the way. The signature still covers the
//    old digest, so the resource refuses the request.
const changed = body.replace('Northwind Labs', 'Northwind Labz');
console.log(`request after a change: ${await verifyRequest({ method: 'POST', url, headers, body: changed })}`);
