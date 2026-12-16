import { AccessTokenError, createAccessTokenVerifier, type AccessTokenClaims } from '@lumoauth/agent';
import { LumoAuthAddress, LumoAuthBackend, LumoAuthNotFoundError } from '@lumoauth/backend';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';

const setting = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Copy .env.example to .env and fill it in.`);
  return value;
};
const baseUrl = process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev';
const orgId = setting('LUMOAUTH_ORG_ID');
const audience = setting('API_AUDIENCE');

// Checks the signature with the key set of the organization, and the issuer,
// the audience and the expiry. It keeps the key set in memory.
const verifier = createAccessTokenVerifier({
  issuer: new LumoAuthAddress({ baseUrl, orgId }).issuer,
  resource: audience,
});

// The API key asks LumoAuth about the person that the token names. Without the
// cache, a change of roles applies to the next request.
const lumo = new LumoAuthBackend({ baseUrl, orgId, secretKey: setting('LUMOAUTH_API_KEY'), cache: false });

export type AuthEnv = { Variables: { claims: AccessTokenClaims } };

const unauthorized = (challenge: string) =>
  new HTTPException(401, {
    res: Response.json({ error: 'invalid_token' }, { status: 401, headers: { 'WWW-Authenticate': challenge } }),
  });

/** 401 without a valid access token. Otherwise `c.var.claims` holds its claims. */
export const requireToken = createMiddleware<AuthEnv>(async (c, next) => {
  if (!c.req.header('authorization')) throw unauthorized('Bearer');
  try {
    const claims = await verifier.verifyRequest({
      method: c.req.method,
      // The public address, which a DPoP proof names. A proxy can change the one in c.req.url.
      url: new URL(c.req.path, audience).href,
      headers: c.req.raw.headers,
    });
    c.set('claims', claims);
  } catch (error) {
    // 503: the key set could not be read. That is an error of the server, not of the token.
    if (!(error instanceof AccessTokenError) || error.statusCode === 503) throw error;
    throw unauthorized('Bearer error="invalid_token"');
  }
  await next();
});

/** 403 when the person does not hold the permission. Use it after `requireToken`. */
export const requirePermission = (permission: string) =>
  createMiddleware<AuthEnv>(async (c, next) => {
    const allowed = await lumo.permissions
      .check(permission, undefined, { userId: c.var.claims.sub })
      .catch((error) => {
        // The token names no person of the organization, for example an application.
        if (error instanceof LumoAuthNotFoundError) return false;
        throw error;
      });
    if (!allowed) return c.json({ error: 'forbidden', permission }, 403);
    await next();
  });
