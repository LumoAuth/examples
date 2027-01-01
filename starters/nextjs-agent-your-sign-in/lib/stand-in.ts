import 'server-only';
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// A LOCAL STAND-IN for the identity provider that your application has.
//
// It exists so that this starter runs on your computer without an account at
// Clerk, Auth0 or another provider. It signs in one of two fixed demo users
// without a password, and it issues signed JWTs for that user, as a real
// identity provider does. It is not a product and it protects nothing: never
// deploy it. To use your real identity provider, change lib/user.ts and
// delete this file, app/stand-in/ and scripts/setup.mjs.

/** The demo users of the stand-in. `id` is the `sub` of their tokens. */
export const DEMO_USERS = [
  { id: 'user_ada', name: 'Ada Park' },
  { id: 'user_ben', name: 'Ben Ortiz' },
] as const;

export type DemoUser = (typeof DEMO_USERS)[number];

/** The cookie that holds the session of the stand-in. */
export const SESSION_COOKIE = 'stand_in_session';
const SESSION_SECONDS = 8 * 60 * 60;
/** A user token lasts five minutes. LumoAuth accepts a token for 600 seconds after its `iat` by default. */
const USER_TOKEN_SECONDS = 300;
/** The `aud` of a session. It is never the audience that LumoAuth accepts. */
const SESSION_AUDIENCE = 'stand-in-session';

interface StandIn {
  issuer: string;
  /** The `aud` of a user token: the audience of the registration in LumoAuth. */
  audience: string;
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicJwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string; kid: string; use: 'sig'; alg: 'ES256' };
}

let loaded: StandIn | undefined;

/** The stand-in with the key that `npm run setup` made, or null before that command ran. */
export function standIn(): StandIn | null {
  // The stand-in works on your own computer only: with any other address of the application it is off.
  const host = new URL(process.env.APP_URL || 'http://localhost:3000').hostname;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return null;
  if (loaded) return loaded;
  const folder = join(process.cwd(), '.stand-in');
  const keyFile = join(folder, 'key.pem');
  const configFile = join(folder, 'stand-in.json');
  if (!existsSync(keyFile) || !existsSync(configFile)) return null;
  const config = JSON.parse(readFileSync(configFile, 'utf8')) as { issuer: string; audience: string };
  const privateKey = createPrivateKey(readFileSync(keyFile, 'utf8'));
  const publicKey = createPublicKey(privateKey);
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  // RFC 7638: the thumbprint of the public key is its key ID.
  const kid = createHash('sha256').update(`{"crv":"P-256","kty":"EC","x":"${x}","y":"${y}"}`).digest('base64url');
  loaded = {
    issuer: config.issuer,
    audience: config.audience,
    kid,
    privateKey,
    publicKey,
    publicJwk: { kty: 'EC', crv: 'P-256', x, y, kid, use: 'sig', alg: 'ES256' },
  };
  return loaded;
}

const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A JWT with an ES256 signature of the stand-in's key. */
function signJwt(idp: StandIn, claims: Record<string, unknown>): string {
  const body = `${encode({ alg: 'ES256', typ: 'JWT', kid: idp.kid })}.${encode(claims)}`;
  const signature = sign('sha256', Buffer.from(body), { key: idp.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${body}.${signature.toString('base64url')}`;
}

/** The claims of a JWT that the stand-in signed and that has not expired, or null. */
function verifyJwt(idp: StandIn, token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: unknown };
    if (header.alg !== 'ES256') return null;
    const valid = verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: idp.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url'));
    if (!valid) return null;
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    return typeof claims.exp === 'number' && claims.exp > Date.now() / 1000 ? claims : null;
  } catch {
    return null;
  }
}

/** The value of the session cookie for a demo user. */
export function newSession(idp: StandIn, user: DemoUser): { value: string; maxAge: number } {
  const now = Math.floor(Date.now() / 1000);
  return {
    value: signJwt(idp, { iss: idp.issuer, aud: SESSION_AUDIENCE, sub: user.id, iat: now, exp: now + SESSION_SECONDS }),
    maxAge: SESSION_SECONDS,
  };
}

/** The demo user of a session cookie, or null when the cookie is missing, expired or not signed by this stand-in. */
export function userOfSession(idp: StandIn, cookie: string | undefined): DemoUser | null {
  if (!cookie) return null;
  const claims = verifyJwt(idp, cookie);
  if (!claims || claims.aud !== SESSION_AUDIENCE) return null;
  return DEMO_USERS.find((user) => user.id === claims.sub) ?? null;
}

/** The user tokens that are still fresh, by user. */
const issued = new Map<string, { token: string; renewAt: number }>();

/**
 * A JWT that says who the signed-in user is: `iss`, `aud`, `sub`, `iat` and
 * `exp`, as LumoAuth needs them. The same token is returned until one minute
 * before it expires, so the agent does not ask LumoAuth again for each request.
 */
export function userTokenFor(idp: StandIn, user: DemoUser): string {
  const now = Math.floor(Date.now() / 1000);
  const have = issued.get(user.id);
  if (have && have.renewAt > now) return have.token;
  const token = signJwt(idp, { iss: idp.issuer, aud: idp.audience, sub: user.id, name: user.name, iat: now, exp: now + USER_TOKEN_SECONDS });
  issued.set(user.id, { token, renewAt: now + USER_TOKEN_SECONDS - 60 });
  return token;
}
