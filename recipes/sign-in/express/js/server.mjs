// An Express app with sign-in: the hosted sign-in page, a session on the
// server, a protected page, a protected API route and sign-out.
//
//   node sign-in/express/js/server.mjs
import express from 'express';
import session from 'express-session';
import { lumoAuthMiddleware, requireAuth } from '@lumoauth/express';

const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const app = express();

// The session of express-session holds the tokens. The browser gets only the
// session cookie. Mount it before the LumoAuth middleware.
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: appUrl.startsWith('https:') },
  }),
);

// Adds /auth/login, /auth/callback and /auth/logout, and sets req.user from
// the session on every other request.
app.use(
  lumoAuthMiddleware({
    baseUrl: process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
    organization: process.env.LUMOAUTH_ORG_ID,
    clientId: process.env.LUMOAUTH_CLIENT_ID,
    clientSecret: process.env.LUMOAUTH_CLIENT_SECRET,
    // An absolute address: sign-out then also ends the session at LumoAuth.
    postLogoutRedirect: `${appUrl}/`,
  }),
);

// A public page.
app.get('/', (req, res) => {
  if (!req.user) return res.send('<p>Nobody is signed in.</p><a href="/auth/login">Sign in</a>');
  res.send(
    `<p>Signed in as ${req.user.email}.</p>` +
      '<p><a href="/dashboard">Dashboard</a> · <a href="/api/me">Profile as JSON</a> · <a href="/auth/logout">Sign out</a></p>',
  );
});

// A protected page: a signed-out visitor goes to sign-in and comes back here.
app.get('/dashboard', (req, res) => {
  if (!req.user) return res.redirect('/auth/login?return_to=/dashboard');
  res.send(`<h1>Dashboard</h1><p>User ID: ${req.user.sub}</p><a href="/">Home</a>`);
});

// A protected API route: requireAuth() answers 401 without a session.
app.get('/api/me', requireAuth(), (req, res) => {
  res.json({ sub: req.user.sub, email: req.user.email, name: req.user.name });
});

// requireAuth() can also ask for scopes of the token: 403 when one is missing.
app.get('/api/email', requireAuth({ scopes: ['email'] }), (req, res) => {
  res.json({ email: req.user.email });
});

app.listen(new URL(appUrl).port || 3000, () => console.log(`Listening on ${appUrl}`));
