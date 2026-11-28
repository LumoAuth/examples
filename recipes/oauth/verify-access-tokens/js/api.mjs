// The Reports API. It verifies the access token of each request with the
// published keys of the organization: no call to LumoAuth for each request.
import express from 'express';
import { AccessTokenError, accessTokenScopes, createAccessTokenVerifier, issuerFor } from '@lumoauth/agent';

// The verifier reads the discovery document once and caches the key set.
// A token with a key ID that it has not seen makes it fetch the keys again.
const verifier = createAccessTokenVerifier({
  issuer: issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID),
  // The identifier of this API. The token must name it as its audience.
  resource: process.env.API_RESOURCE ?? 'https://reports.example.com',
});

// Verifies the token of the request, then checks the scope of the route.
const requireToken = (scope) => async (req, res, next) => {
  try {
    const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
    req.token = await verifier.verifyRequest({ method: req.method, url, headers: req.headers });
  } catch (error) {
    if (!(error instanceof AccessTokenError)) return next(error);
    return res.status(401).set('WWW-Authenticate', 'Bearer error="invalid_token"').json({ error: error.code, error_description: error.message });
  }
  if (!accessTokenScopes(req.token).includes(scope)) {
    return res.status(403).json({ error: 'insufficient_scope', error_description: `Missing: ${scope}` });
  }
  next();
};

// What the API learned from the token: who calls, with which scopes, whether
// the caller is an agent, and who acts for the subject (the `act` claim).
const caller = (claims) => {
  const actors = [];
  for (let actor = claims.act; actor; actor = actor.act) actors.push(actor.sub);
  return { subject: claims.sub, scopes: accessTokenScopes(claims), agent: claims.is_agent === true, actors };
};

export const app = express();
app.get('/reports', requireToken('reports:read'), (req, res) => res.json(caller(req.token)));
app.post('/reports', requireToken('reports:write'), (req, res) => res.status(201).json(caller(req.token)));
