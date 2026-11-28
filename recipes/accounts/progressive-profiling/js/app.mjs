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
