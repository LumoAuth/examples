// The stand-in for your identity provider: it signs the JWT of a signed-in
// user with the key that the setup script made. In your product, your
// identity provider issues this token.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = join(import.meta.dirname, '.stand-in');
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A JWT for one user: `iss`, `aud`, `sub`, `iat` and `exp`, signed with ES256. It lasts five minutes. */
export function userToken(user: string): string {
  const config = JSON.parse(readFileSync(join(folder, 'stand-in.json'), 'utf8')) as { issuer: string; audience: string };
  const key = createPrivateKey(readFileSync(join(folder, 'key.pem'), 'utf8'));
  const { x, y } = createPublicKey(key).export({ format: 'jwk' }) as { x: string; y: string };
  const kid = createHash('sha256').update(`{"crv":"P-256","kty":"EC","x":"${x}","y":"${y}"}`).digest('base64url');
  const now = Math.floor(Date.now() / 1000);
  const input = `${encode({ alg: 'ES256', typ: 'JWT', kid })}.${encode({ iss: config.issuer, aud: config.audience, sub: user, iat: now, exp: now + 300 })}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
