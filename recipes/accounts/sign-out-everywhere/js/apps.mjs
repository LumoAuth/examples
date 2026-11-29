// Two applications of one organization, in one process: "Acme Store" and
// "Acme Help Center". Sign in to both, then sign out in one of them. LumoAuth
// ends its session and sends a logout token to the other application.
//
//   node accounts/sign-out-everywhere/js/apps.mjs
import express from 'express';
import session from 'express-session';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';
import { randomBytes } from 'node:crypto';
import { lumoAuthMiddleware } from '@lumoauth/express';

const baseUrl = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
const organization = process.env.LUMOAUTH_ORG_ID;

// The discovery document names the issuer and the keys of the organization.
const discovery = await (await fetch(`${baseUrl}/orgs/${organization}/api/v1/.well-known/openid-configuration`)).json();
const keys = createRemoteJWKSet(new URL(discovery.jwks_uri));
const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

function start(name, port, clientId) {
  const store = new session.MemoryStore();
  const app = express();

  // Back-channel logout. LumoAuth calls this address from its own servers, so
  // the request has no cookie. The signed logout token is the only proof.
  app.post('/backchannel-logout', express.urlencoded({ extended: false }), async (req, res) => {
    let token;
    try {
      // Verify it as you verify an ID token: signature, issuer and audience.
      ({ payload: token } = await jwtVerify(req.body?.logout_token ?? '', keys, {
        issuer: discovery.issuer,
        audience: clientId,
        typ: 'logout+jwt',
      }));
      if (!token.events?.[LOGOUT_EVENT] || token.nonce || !(token.sid || token.sub)) throw new Error('not a logout token');
    } catch {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    // End each of this application's sessions that belongs to the LumoAuth
    // session. A token with no sid ends every session of the person.
    store.all((error, sessions) => {
      for (const [id, data] of Object.entries(sessions ?? {})) {
        const idToken = data.__lumoAuth?.tokens?.id_token;
        const claims = idToken ? decodeJwt(idToken) : {};
        if (token.sid ? claims.sid === token.sid : claims.sub === token.sub) store.destroy(id);
      }
      console.log(`${name}: logout token accepted, session ended`);
      res.set('Cache-Control', 'no-store').sendStatus(200);
    });
  });

  // Each application has its own cookie name: both run on localhost.
  app.use(session({ name: `session-${port}`, store, secret: randomBytes(32).toString('hex'), resave: false, saveUninitialized: false }));

  // Another site must not be able to sign a person out. This guard runs before
  // /auth/logout of the middleware. A GET signs out at once only when the
  // browser says that it comes from this app or from a typed address. Any
  // other GET gets a page with a button, and a POST must come from this app.
  app.all('/auth/logout', (req, res, next) => {
    const site = req.get('Sec-Fetch-Site');
    if (req.method === 'POST') {
      const origin = req.get('Origin');
      if (origin && origin !== 'null' ? origin === `http://localhost:${port}` : site === 'same-origin') return next();
      return res.status(403).send('Sign-out refused: the request did not come from this app.');
    }
    if (site === 'same-origin' || site === 'none') return next();
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      // No form-action: Chromium applies it to the redirect to LumoAuth too.
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    });
    res.send('<p>Do you want to sign out?</p><form method="post"><button>Sign out</button></form>');
  });

  // The middleware adds /auth/login, /auth/callback and /auth/logout. With an
  // absolute return address, /auth/logout also ends the session at LumoAuth:
  // it redirects to the end-session endpoint with the ID token as the hint.
  app.use(lumoAuthMiddleware({ baseUrl, organization, clientId, postLogoutRedirect: `http://localhost:${port}/` }));

  app.get('/', (req, res) => {
    res.send(
      req.user
        ? `<h1>${name}</h1><p>Signed in as ${req.user.email}.</p><p><a href="/auth/logout">Sign out</a></p>`
        : `<h1>${name}</h1><p>Signed out.</p><p><a href="/auth/login">Sign in</a></p>`,
    );
  });

  app.listen(port, () => console.log(`${name}: http://localhost:${port}`));
}

start('Acme Store', process.env.STORE_PORT ?? 3001, process.env.STORE_CLIENT_ID);
start('Acme Help Center', process.env.HELP_PORT ?? 3002, process.env.HELP_CLIENT_ID);
