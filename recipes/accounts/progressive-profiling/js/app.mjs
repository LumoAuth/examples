// A web app that shows the answers that LumoAuth collected at sign-in. The
// app has no form for them: LumoAuth asks the questions on its own page,
// between the sign-in and the return to the app.
//
//   node accounts/progressive-profiling/js/app.mjs
//
// Then open http://localhost:3000.
import express from 'express';
import session from 'express-session';
import { randomBytes } from 'node:crypto';
import { LumoAuth } from '@lumoauth/client';
import { lumoAuthMiddleware } from '@lumoauth/express';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const organization = process.env.LUMOAUTH_ORG_ID;
const port = process.env.PORT ?? 3000;

const app = express();
app.use(session({ secret: randomBytes(32).toString('hex'), resave: false, saveUninitialized: false }));

// Another site must not be able to sign a person out. This guard runs before
// /auth/logout of the middleware. A GET signs out at once only when the
// browser says that it comes from this app or from a typed address. Any other
// GET gets a page with a button, and a POST must come from this app.
app.all('/auth/logout', (req, res, next) => {
  const site = req.get('Sec-Fetch-Site');
  if (req.method === 'POST') {
    const origin = req.get('Origin');
    if (origin && origin !== 'null' ? origin === `${req.protocol}://${req.get('Host')}` : site === 'same-origin') return next();
    return res.status(403).send('Sign-out refused: the request did not come from this app.');
  }
  if (site === 'same-origin' || site === 'none') return next();
  res.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  });
  res.send('<p>Do you want to sign out?</p><form method="post"><button>Sign out</button></form>');
});

// The middleware adds /auth/login, /auth/callback and /auth/logout. The scope
// abac:read lets the app read the attributes of the signed-in person.
app.use(
  lumoAuthMiddleware({
    baseUrl,
    organization,
    clientId: process.env.LUMOAUTH_CLIENT_ID,
    scope: 'openid profile email abac:read',
  }),
);

app.get('/', async (req, res) => {
  if (!req.user) {
    res.send('<h1>Acme Onboarding</h1><p>Nobody is signed in.</p><p><a href="/auth/login">Sign in</a></p>');
    return;
  }

  // The answers are not claims of the ID token. They are attributes of the
  // person, and the server reads them with the access token of the session.
  // A browser cannot make this call: the endpoint sends no CORS headers.
  const lumo = new LumoAuth({ baseUrl, orgId: organization, token: req.session.__lumoAuth.tokens.access_token });
  const { attributes } = await lumo.abac.getMyAttributes();

  // An answer that the person typed has the prefix "self_". Nobody verified
  // it, so show it, and do not decide access from it.
  const jobTitle = attributes.self_job_title ?? 'not asked yet';
  const teamSize = attributes.self_team_size ?? 'not asked yet';
  console.log(`${req.user.email}: job title "${jobTitle}", team size "${teamSize}"`);
  res.send(
    `<h1>Acme Onboarding</h1><p>Signed in as ${req.user.email}</p>` +
      `<p>Job title: ${jobTitle}</p><p>Team size: ${teamSize}</p><p><a href="/auth/logout">Sign out</a></p>`,
  );
});

app.listen(port, () => console.log(`Acme Onboarding: http://localhost:${port}`));
