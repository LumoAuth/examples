// Reads the public keys that sign the tokens of your organization, and
// verifies a token with them. The private keys stay in your key service.
//
//   node b2b/keys-in-your-kms/js/keys.mjs
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';

const issuer = `${process.env.LUMOAUTH_URL.replace(/\/+$/, '')}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// The discovery document names the address of the key set.
const discovery = await (await fetch(`${issuer}/.well-known/openid-configuration`)).json();
console.log(`key set: ${discovery.jwks_uri}`);

// During a rotation the set holds the old key and the new key.
const { keys } = await (await fetch(discovery.jwks_uri)).json();
for (const key of keys) console.log(`key: ${key.kid} (${key.alg}, ${key.kty})`);

// jose picks the key by the `kid` of the token. When a token names a key that
// it has not seen, it reads the key set again, as after a rotation.
const token = process.env.ACCESS_TOKEN;
const { kid, alg } = decodeProtectedHeader(token);
// An API also checks `aud`. This program accepts a token for any audience.
const { payload } = await jwtVerify(token, createRemoteJWKSet(new URL(discovery.jwks_uri)), { issuer });
console.log(`token: signed with ${kid} (${alg}), valid, subject ${payload.sub}`);
