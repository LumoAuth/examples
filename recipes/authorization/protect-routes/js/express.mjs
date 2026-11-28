// An API in Express with three routes: one for everybody, one for a valid
// access token, and one that needs the permission documents.edit.
//
//   node authorization/protect-routes/js/express.mjs
import express from 'express';
import { AccessTokenError, createAccessTokenVerifier, parseAuthorizationHeader } from '@lumoauth/agent';
import { LumoAuthBackend } from '@lumoauth/backend';

const issuer = `${process.env.LUMOAUTH_URL.replace(/\/+$/, '')}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
// The address of this API. A token is valid here only when its `aud` names it.
const audience = process.env.API_AUDIENCE ?? 'http://localhost:3001';
const permission = process.env.PERMISSION ?? 'documents.edit';

// The verifier checks the signature with the key set of the organization,
// and the issuer, the audience and the expiry. It keeps the key set in memory.
const verifier = createAccessTokenVerifier({ issuer, resource: audience });
// The API key asks LumoAuth about the person that the token names.
const lumo = new LumoAuthBackend({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  secretKey: process.env.LUMOAUTH_API_KEY,
});

// 401 without a valid token. Otherwise `req.auth` holds the claims.
async function requireToken(req, res, next) {
  const header = parseAuthorizationHeader(req.get('authorization'));
  if (!header) return res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'invalid_token' });
  try {
    req.auth = await verifier.verify(header.token);
    next();
  } catch (error) {
    if (!(error instanceof AccessTokenError)) return next(error);
    res.status(401).set('WWW-Authenticate', 'Bearer error="invalid_token"').json({ error: 'invalid_token' });
  }
}

// 403 when the person does not hold the permission. The check runs before the handler.
const requirePermission = (slug) => async (req, res, next) => {
  try {
    const allowed = await lumo.permissions.check(slug, undefined, { userId: req.auth.sub });
    if (!allowed) return res.status(403).json({ error: 'forbidden', permission: slug });
    next();
  } catch (error) {
    next(error);
  }
};

const app = express();
app.get('/public', (req, res) => res.json({ message: 'Hello, everybody.' }));
app.get('/me', requireToken, (req, res) => res.json({ sub: req.auth.sub }));
app.put('/documents/:id', requireToken, requirePermission(permission), (req, res) =>
  res.json({ document: req.params.id, saved: true }),
);

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`API on http://localhost:${port}`));
