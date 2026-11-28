// The Payouts API. It verifies the access token of each request. Before it
// sends money, it checks how and when the person signed in. When that is not
// enough, it answers with a step-up challenge (RFC 9470).
import express from 'express';
import { AccessTokenError, createAccessTokenVerifier, issuerFor } from '@lumoauth/agent';

// The identifier of this API. Tokens name it as their audience.
export const API_RESOURCE = process.env.API_RESOURCE ?? 'https://payouts.example.com';
// A payout needs a second factor that is at most this old, in seconds.
const MAX_AGE = Number(process.env.MAX_AGE ?? 300);
// An authenticator app (tier 3) or a stronger factor.
const STRONG_ENOUGH = ['urn:lumoauth:acr:mfa', 'urn:lumoauth:acr:mfa:strong', 'urn:lumoauth:acr:mfa:phr'];

const verifier = createAccessTokenVerifier({
  issuer: issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID),
  resource: API_RESOURCE,
});

export const api = express();

api.use(async (req, res, next) => {
  try {
    const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
    req.token = await verifier.verifyRequest({ method: req.method, url, headers: req.headers });
    next();
  } catch (error) {
    if (!(error instanceof AccessTokenError)) return next(error);
    res.status(401).set('WWW-Authenticate', 'Bearer error="invalid_token"').json({ error: 'invalid_token' });
  }
});

// Any signed-in person may read the balance.
api.get('/balance', (req, res) => {
  res.json({ balance: '1,250.00 EUR', amr: req.token.amr ?? [] });
});

// acr names the strongest factor of the sign-in. auth_time is when the person signed in.
api.post('/payouts', (req, res) => {
  const { acr, amr, auth_time: authTime } = req.token;
  const recent = typeof authTime === 'number' && Date.now() / 1000 - authTime <= MAX_AGE;
  if (!STRONG_ENOUGH.includes(acr) || !recent) {
    // The challenge tells the app what to ask LumoAuth for.
    res.set(
      'WWW-Authenticate',
      `Bearer error="insufficient_user_authentication", error_description="A recent second factor is required", acr_values="urn:lumoauth:acr:mfa", max_age="${MAX_AGE}"`,
    );
    return res.status(401).json({ error: 'insufficient_user_authentication' });
  }
  res.status(201).json({ payout: 'sent', amount: '250.00 EUR', acr, amr });
});
