// The phone page of Kinocast: a person signs in with the authorization code flow
// (`lumoAuthMiddleware` of @lumoauth/express), sees the household's TVs, and removes one.
//
// This page has a browser session, so LumoAuth sends OIDC Back-Channel Logout tokens for
// it. `endSessionsOf()` is what the receiver in server.mjs calls.

import crypto from 'node:crypto';
import express from 'express';
import session from 'express-session';
import { lumoAuthMiddleware } from '@lumoauth/express';

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; background: #070b14; color: #f8fafc; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 480px; margin: 0 auto; padding: 24px 16px; display: grid; gap: 16px; }
  h1 { font-size: 1.5rem; margin: 0; }
  p { margin: 0; color: #94a3b8; }
  .tv { border: 1px solid rgba(148,163,184,.3); border-radius: 14px; padding: 16px; display: grid; gap: 10px; background: #0f172a; }
  .tv strong { font-size: 1.05rem; }
  .note { border-radius: 10px; padding: 12px; background: rgba(245,158,11,.14); color: #fbbf24; }
  button, .button { font: inherit; border-radius: 10px; padding: 12px 16px; border: 1px solid rgba(148,163,184,.36);
    background: #182235; color: #f8fafc; text-decoration: none; text-align: center; cursor: pointer; }
  .danger { background: rgba(239,68,68,.16); color: #f87171; }
  .primary { background: #38bdf8; color: #04070e; border-color: #38bdf8; }
  a { color: #38bdf8; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

export function createHouseholdPage({
  baseUrl,
  orgId,
  clientId,
  clientSecret,
  sessionSecret,
  publicUrl,
  householdId,
  listDevicesFor,
  removeDeviceAs,
}) {
  const router = express.Router();

  if (!orgId || !clientId || !clientSecret || !sessionSecret) {
    router.get('/household', (_req, res) => {
      res.status(503).send(
        page(
          'Kinocast setup',
          `<h1>Finish the setup</h1>
           <p>Run <code>npm run seed</code>, copy HOUSEHOLD_CLIENT_ID, HOUSEHOLD_CLIENT_SECRET and
           SESSION_SECRET into <code>.env</code>, and start the API again.</p>`,
        ),
      );
    });
    return { router, endSessionsOf: () => 0 };
  }

  // The memory store is for the example. Use Redis or a database in production.
  const store = new session.MemoryStore();
  /** @type {Map<string, string>} session ID -> user ID of the signed-in person */
  const signedIn = new Map();

  router.use(
    ['/auth', '/household'],
    session({
      name: 'kinocast.household',
      secret: sessionSecret,
      store,
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, sameSite: 'lax', secure: publicUrl.startsWith('https://'), path: '/' },
    }),
  );

  // Adds /auth/login, /auth/callback and /auth/logout, with PKCE and a checked `state`.
  const auth = lumoAuthMiddleware({
    baseUrl,
    organization: orgId,
    clientId,
    clientSecret,
    postLoginRedirect: '/household',
    postLogoutRedirect: '/household',
  });
  router.use((req, res, next) => (req.session ? auth(req, res, next) : next()));

  router.get('/household', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    if (!req.user) {
      res.send(
        page(
          'Kinocast household',
          `<h1>Kinocast household</h1>
           ${req.query.removed ? '<div class="note" role="status">The TV is signed out, and so is this phone.</div>' : ''}
           <p>Sign in to see the TVs of your household and to remove one.</p>
           <a class="button primary" href="/auth/login">Sign in with LumoAuth</a>`,
        ),
      );
      return;
    }

    signedIn.set(req.sessionID, req.user.sub);
    req.session.csrf ??= crypto.randomBytes(24).toString('base64url');
    const notice = req.session.notice;
    delete req.session.notice;

    const { isOwner, devices } = await listDevicesFor(req.user.sub);
    const list = devices
      .map(
        (d) => `<section class="tv">
          <strong>${escapeHtml(d.deviceName)}</strong>
          <p>${escapeHtml(d.email || d.sub)} is signed in. Screen ${d.liveSseConnections > 0 ? 'on' : 'off'}.</p>
          <form method="post" action="/household/remove">
            <input type="hidden" name="csrf" value="${escapeHtml(req.session.csrf)}">
            <input type="hidden" name="deviceId" value="${escapeHtml(d.deviceId)}">
            <button class="danger" type="submit">Remove this TV</button>
          </form>
        </section>`,
      )
      .join('');

    res.send(
      page(
        'Kinocast household',
        `<h1>TVs in ${escapeHtml(householdId)}</h1>
         <p>Signed in as ${escapeHtml(req.user.email || req.user.sub)}${isOwner ? ', household owner' : ''}.</p>
         ${notice ? `<div class="note" role="status">${escapeHtml(notice)}</div>` : ''}
         ${list || '<p>No TV is signed in.</p>'}
         <p>Removing a TV ends every session of the account on it, on this phone too when the account is yours.</p>
         <a class="button" href="/auth/logout">Sign out on this phone</a>`,
      ),
    );
  });

  router.post('/household/remove', express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
    if (!req.user) {
      res.redirect(303, '/household');
      return;
    }
    const expected = Buffer.from(String(req.session.csrf ?? ''));
    const given = Buffer.from(String(req.body?.csrf ?? ''));
    if (expected.length === 0 || expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
      res.status(403).send(page('Kinocast', '<h1>The form expired</h1><p><a href="/household">Open the page again</a></p>'));
      return;
    }
    const result = await removeDeviceAs(req.user, String(req.body?.deviceId ?? ''));
    if (result.ownAccount) {
      // The sessions of this account ended, so the page signs out as well.
      req.session.destroy(() => res.redirect(303, '/household?removed=1'));
      return;
    }
    req.session.notice = result.ok ? 'The TV is signed out.' : result.message;
    res.redirect(303, '/household');
  });

  return {
    router,
    /**
     * Ends the phone-page sessions of one person. LumoAuth names the person (`sub`) in
     * every logout token. A token without one ends all pages, which is the safe answer.
     */
    endSessionsOf(sub) {
      let ended = 0;
      for (const [sessionId, userId] of signedIn) {
        if (sub && userId !== sub) continue;
        signedIn.delete(sessionId);
        store.destroy(sessionId, () => {});
        ended += 1;
      }
      return ended;
    },
  };
}
