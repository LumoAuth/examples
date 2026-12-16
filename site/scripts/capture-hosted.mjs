#!/usr/bin/env node
/**
 * Takes the screenshots of the "Hosted pages" entries from a running
 * LumoAuth development server with the demo dataset.
 *
 *   node scripts/capture-hosted.mjs                 every shot
 *   node scripts/capture-hosted.mjs sign-in mfa     the shots of some entries
 *   node scripts/capture-hosted.mjs consent/details one view
 *   node scripts/capture-hosted.mjs --list          the shot list
 *
 * Output: static/img/hosted/<entry>/<view>-<look>-<device>.webp, and
 * static/img/hosted/manifest.json, which <HostedPreview> reads. A shot that
 * fails is reported and left out of the manifest, so a page never shows a
 * broken image.
 *
 * Looks:
 *   light, dark   the default look, from the demo organization "Contoso
 *                 Starter", which has no branding
 *   brand         the look of "Northwind Labs", a fictional customer with
 *                 its own logo, colour and photo
 *
 * Two kinds of shots:
 *   VIEWS    one address for each shot. A new browser window for each.
 *   STORIES  a flow with several steps, for example "ask for a link, open the
 *            mail, set a password". One window goes through the flow, and each
 *            step is photographed in every look and size.
 *
 * Every person and organization in the shots is fictional demo data. The
 * script signs in with the public accounts of the demo dataset. It creates
 * what a flow needs (an API key, an application, an invitation) as an
 * administrator of the demo organization would, and removes it at the end.
 * Use a development server only.
 *
 * Needs: the development server with the demo dataset and its mail catcher,
 * Playwright with Chromium, and Python with Pillow (WebP). Environment:
 *   LUMO_BASE_URL     default https://localhost:8000
 *   LUMO_MAIL_URL     the Mailpit of that server, default http://localhost:8025
 *   LUMO_PLAYWRIGHT   a package.json from which `playwright` resolves
 *   LUMO_BRAND_DIR    the folder with the Northwind brand files
 *   LUMO_APP_SHOTS_DIR  a folder with screenshots of the phone app, for the
 *                     "push-approval" entry
 *   LUMO_CLIENT_URL   a public HTTPS address that leads to port 3400 of this
 *                     machine. The server reads the metadata document of an
 *                     external client there. Without it, "consent/external" is
 *                     not taken.
 *   LUMO_EMAIL_LOGO   the logo of the default emails (a PNG)
 *   LUMO_OUT_DIR      write somewhere else, for a trial
 */
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import httpServer from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(here, '..');
const WORKSPACE = path.resolve(SITE, '..', '..');
const require = createRequire(process.env.LUMO_PLAYWRIGHT ?? path.join(WORKSPACE, 'package.json'));
const {chromium} = require('playwright');

const BASE = (process.env.LUMO_BASE_URL ?? 'https://localhost:8000').replace(/\/$/, '');
const MAIL = (process.env.LUMO_MAIL_URL ?? 'http://localhost:8025').replace(/\/$/, '');
// The address of the hosted service. It stands in the pictures where the page
// prints the address of the development server.
const PUBLIC_HOST = 'app.lumoauth.dev';
// An external client, with a fictional address in the pictures.
const CLIENT_URL = process.env.LUMO_CLIENT_URL?.replace(/\/$/, '');
const SHOWN_AS = [[new URL(BASE).host, PUBLIC_HOST], ...(CLIENT_URL ? [[new URL(CLIENT_URL).host, 'desk-assistant.example.com']] : [])];
const OUT = process.env.LUMO_OUT_DIR ?? path.join(SITE, 'static', 'img', 'hosted');
const BRAND_BASE = 'https://docs.lumoauth.dev/img/demo/northwind-labs';
const BRAND_DIR = process.env.LUMO_BRAND_DIR ?? path.join(WORKSPACE, 'docs', 'static', 'img', 'demo', 'northwind-labs');
const EMAIL_LOGO = process.env.LUMO_EMAIL_LOGO ?? path.join(WORKSPACE, 'server', 'public', 'images', 'email', 'lumoauth-lockup.png');
const APP_SHOTS_DIR = process.env.LUMO_APP_SHOTS_DIR ?? path.join(WORKSPACE, 'blog', 'assets', 'images', 'posts', 'lumo-authenticator');

// The demo dataset: "Demo dataset" in the README of the server.
const PASSWORD = 'Northwind#Demo2026';
const TEMPORARY_PASSWORD = 'Temporary#Demo2026';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXPNORTHWND';
const SUPPORT_AGENT_KEY = 'agk_northwind_demo_support_triage_0001';
const NORTHWIND = 'northwind-labs';
const CONTOSO = 'contoso-starter';
const staff = (name) => ({org: NORTHWIND, email: `${name}@northwind-labs.test`});
const PEOPLE = {
  maya: staff('maya.chen'), // administrator
  zara: staff('zara.ahmed'),
  olivia: staff('olivia.brooks'),
  aisha: staff('aisha.rahman'),
  sofia: staff('sofia.martins'),
  kenji: {...staff('kenji.watanabe'), totp: TOTP_SECRET},
  alex: {org: NORTHWIND, email: 'alex.morgan@example.com'},
  owner: {org: CONTOSO, email: 'owner@contoso-starter.test'}, // administrator
  sam: {org: CONTOSO, email: 'dev@contoso-starter.test'},
  // Somebody new, for the time of the run: recovery codes are offered once to each account.
  june: {org: CONTOSO, email: 'june.park@contoso-starter.test', make: () => newPerson(CONTOSO, 'June', 'Park', 'june.park@contoso-starter.test')},
};
const ADMIN = {[NORTHWIND]: 'maya', [CONTOSO]: 'owner'};
// People who are not in the dataset yet: they are invited, or sign up.
const NEWCOMER = 'nora.quinn@example.com';

const DEVICES = {
  desktop: {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2},
  phone: {viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true},
};
// A new device in the account pages is named after the browser.
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const PATIENCE = 60_000; // a development server can be slow

// ---------------------------------------------------------------- helpers
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lookOrg = (look) => (look === 'brand' ? NORTHWIND : CONTOSO);

async function typeEmail(page, org, email) {
  await page.goto(`${BASE}/orgs/${org}/login`);
  await dismissBanner(page);
  await page.locator('#lf-email-input').fill(email);
  await page.locator('#lf-email-form button[type="submit"]').click();
}

async function dismissBanner(page) {
  await page.evaluate(() => document.querySelector('#cookie-consent-banner')?.remove());
}

async function toPassword(page) {
  const pw = page.locator('#lf-password-input');
  const usePw = page.getByRole('button', {name: 'Use password'});
  await usePw.or(pw).first().waitFor({state: 'visible'});
  if (await usePw.isVisible().catch(() => false)) await usePw.click();
  await pw.waitFor({state: 'visible'});
  return pw;
}

async function typePassword(page, person) {
  await typeEmail(page, person.org, person.email);
  const pw = await toPassword(page);
  await pw.fill(person.password ?? PASSWORD);
  await page.locator('#lf-password-form button[type="submit"]').first().click();
  // Refused sign-ins count for the account and for the network address, so a
  // refusal ends the attempts for this person.
  const refused = page.getByText(/Invalid credentials|Too many attempts|Account temporarily locked/).first();
  await Promise.race([
    page.waitForURL((u) => !/\/login$/.test(u.pathname)),
    refused.waitFor({state: 'visible'}).then(async () => {
      throw new Refused(`${person.email} cannot sign in: ${(await refused.textContent()).trim()}`);
    }),
  ]);
}
class Refused extends Error {}

const usedCodes = new Set();
/** The code of an authenticator app (RFC 6238). Each code works once. */
async function totp(secret) {
  const bits = [...secret.replace(/[\s=]/g, '').toUpperCase()]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  for (;;) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const mac = crypto.createHmac('sha1', key).update(counter).digest();
    const code = String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
    if (!usedCodes.has(secret + code) && Date.now() % 30_000 < 26_000) {
      usedCodes.add(secret + code);
      return code;
    }
    await sleep(1500);
  }
}

async function typeCode(page, secret) {
  const field = page.locator('input[name="code"]').first();
  await field.fill(await totp(secret));
  // The page can submit by itself after the sixth digit.
  await page.waitForTimeout(500);
  const button = page.getByRole('button', {name: /^Verify/}).first();
  if (await button.isVisible().catch(() => false)) await button.click({timeout: 5000}).catch(() => {});
}

async function signIn(page, person) {
  await person.make?.();
  await typePassword(page, person);
  if (person.totp) {
    await page.locator('input[name="code"]').first().waitFor({state: 'visible'});
    await typeCode(page, person.totp);
    await page.waitForURL((u) => !u.pathname.includes('mfa-challenge'));
  }
}

/** Signs in with the password and stops at the second step of that person. */
async function openSecondStep(page, email, heading) {
  await typePassword(page, {org: NORTHWIND, email});
  await page.getByText(heading).first().waitFor({state: 'visible'});
}

const openChallenge = (page) => openSecondStep(page, 'kenji.watanabe@northwind-labs.test', 'Two-step verification');
// These two demo accounts have a second factor for display only: the sign-in
// stops at this step, which is the step that the shot needs.
const openPush = (page) => openSecondStep(page, 'grace.kim@northwind-labs.test', 'Check your phone');
const openPasskey = (page) => openSecondStep(page, 'elena.petrova@northwind-labs.test', 'Use your passkey');

/**
 * The account pages and the portal scroll inside a container, so a "full
 * page" screenshot stops at the window. This makes the window as tall as
 * the content of that container.
 */
async function fitViewport(page, device) {
  const extra = await page.evaluate(() => {
    let most = document.documentElement.scrollHeight - window.innerHeight;
    for (const el of document.querySelectorAll('*')) {
      const overflow = getComputedStyle(el).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') most = Math.max(most, el.scrollHeight - el.clientHeight);
    }
    return Math.max(0, most);
  });
  if (extra > 0) {
    // The tabs at the top of a long page follow the scroll position. Keep the
    // state that a person sees at the top.
    const tabs = page.locator('main li:has(> a[href^="#"]), main a[href^="#"]');
    const before = await tabs.evaluateAll((all) => all.map((el) => [el.className, el.getAttribute('aria-current')]));
    const {width, height} = page.viewportSize() ?? DEVICES[device].viewport;
    await page.setViewportSize({width, height: Math.min(height + extra + 8, 5000)});
    await page.waitForTimeout(400);
    await tabs.evaluateAll((all, states) => all.forEach((el, i) => {
      el.className = states[i][0];
      if (states[i][1] === null) el.removeAttribute('aria-current');
      else el.setAttribute('aria-current', states[i][1]);
    }), before);
    await page.waitForTimeout(400);
  }
}

/** Makes the page ready for a picture. */
async function tidy(page) {
  await page.mouse.move(0, 0); // no button in its hover state
  await page.waitForLoadState('networkidle', {timeout: 15_000}).catch(() => {});
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
  await page.waitForTimeout(700);
  const styled = await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"][href*="/assets/"]')].every((link) => link.sheet));
  if (!styled) throw new Error('the page came without its style sheet');
  await page.evaluate((shownAs) => {
    // The developer toolbar is not part of the product. The cookie banner is
    // shown once to each visitor, and would cover part of every shot. They are
    // removed from the page (the content security policy of the hosted pages
    // refuses an injected style sheet).
    document
      .querySelectorAll('.sf-toolbar, .sf-minitoolbar, [id^="sfwdt"], #toast-container, #cookie-consent-banner')
      .forEach((el) => el.remove());
    // Room for a scroll bar that a screenshot does not have.
    for (const el of document.querySelectorAll('html, body, body *')) {
      if (getComputedStyle(el).scrollbarGutter.includes('stable')) el.style.scrollbarGutter = 'auto';
    }
    // The address of the development server, and the address of the machine
    // that takes the pictures (the demo data uses documentation addresses).
    const isExample = (ip) => /^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(ip);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (/^(SCRIPT|STYLE)$/.test(node.parentElement?.tagName ?? '')) continue;
      const text = shownAs
        .reduce((all, [host, shown]) => all.replaceAll(host, shown), node.data)
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (isExample(ip) || ip === '127.0.0.1' ? ip : '203.0.113.24'));
      if (text !== node.data) node.data = text;
    }
  }, SHOWN_AS);
  await page.waitForTimeout(150);
}

function pkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

function authorizeUrl(org, params) {
  const query = new URLSearchParams({
    response_type: 'code',
    code_challenge: pkce(),
    code_challenge_method: 'S256',
    state: 'catalog',
    ...params,
  });
  return `${BASE}/orgs/${org}/api/v1/oauth/authorize?${query}`;
}

/** The newest message to an address with that subject, sent after a moment. */
async function mailTo(address, subject, after) {
  for (const end = Date.now() + 90_000; Date.now() < end; await sleep(1500)) {
    const found = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`)).json();
    const hit = (found.messages ?? []).find((m) => Date.parse(m.Created) >= after - 2000 && subject.test(m.Subject));
    if (hit) {
      const message = await (await fetch(`${MAIL}/api/v1/message/${hit.ID}`)).json();
      return {subject: message.Subject, html: message.HTML, text: message.Text};
    }
  }
  throw new Error(`no mail to ${address} with the subject ${subject}`);
}

/** The first link of a message that matches, on the development server. */
function linkIn(message, pattern) {
  const links = [...message.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
  const link = links.find((l) => pattern.test(l));
  if (!link) throw new Error(`no link ${pattern} in "${message.subject}"`);
  return link;
}

// ---------------------------------------------------------------- fixtures
// What the flows need and the dataset does not have. Each is made once, when
// the first shot asks for it, and `cleanUp` removes it at the end.
const made = new Map();
// In this order: what the key removes, what a page removes, the key, the sessions.
const cleanUp = {api: [], pages: [], keys: [], sessions: []};
function once(key, make) {
  if (!made.has(key)) {
    const value = make();
    made.set(key, value);
    value.catch((error) => error instanceof Refused || made.delete(key)); // the next attempt starts again
  }
  return made.get(key);
}

/** Calls the Admin API with a key that an administrator creates in the portal. */
async function admin(org, method, resource, body) {
  const key = await once(`key ${org}`, async () => {
    const context = await newContext('light', 'desktop', await sessionOf(ADMIN[org]));
    const page = await context.newPage();
    const name = `Catalog pictures ${Date.now()}`;
    await page.goto(`${BASE}/orgs/${org}/portal/settings/api-keys/create`);
    await dismissBanner(page);
    await page.fill('input[name=name]', name);
    await page.getByRole('button', {name: 'Select all'}).click();
    await page.getByRole('button', {name: 'Create API key'}).click();
    await page.waitForURL(/\/created/);
    const value = (await page.content()).match(/lmk_[A-Za-z0-9_-]{16,}/)?.[0];
    if (!value) throw new Error(`no API key for ${org}`);
    const keyPage = page.url().replace(/\/created.*$/, '');
    cleanUp.keys.push(async () => {
      // The page of the key revokes it. The list deletes a revoked key.
      for (const [address, action] of [[keyPage, 'revoke'], [path.dirname(keyPage), 'delete']]) {
        await page.goto(address);
        const form = page.locator(`form[action$="/${path.basename(keyPage)}/${action}"]`).first();
        if (await form.count()) await Promise.all([page.waitForNavigation(), form.evaluate((f) => HTMLFormElement.prototype.submit.call(f))]);
      }
      await context.close();
    });
    return value;
  });
  const response = await nodeFetch(`/orgs/${org}/api/v1/admin/${resource}`, {
    method,
    headers: {'X-API-Key': key, 'Content-Type': 'application/json', Accept: 'application/json'},
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${resource}: HTTP ${response.status} ${JSON.stringify(response.json).slice(0, 300)}`);
  return response.json.data ?? response.json;
}

/** A request without a browser page. Accepts the certificate of the development server. */
let http;
async function nodeFetch(pathname, {method = 'GET', headers, body} = {}) {
  http ??= await browser.newContext({ignoreHTTPSErrors: true});
  const response = await http.request.fetch(BASE + pathname, {method, headers, data: body, timeout: PATIENCE});
  return {ok: response.ok(), status: response.status(), json: await response.json().catch(() => ({}))};
}

const form = (values) => new URLSearchParams(values).toString();
const FORM = {'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json'};
const BRANDS = {
  [NORTHWIND]: {short: 'Northwind', site: 'northwind-labs.test', invoice: 'NW-INV-20418'},
  [CONTOSO]: {short: 'Contoso', site: 'contoso-starter.test', invoice: 'CS-INV-00371'},
};

/** Removes what an interrupted run left. */
async function removeOld(org, resource, isOld, idOf) {
  for (const item of await admin(org, 'GET', `${resource}?limit=100`)) {
    if (isOld(item)) await admin(org, 'DELETE', `${resource}/${encodeURIComponent(idOf(item))}`);
  }
}

/** A person of the organization, for the time of the run. */
const newPerson = (org, givenName, familyName, email) => once(`person ${email}`, async () => {
  await removeOld(org, 'users', (u) => u.email === email, (u) => u.id);
  const created = await admin(org, 'POST', 'users', {email, password: PASSWORD, givenName, familyName, emailVerified: true});
  cleanUp.api.unshift(() => admin(org, 'DELETE', `users/${created.id}`));
  return created;
});

/** An application of the organization, for the time of the run. */
const application = (org, name, values) => once(`app ${org} ${name}`, async () => {
  await removeOld(org, 'clients', (c) => c.name === name, (c) => c.clientId ?? c.client_id);
  const created = await admin(org, 'POST', 'clients', {name, ...values});
  const id = created.clientId ?? created.client_id;
  cleanUp.api.unshift(() => admin(org, 'DELETE', `clients/${encodeURIComponent(id)}`));
  return {id, secret: created.secret ?? created.clientSecret};
});

/** An application that may ask for one payment (authorization_details). */
const paymentApp = (org) => once(`payments ${org}`, async () => {
  await removeOld(org, 'clients', (c) => c.name === `${BRANDS[org].short} Pay`, (c) => c.clientId ?? c.client_id);
  await removeOld(org, 'authorization-details-types', (t) => t.type === 'payment_initiation', (t) => t.id);
  const type = await admin(org, 'POST', 'authorization-details-types', {
    type: 'payment_initiation',
    name: 'Payment',
    description: 'Pay one invoice from your account.',
    allowedFields: ['actions', 'locations', 'identifier'],
    allowedActions: ['initiate', 'status', 'cancel'],
  });
  cleanUp.api.unshift(() => admin(org, 'DELETE', `authorization-details-types/${type.id}`));
  return application(org, `${BRANDS[org].short} Pay`, {
    grantTypes: ['authorization_code'],
    redirectUris: [`https://pay.${BRANDS[org].site}/callback`],
    scopes: ['openid', 'profile', 'email'],
    isConfidential: false,
    authorizationDetailsTypes: ['payment_initiation'],
  });
});

/** The client ID of the application "Starter App", which each organization has from its first day. */
const starterApp = (org) => once(`starter ${org}`, async () => {
  const clients = await admin(org, 'GET', 'clients?limit=100');
  const starter = clients.find((c) => c.name === 'Starter App');
  return starter.clientId ?? starter.client_id;
});

async function consentUrl(org) {
  return authorizeUrl(org, org === NORTHWIND
    ? {
        client_id: 'client_e72ba2bd8ba98db4b95d2c36954c9f05', // Northwind Mobile App
        redirect_uri: 'https://app.northwind-labs.test/ios/callback',
        scope: 'openid profile email offline_access tickets:read invoices:read',
        prompt: 'consent',
      }
    : {
        client_id: await starterApp(org),
        redirect_uri: 'http://localhost:3000/auth/callback',
        scope: 'openid profile email offline_access',
        prompt: 'consent',
      });
}

/** Starts a device flow and returns the code that the device would show. */
async function deviceCode(org) {
  const app = org === NORTHWIND
    ? {id: 'client_0ca38bf1f8baa6785bbff5f45f730cac'} // Northwind CLI & Lobby TV
    : await application(org, 'Contoso CLI', {grantTypes: ['urn:ietf:params:oauth:grant-type:device_code'], redirectUris: [], scopes: ['openid', 'profile', 'email'], isConfidential: false});
  const answer = await nodeFetch(`/orgs/${org}/api/v1/oauth/device_authorization`, {
    method: 'POST', headers: FORM, body: form({client_id: app.id, scope: org === NORTHWIND ? 'openid profile deployments:read' : 'openid profile email'}),
  });
  if (!answer.ok) throw new Error(`device flow: ${JSON.stringify(answer.json)}`);
  return answer.json.user_code;
}

/** An application asks a person to sign in from another device (CIBA). */
async function askToSignIn(org, email, message) {
  const app = await application(org, `${BRANDS[org].short} Help Desk`, {
    grantTypes: ['urn:openid:params:grant-type:ciba'], redirectUris: [], scopes: ['openid', 'profile', 'email'], cibaEnabled: true,
  });
  const answer = await nodeFetch(`/orgs/${org}/api/v1/oauth/bc-authorize`, {
    method: 'POST',
    headers: {...FORM, Authorization: `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString('base64')}`},
    body: form({scope: 'openid profile email', login_hint: email, binding_message: message}),
  });
  if (!answer.ok) throw new Error(`bc-authorize: ${JSON.stringify(answer.json)}`);
}

/** The link in an invitation to Contoso Starter. */
const contosoInvitation = () => once('invitation', async () => {
  const context = await newContext('light', 'desktop', await sessionOf('owner'));
  const page = await context.newPage();
  const start = Date.now();
  await page.goto(`${BASE}/orgs/${CONTOSO}/portal/users/invite`);
  await dismissBanner(page);
  await page.locator('textarea[name="emails"], input[name="emails"], [name="emails"]').first().fill(NEWCOMER);
  await page.getByRole('button', {name: /Send invitations/}).click();
  const message = await mailTo(NEWCOMER, /invit/i, start);
  cleanUp.pages.push(async () => {
    await page.goto(`${BASE}/orgs/${CONTOSO}/portal/users/invitations`);
    const revoke = page.locator('form[action$="/revoke"]').first();
    if (await revoke.count()) await Promise.all([page.waitForNavigation(), revoke.evaluate((f) => HTMLFormElement.prototype.submit.call(f))]);
    await context.close();
  });
  return {message, link: linkIn(message, /\/invite\//)};
});

/** Asks for a sign-up link and returns the message. No account is created. */
const signUpMail = (org) => once(`sign-up ${org}`, async () => {
  const context = await newContext('light', 'desktop');
  const page = await context.newPage();
  const start = Date.now();
  await page.goto(`${BASE}/orgs/${org}/register`);
  await dismissBanner(page);
  await page.locator('input[name="email"]').first().fill(NEWCOMER);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  const message = await mailTo(NEWCOMER, /sign-up|sign up/i, start);
  await context.close();
  return {message, link: linkIn(message, /\/register\/continue\//)};
});

const resetMail = (org) => once(`reset ${org}`, async () => {
  const email = (org === NORTHWIND ? PEOPLE.olivia : PEOPLE.sam).email;
  const context = await newContext('light', 'desktop');
  const page = await context.newPage();
  const start = Date.now();
  await askForReset(page, org, email);
  const message = await mailTo(email, /password/i, start);
  await context.close();
  return {message, link: linkIn(message, /\/reset-password\//)};
});

async function askForReset(page, org, email) {
  await page.goto(`${BASE}/account/forgot-password?orgId=${org}`);
  await dismissBanner(page);
  await page.locator('#forgot-password-email').fill(email);
  await page.locator('form:has(#forgot-password-email) button[type="submit"]').click();
  await page.getByText('If an account exists with this email').waitFor({state: 'visible'});
}

/** What the LumoAuth app does on a phone, over HTTP, so that an agent can ask its owner. */
const P256_ORDER = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const aishasPhone = () => once('phone', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'});
  const sign = (text) => {
    const raw = crypto.sign('sha256', Buffer.from(text), {key: privateKey, dsaEncoding: 'ieee-p1363'});
    const s = BigInt(`0x${raw.subarray(32).toString('hex')}`);
    if (s > P256_ORDER / 2n) Buffer.from((P256_ORDER - s).toString(16).padStart(64, '0'), 'hex').copy(raw, 32);
    return raw.toString('base64url');
  };
  const post = async (call, body) => {
    const answer = await nodeFetch(`/orgs/${NORTHWIND}/push-auth/${call}`, {method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json'}, body: JSON.stringify(body)});
    if (!answer.ok) throw new Error(`${call}: ${JSON.stringify(answer.json)}`);
    return answer.json;
  };
  const now = () => Math.floor(Date.now() / 1000);
  const context = await newContext('light', 'desktop', await sessionOf('aisha'));
  const page = await context.newPage();
  await page.goto(`${BASE}/auth/secure-account/push`);
  await dismissBanner(page);
  const started = page.waitForResponse((r) => r.url().includes('/start-enrollment'));
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  const {enrollment_token: token} = await (await started).json();
  const iat = now();
  const {kty, crv, x, y} = publicKey.export({format: 'jwk'});
  const {account_id: account} = await post('complete-enrollment', {
    enrollment_token: token, public_key: JSON.stringify({kty, crv, x, y}), fcm_token: `stand-in-${crypto.randomUUID()}`,
    device_name: "Aisha's Pixel 9", platform: 'android', iat, enrollment_signature: sign(`enroll:${token}:${iat}`),
  });
  const shown = await page.waitForResponse(async (r) => r.url().includes('/enrollment-status/') && (await r.json().catch(() => ({}))).number_match !== undefined);
  const number = Number((await shown.json()).number_match);
  const at = now();
  const {requests} = await post('pending', {account_id: account, iat: at, signature: sign(`pending-requests:${account}:${at}`)});
  const test = requests.find((r) => r.purpose === 'enroll_test').request_id;
  const then = now();
  const {challenge_nonce: nonce} = await post('request-details', {request_id: test, account_id: account, iat: then, signature: sign(`request-details:${test}:${account}:${then}`)});
  await post('respond', {request_id: test, account_id: account, action: 'approve', number, signature: sign(`auth-request:${test}:${nonce}:${number}`)});
  await page.waitForURL((u) => !u.pathname.endsWith('/secure-account/push'));
  cleanUp.pages.push(async () => {
    const last = now();
    await post('unenroll', {account_id: account, iat: last, signature: sign(`unenroll:${account}:${last}`)});
    await context.close();
  });
});

async function agentAsks(reason, meta) {
  await aishasPhone();
  const answer = await nodeFetch(`/orgs/${NORTHWIND}/api/v1/agents/me/approvals`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${SUPPORT_AGENT_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json'},
    body: JSON.stringify({task_id: `catalog-${Date.now()}`, reason, impact: 'high', expires_in: 600, on_behalf_of: PEOPLE.aisha.email, meta}),
  });
  if (!answer.ok || !answer.json.approval_token) throw new Error(`approvals: ${JSON.stringify(answer.json)}`);
}

// ---------------------------------------------------------------- shot list
/**
 * The views of each entry in the order of the page, with the label of the tab.
 * A `note` stands under the picture in place of the sentence about the look.
 */
const MEMBER = 'Signed in as a member of Northwind Labs, a fictional organization that set a logo and a colour.';
const CUSTOMER = 'Signed in as an administrator of Acme Retail Group, a fictional customer of Northwind Labs.';
const ENTRIES = {
  'sign-in': {email: 'Email step', methods: 'Method choice', password: 'Password step', sent: 'Link sent'},
  'sign-up': {register: 'Sign-up', sent: 'Link sent', finish: 'Create the account'},
  invitation: {organization: 'Join your organization', customer: 'Join a customer organization', invalid: 'Link that no longer works'},
  'password-reset': {request: 'Ask for a link', sent: 'Link sent', password: 'New password', expired: 'Link that no longer works', change: 'Password change at sign-in'},
  mfa: {challenge: 'Code from an authenticator app', passkey: 'Passkey', push: 'Push with a number', 'other-ways': 'Another way', enroll: 'Add a second step', methods: 'Choose a method'},
  'second-step-setup': {choose: 'Choose a method', authenticator: 'Authenticator app', phone: 'LumoAuth app', backup: 'Backup method', codes: 'Recovery codes', done: 'Done'},
  'step-up': {password: 'Password again', code: 'Second step again'},
  consent: {application: 'An application asks', details: 'One exact payment', external: 'External client'},
  'device-activation': {code: 'Enter the code', approve: 'Approve the device', done: 'Connected'},
  'sign-in-requests': {request: 'A request waits', answered: 'Answered'},
  account: {
    overview: 'Overview', profile: 'Personal info', security: 'Sign-in and security', sessions: 'Devices', 'authorized-apps': 'Authorized apps',
    connections: 'Accounts agents can use', 'my-agents': 'AI agents acting for you', privacy: 'Privacy and data',
  },
  'agent-requests': {review: 'An action to approve', answered: 'Answered', waiting: 'Everything that waits', consent: 'Permission to act for you'},
  'connect-account': {link: 'Link an account', linked: 'Linked accounts'},
  'customer-portal': {overview: 'Dashboard', members: 'Members', invitations: 'Invitations', roles: 'Roles', access: 'Your access'},
  'push-approval': {waiting: 'The sign-in page waits', notification: 'Notification', 'sign-in-request': 'Sign-in request', 'agent-request': 'Agent approval request'},
  'sign-out': {confirm: 'Confirm', done: 'Signed out', expired: 'Old sign-out link'},
  'sign-in-problems': {redirect: 'Wrong return address', application: 'Unknown application', locked: 'Account locked', paused: 'Network paused'},
  email: {
    'magic-link': 'Sign-in link', verification: 'Sign-up link', 'password-reset': 'Password reset', invitation: 'Invitation', 'customer-invitation': 'Invitation to a customer organization', code: 'Sign-in code',
    approval: 'Approval request', 'sign-in-request': 'Sign-in from another device',
  },
};

/**
 * A view is one state of one page. `looks` says which looks to take, and
 * `devices` which sizes. `as` signs a person in first (once for each person,
 * the session is reused). `open(page, org)` brings the page to the state.
 * The whole page is taken: `fit` does that for a page that scrolls inside a
 * container, and `until` ends the picture below an element. `org` names the organization when the look does not decide it.
 */
const BOTH = ['desktop', 'phone'];
const defaultLooks = ['light', 'dark', 'brand'];
const VIEWS = [
  {entry: 'sign-in', view: 'email', devices: BOTH, open: (page, org) => page.goto(`${BASE}/orgs/${org}/login`)},
  // Contoso Starter offers a password only, so it has no method choice and no link.
  {entry: 'sign-in', view: 'methods', looks: ['brand'], devices: BOTH,
    open: async (page, org) => {
      await typeEmail(page, org, PEOPLE.olivia.email);
      await page.getByRole('button', {name: 'Use password'}).waitFor({state: 'visible'});
    }},
  {entry: 'sign-in', view: 'password', devices: BOTH,
    open: async (page, org) => {
      await typeEmail(page, org, org === NORTHWIND ? PEOPLE.olivia.email : PEOPLE.owner.email);
      await toPassword(page);
    }},

  {entry: 'sign-up', view: 'register', devices: BOTH, open: (page, org) => page.goto(`${BASE}/orgs/${org}/register`)},

  {entry: 'mfa', view: 'challenge', looks: ['light', 'dark'], org: NORTHWIND, devices: BOTH, open: openChallenge},
  {entry: 'mfa', view: 'passkey', looks: ['light', 'dark'], org: NORTHWIND, devices: BOTH, open: openPasskey},
  // A person may get 3 push requests in 5 minutes, so this view takes 3 shots.
  // Wait 5 minutes before you take it again.
  {entry: 'mfa', view: 'push', looks: ['light', 'dark'], org: NORTHWIND, devices: BOTH, skip: ['dark-phone'], open: openPush},
  {entry: 'mfa', view: 'other-ways', looks: ['light'], org: NORTHWIND, devices: ['desktop'],
    open: async (page) => {
      await openChallenge(page);
      await page.getByText('Try another way').first().click();
      await page.waitForTimeout(400);
    }},
  {entry: 'mfa', view: 'enroll', as: 'sofia', looks: ['light', 'dark'], org: NORTHWIND, note: MEMBER, devices: BOTH, fit: true,
    open: (page) => page.goto(`${BASE}/account/security`)},
  {entry: 'mfa', view: 'methods', as: 'sofia', looks: ['light'], org: NORTHWIND, note: MEMBER, devices: ['desktop'], fit: true,
    open: async (page) => {
      await page.goto(`${BASE}/account/security`);
      await page.getByRole('button', {name: /Add a sign-in method/}).first().click();
      await page.waitForTimeout(600);
    }},

  {entry: 'consent', view: 'application', as: {brand: 'zara', light: 'owner', dark: 'owner'}, devices: BOTH,
    open: async (page, org) => page.goto(await consentUrl(org))},

  // account
  ...Object.entries({
    overview: '/dashboard', profile: '/account/profile', security: '/account/security', sessions: '/account/sessions', 'authorized-apps': '/account/consents',
    connections: '/account/connections', 'my-agents': '/account/my-agents', privacy: '/account/privacy',
  }).map(([view, url]) => ({
    entry: 'account', view, as: 'alex', looks: ['light', 'dark'], org: NORTHWIND, note: MEMBER, devices: view === 'overview' ? BOTH : ['desktop'], fit: true,
    ...(view === 'connections' && {until: 'article >> nth=1', viewport: {desktop: {width: 1520, height: 900}}}),
    open: (page) => page.goto(BASE + url),
  })),

  // customer admin portal
  ...Object.entries({overview: '', members: '/members', invitations: '/invitations', roles: '/roles', access: '/access'}).map(([view, suffix]) => ({
    entry: 'customer-portal', view, as: 'alex', looks: ['light', 'dark'], org: NORTHWIND, note: CUSTOMER, devices: view === 'overview' ? BOTH : ['desktop'], fit: true,
    // The role menu of each member needs a wide window.
    viewport: view === 'members' ? {desktop: {width: 1600, height: 900}} : undefined,
    open: (page) => page.goto(`${BASE}/b2b/${NORTHWIND}/acme-retail${suffix}`),
  })),

  // approval in the LumoAuth app: the sign-in page that waits, and screens of
  // the phone app. The app screens are files (APP_SHOTS_DIR), not captures.
  {entry: 'push-approval', view: 'waiting', looks: ['light', 'dark'], devices: BOTH, copy: 'mfa/push'},
  {entry: 'push-approval', view: 'notification', looks: ['dark'], devices: ['phone'], file: 'lock-screen-sign-in-request.webp',
    note: 'The LumoAuth app on an iPhone: the notification on the lock screen.', plain: true},
  {entry: 'push-approval', view: 'sign-in-request', looks: ['dark'], devices: ['phone'], file: 'sign-in-number-match.webp',
    note: 'The LumoAuth app on an iPhone: a sign-in request with three numbers.', plain: true},
  {entry: 'push-approval', view: 'agent-request', looks: ['dark'], devices: ['phone'], file: 'agent-action-approval.webp',
    note: 'The LumoAuth app on an iPhone: an agent asks for approval.', plain: true},
];

/**
 * A story is a flow. `run(page, shoot, org)` walks through it and calls
 * `shoot(view)` at each state, which takes that state in the looks of the
 * story and in both sizes. `stories` makes two of each: Contoso Starter for
 * the light and the dark look, and Northwind Labs for the branded look.
 */
const STORIES = [];
function stories(entry, views, {as = {}, only, looks, aged, note, fit, until, viewport} = {}, run) {
  const list = {[CONTOSO]: ['light', 'dark'], [NORTHWIND]: ['brand']};
  for (const org of only ? [only] : [CONTOSO, NORTHWIND]) {
    STORIES.push({entry, views, org, looks: looks ?? list[org], as: as[org], aged, note, fit, until, viewport, run});
  }
}

stories('sign-in', ['sent'], {only: NORTHWIND}, async (page, shoot, org) => {
  await typeEmail(page, org, PEOPLE.olivia.email);
  await page.getByRole('button', {name: 'Email me a magic link'}).click();
  await page.getByText(/check your (email|inbox)/i).first().waitFor({state: 'visible'});
  await shoot('sent');
});

stories('sign-up', ['sent', 'finish'], {}, async (page, shoot, org) => {
  await page.goto(`${BASE}/orgs/${org}/register`);
  await dismissBanner(page);
  // The answer is the same for every address, so this one can be any address.
  await page.locator('input[name="email"]').first().fill('sam.okoye@example.com');
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByText(/Check your email/i).first().waitFor({state: 'visible'});
  await shoot('sent');
  await page.goto((await signUpMail(org)).link);
  await page.locator('input[name="password"]').waitFor({state: 'visible'});
  await shoot('finish');
});

stories('invitation', ['organization'], {}, async (page, shoot, org) => {
  await page.goto(org === NORTHWIND ? `${BASE}/orgs/${org}/invite/demo-invite-freya-lund-northwind-2026` : (await contosoInvitation()).link);
  await page.locator('input[name="password"]').waitFor({state: 'visible'});
  await shoot('organization');
});
// This page has the default look in every organization.
stories('invitation', ['invalid'], {only: CONTOSO}, async (page, shoot, org) => {
  await page.goto(`${BASE}/orgs/${org}/invite/${'0'.repeat(64)}`);
  await shoot('invalid');
});
stories('invitation', ['customer'], {only: NORTHWIND}, async (page, shoot, org) => {
  await page.goto(`${BASE}/orgs/${org}/org-invite/demo-org-invite-morgan-lee-acme-retail-2026`);
  await shoot('customer');
});

stories('password-reset', ['request', 'sent', 'password', 'expired'], {}, async (page, shoot, org) => {
  await page.goto(`${BASE}/account/forgot-password?orgId=${org}`);
  await page.locator('#forgot-password-email').waitFor({state: 'visible'});
  await shoot('request');
  await askForReset(page, org, 'sam.okoye@example.com');
  await shoot('sent');
  await page.goto((await resetMail(org)).link);
  await page.locator('#reset-password-new').waitFor({state: 'visible'});
  await shoot('password');
  await page.goto(`${BASE}/reset-password/${'0'.repeat(64)}?orgId=${org}`);
  await shoot('expired');
});
stories('password-reset', ['change'], {only: CONTOSO}, async (page, shoot, org) => {
  // An administrator gave this person a temporary password.
  const person = {org, email: `lena.fischer@${BRANDS[org].site}`, password: TEMPORARY_PASSWORD};
  const {id} = await newPerson(org, 'Lena', 'Fischer', person.email);
  await admin(org, 'PUT', `users/${id}/password`, {password: person.password, requireChange: true});
  await typePassword(page, person);
  await page.waitForURL(/force-password-change/);
  await shoot('change');
});

// The pages after sign-in that ask for a second step, or set one up, have the
// default look in every organization.
/** A QR code as the LumoAuth app reads it, for app.lumoauth.dev and with a token that never worked. */
function setupQr() {
  const rows = `
    5hzqmrn7nj 2typxfnuwx 41gh5w4199 414yai3qe5 41jfjss865 2tvym1p1dt 5iicojrr7j egfl7wu8 4kn5irbtrq 3tbgkieawb
    bhtq7vein 5b6cta6g2r 486fuz03sq t64nmga3r 5i49o98g0x 3xcnst517c 45l2p78o9h 12h4d10vip 8aqld8ywn 3oh3600ec4
    47aj6a36ao 5agdruhs1j 2reo23perf 2ys5e0cq35 kqywve6hd 2yhc2o68m3 3ggdb1bzlr 4dfmg9snvk 33y5j14ptz vytufq5g9
    1v3q2r4tzx 1qxl6hp4vh 5f3rylj7de 3hmkjbytev 4tx9u3eoz3 mclfigzfk 4zuz5s76hu 57m9orz78h 1jo7fqaxd9 2gjcab52v7
    4wilrf0xrz qrkqfvh1 5igjr62o9f 2tki6ddl3y 4126najrhv 41oy3rwlej 413pph2kqk 2tzyj4bb8g 5ihv4cdqmr
  `.trim().split(/\s+/);
  const size = rows.length;
  const bits = (row) => [...row].reduce((n, digit) => n * 36n + BigInt(parseInt(digit, 36)), 0n).toString(2).padStart(size, '0');
  const path = rows.map((row, y) => [...bits(row)].map((bit, x) => (bit === '1' ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join('');
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 4} ${size + 4}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size + 4}v${size + 4}H0z"/><path d="${path}"/></svg>`)}`;
}

stories('second-step-setup', ['choose', 'authenticator', 'phone', 'backup', 'codes', 'done'], {as: {[CONTOSO]: 'june'}, only: CONTOSO}, async (page, shoot) => {
  // A computer with a fingerprint reader: the page then recommends a passkey.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('WebAuthn.enable');
  await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true},
  });
  await page.goto(`${BASE}/auth/secure-account`);
  await dismissBanner(page);
  await page.getByText('Other ways').first().click();
  await shoot('choose');
  await page.goto(`${BASE}/auth/secure-account/push`);
  await dismissBanner(page);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.locator('[data-push-enroll-target="code"]').filter({hasText: /\w{4}/}).waitFor({state: 'visible'});
  // The QR code holds the address of the server: show one with the public address.
  await page.locator('[data-push-enroll-target="qr"]').evaluate((img, src) => { img.src = src; }, setupQr());
  await shoot('phone');
  await page.goto(`${BASE}/auth/secure-account/totp`);
  await dismissBanner(page);
  const secret = (await page.locator('code[translate="no"]').first().textContent()).trim();
  await shoot('authenticator');
  await typeCode(page, secret);
  await page.waitForURL((u) => !u.pathname.endsWith('/totp'));
  await dismissBanner(page);
  await shoot('backup');
  await page.getByRole('button', {name: 'Skip for now'}).click();
  await page.waitForURL(/recovery-codes/);
  await page.getByRole('button', {name: 'Continue'}).click();
  await page.locator('input[name="saved"]').waitFor({state: 'visible'});
  await shoot('codes');
  await page.locator('input[name="saved"]').check({force: true});
  await page.getByRole('button', {name: 'Continue'}).click();
  await page.waitForURL(/secure-account\/done/);
  await shoot('done');
});

// The page asks for the password only when the sign-in is older than 10 minutes.
stories('step-up', ['password'], {as: {[CONTOSO]: 'owner'}, only: CONTOSO, aged: 11 * 60_000}, async (page, shoot) => {
  await page.goto(`${BASE}/auth/reauth?target=/account/security`);
  await page.locator('#reauth-password').waitFor({state: 'visible'});
  await shoot('password');
});
stories('step-up', ['code'], {as: {[NORTHWIND]: 'kenji'}, only: NORTHWIND, looks: ['light', 'dark']}, async (page, shoot) => {
  await page.goto(`${BASE}/auth/step-up?target=/account/security&action=${encodeURIComponent('Change password')}`);
  await page.locator('input[name="code"]').first().waitFor({state: 'visible'});
  await shoot('code');
});

stories('consent', ['details'], {as: {[CONTOSO]: 'owner', [NORTHWIND]: 'zara'}}, async (page, shoot, org) => {
  const {id} = await paymentApp(org);
  const {site, invoice} = BRANDS[org];
  await page.goto(authorizeUrl(org, {
    client_id: id, redirect_uri: `https://pay.${site}/callback`, scope: 'openid profile', prompt: 'consent',
    authorization_details: JSON.stringify([{type: 'payment_initiation', actions: ['initiate'], identifier: invoice, locations: [`https://api.${site}/payments`]}]),
  }));
  await page.getByText('It asks for this specific access').waitFor({state: 'visible'});
  await shoot('details');
});
if (CLIENT_URL) {
  stories('consent', ['external'], {as: {[NORTHWIND]: 'zara'}, only: NORTHWIND}, async (page, shoot, org) => {
    const redirectUri = 'http://localhost:33418/callback';
    const document = {
      client_id: `${CLIENT_URL}/oauth/${Date.now()}/client-metadata.json`, client_name: 'Desk Assistant', application_type: 'native',
      redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'openid profile email mcp:tools:search_tickets',
    };
    const server = httpServer.createServer((request, response) => {
      response.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(document));
    });
    await new Promise((resolve) => server.listen(3400, resolve));
    try {
      await page.goto(authorizeUrl(org, {client_id: document.client_id, redirect_uri: redirectUri, scope: 'openid profile email mcp:tools:search_tickets', resource: 'https://mcp.northwind-labs.test/support', prompt: 'consent'}));
      await page.getByRole('button', {name: 'Authorize'}).waitFor({state: 'visible'});
      await shoot('external');
    } finally {
      server.close();
    }
  });
}

stories('device-activation', ['code', 'approve', 'done'], {as: {[CONTOSO]: 'owner', [NORTHWIND]: 'zara'}}, async (page, shoot, org) => {
  await page.goto(`${BASE}/orgs/${org}/api/v1/oauth/device`);
  await shoot('code');
  await page.locator('input[name="user_code"]').first().fill(await deviceCode(org));
  await page.getByRole('button', {name: 'Continue'}).click();
  await page.getByText('Authorize Device').first().waitFor({state: 'visible'});
  await shoot('approve');
  await page.getByRole('button', {name: 'Authorize'}).click();
  await page.waitForLoadState('load');
  await page.getByRole('button', {name: 'Authorize'}).waitFor({state: 'detached'});
  await shoot('done');
});

stories('sign-in-requests', ['request', 'answered'], {as: {[CONTOSO]: 'owner', [NORTHWIND]: 'zara'}}, async (page, shoot, org) => {
  await page.goto(`${BASE}/orgs/${org}/sign-in-requests`);
  await askToSignIn(org, PEOPLE[org === NORTHWIND ? 'zara' : 'owner'].email, 'Call reference 4821');
  await page.reload();
  await shoot('request');
  await page.getByRole('button', {name: 'Approve'}).first().click();
  await page.getByText('Call reference 4821').waitFor({state: 'detached'});
  await shoot('answered');
});

stories('agent-requests', ['review', 'answered', 'waiting'], {as: {[NORTHWIND]: 'aisha'}, only: NORTHWIND, looks: ['light', 'dark'], note: MEMBER, fit: true}, async (page, shoot) => {
  await agentAsks('Send a refund of $249.00 to Jordan Patel for order NW-10442', {action: 'refund', amount: 249, order: 'NW-10442'});
  await page.goto(`${BASE}/account/my-agents`);
  const review = page.getByRole('link', {name: /Review request/}).first();
  await review.waitFor({state: 'visible'});
  await shoot('waiting');
  await Promise.all([page.waitForURL(/agent-approvals/), review.click()]);
  await page.getByRole('button', {name: 'Approve'}).waitFor({state: 'visible'});
  await shoot('review');
  await page.getByRole('button', {name: 'Approve'}).click();
  await page.getByText('You approved this request').waitFor({state: 'visible'});
  await shoot('answered');
});
stories('agent-requests', ['consent'], {as: {[NORTHWIND]: 'alex'}, only: NORTHWIND, looks: ['light', 'dark'], note: MEMBER, fit: true}, async (page, shoot) => {
  await page.goto(`${BASE}/account/my-agents`);
  await page.getByRole('button', {name: 'Allow'}).first().waitFor({state: 'visible'});
  await shoot('consent');
});

// The names of the agents need this width. In a wider window the page has three columns.
const CONNECTIONS = {fit: true, until: 'article >> nth=1', viewport: {desktop: {width: 1520, height: 900}}};
stories('connect-account', ['link'], {as: {[NORTHWIND]: 'alex'}, only: NORTHWIND, looks: ['light', 'dark'], note: MEMBER, ...CONNECTIONS}, async (page, shoot) => {
  await page.goto(`${BASE}/account/connections`);
  await page.locator('input[name="agent_ids[]"]').first().check({force: true});
  await shoot('link');
});
stories('connect-account', ['linked'], {as: {[NORTHWIND]: 'maya'}, only: NORTHWIND, looks: ['light', 'dark'], note: MEMBER, ...CONNECTIONS}, async (page, shoot) => {
  await page.goto(`${BASE}/account/connections`);
  await shoot('linked');
});

stories('sign-out', ['confirm', 'expired', 'done'], {as: {[CONTOSO]: 'sam', [NORTHWIND]: 'olivia'}}, async (page, shoot, org) => {
  await page.goto(`${BASE}/orgs/${org}/api/v1/oauth/logout`);
  await page.getByRole('button', {name: 'Sign out'}).waitFor({state: 'visible'});
  await shoot('confirm');
  await page.goto(`${BASE}/logout?_csrf_token=from-an-old-page`);
  await page.getByRole('button', {name: 'Sign out'}).waitFor({state: 'visible'});
  await shoot('expired');
  await page.context().clearCookies(); // the session of the other shots stays
  await page.goto(`${BASE}/orgs/${org}/api/v1/oauth/logout`);
  await page.getByText('You have been logged out').waitFor({state: 'visible'});
  await shoot('done');
});

// These two have the default look in every organization.
stories('sign-in-problems', ['redirect', 'application'], {only: CONTOSO}, async (page, shoot, org) => {
  await page.goto(authorizeUrl(org, {client_id: await starterApp(org), redirect_uri: `https://staging.${BRANDS[org].site}/auth/callback`, scope: 'openid'}));
  await shoot('redirect');
  await page.goto(authorizeUrl(org, {client_id: 'old-intranet', redirect_uri: `https://intranet.${BRANDS[org].site}/callback`, scope: 'openid'}));
  await shoot('application');
});
// Last. Five wrong passwords lock an address, and ten from one machine pause
// its sign-ins: the two organizations together. After these views the server
// refuses new sign-ins from this machine for half an hour.
async function wrongPassword(page, org, name) {
  await typeEmail(page, org, `${name}@${BRANDS[org].site}`);
  const pw = await toPassword(page);
  await pw.fill('not-the-password');
  await Promise.all([page.waitForLoadState('load'), page.locator('#lf-password-form button[type="submit"]').first().click()]);
  await page.waitForTimeout(1500);
}
// 5 wrong passwords lock an address, and the sixth attempt shows the page. A
// development server can allow more (RATE_LIMIT_LOGIN_ATTEMPTS): it has no such
// page then, because 10 failures pause the network first.
stories('sign-in-problems', ['locked'], {}, async (page, shoot, org) => {
  const locked = page.getByText('Account temporarily locked').first();
  for (let attempt = 0; attempt < 6 && !(await locked.count()); attempt += 1) await wrongPassword(page, org, 'robin.hale');
  if (!(await locked.count())) throw new Refused('this server does not lock an address after 5 wrong passwords');
  await shoot('locked');
});
stories('sign-in-problems', ['paused'], {}, async (page, shoot, org) => {
  await wrongPassword(page, org, 'jo.marsh');
  await page.getByText('Sign-in from your network is paused').waitFor({state: 'visible', timeout: 10_000});
  await shoot('paused');
});

/**
 * The email entry: real messages of the two demo organizations, read from the
 * mail catcher. Each function makes the server send the message and returns it.
 * The demo dataset replaces three templates of Northwind Labs with its own.
 * Those views show Contoso Starter only, because the entry is about the
 * messages that LumoAuth ships.
 */
// The preview fills the template with sample values and leaves out the head of
// the message. Put in the people of the demo dataset, and the page settings that
// every sent message has.
const SAMPLES = [
  [/Alice Example/g, 'Sam Rivera'],
  [/Bob Admin/g, 'Alex Morgan'],
  [/Acme Corp/g, 'Acme Retail Group'],
  [/https:\/\/example\.com\/magic-link\/verify[^"<\s]*/g, `https://${PUBLIC_HOST}/orgs/${CONTOSO}/magic-link/verify/5d41402abc4b2a76b9719d911017c592`],
  [/https:\/\/example\.com\/org-invite[^"<\s]*/g, `https://${PUBLIC_HOST}/orgs/${NORTHWIND}/org-invite/7d793037a0760186574b0282f2f435e7`],
  [/April 15, 2026/g, new Date(Date.now() + 7 * 86_400_000).toLocaleDateString('en-US', {dateStyle: 'long', timeZone: 'UTC'})],
];
const preview = (org, type) => async () => {
  const {subject, html} = await admin(org, 'POST', `email-templates/${type}/preview`, {});
  const filled = SAMPLES.reduce((text, [sample, value]) => text.replace(sample, value), html);
  return {subject, html: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body { margin: 0; background: #fafafa }</style>${filled}`};
};
const EMAILS = {
  // Contoso Starter does not offer this method: the preview of the template.
  'magic-link': {light: preview(CONTOSO, 'magic_link')},
  verification: {light: async () => (await signUpMail(CONTOSO)).message, brand: async () => (await signUpMail(NORTHWIND)).message},
  'password-reset': {light: async () => (await resetMail(CONTOSO)).message},
  invitation: {light: async () => (await contosoInvitation()).message},
  'customer-invitation': {brand: preview(NORTHWIND, 'org_invitation')},
  code: {brand: async () => {
    const start = Date.now();
    await inNewPage(async (page) => {
      await page.goto(`${BASE}/auth/secure-account/email`);
      await dismissBanner(page);
      const send = page.getByRole('button', {name: /send/i}).first();
      if (await send.count()) await send.click();
      await page.waitForLoadState('load');
    }, 'olivia');
    return mailTo(PEOPLE.olivia.email, /code/i, start);
  }},
  // The notices, which are no templates, have the default look in every organization.
  approval: {light: async () => {
    const start = Date.now();
    const headers = {Authorization: `Bearer ${SUPPORT_AGENT_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json'};
    const task = await nodeFetch(`/orgs/${NORTHWIND}/api/v1/jit/task`, {method: 'POST', headers, body: JSON.stringify({name: 'Ticket NW-10442', type: 'support'})});
    const asked = await nodeFetch(`/orgs/${NORTHWIND}/api/v1/jit/request`, {method: 'POST', headers, body: JSON.stringify({
      task_id: task.json.task_id,
      authorization_details: {type: 'order', actions: ['refund'], identifier: 'NW-10442'},
      justification: 'Jordan Patel received a damaged lamp and asks for a refund of $249.00.',
      requested_ttl: 300,
    })});
    if (!asked.ok) throw new Error(`jit/request: ${JSON.stringify(asked.json)}`);
    return mailTo(PEOPLE.maya.email, /Approval needed/, start);
  }},
  'sign-in-request': {light: async () => {
    const start = Date.now();
    await askToSignIn(CONTOSO, PEOPLE.owner.email, 'Call reference 4821');
    return mailTo(PEOPLE.owner.email, /sign-in/i, start);
  }},
};

// ---------------------------------------------------------------- run
const args = process.argv.slice(2);
if (args.includes('--list')) {
  const rows = [
    ...VIEWS.map((v) => [v.entry, v.view, v.looks ?? defaultLooks, v.devices]),
    ...STORIES.flatMap((s) => s.views.map((view) => [s.entry, view, s.looks, BOTH])),
    ...Object.entries(EMAILS).map(([view, by]) => ['email', view, Object.keys(by), BOTH]),
  ];
  const names = Object.keys(ENTRIES);
  rows.sort((a, b) => names.indexOf(a[0]) - names.indexOf(b[0]));
  for (const [entry, view, looks, devices] of rows) console.log(`${entry.padEnd(18)} ${view.padEnd(16)} ${looks.join(',').padEnd(18)} ${devices.join(',')}`);
  process.exit(0);
}
const only = args.filter((a) => !a.startsWith('--'));
const wanted = (entry, view) => only.length === 0 || only.includes(entry) || only.includes(`${entry}/${view}`);

const manifestPath = path.join(OUT, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
const failures = [];
const browser = await chromium.launch();
const sessions = new Map(); // person -> {state, at}

async function newContext(look, device, storageState) {
  const theme = look === 'dark' ? 'dark' : 'light';
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    colorScheme: theme,
    locale: 'en-US',
    timezoneId: 'UTC',
    storageState,
    ...(device === 'desktop' ? {userAgent: USER_AGENT} : {}),
    ...DEVICES[device],
  });
  context.setDefaultTimeout(PATIENCE);
  await context.addInitScript((t) => {
    try { localStorage.setItem('lumo-theme', t); } catch (_) {}
  }, theme);
  // The demo brand files are published at docs.lumoauth.dev. Serve them from
  // the checkout, so a capture does not depend on that deploy.
  await context.route(`${BRAND_BASE}/**`, (route) => {
    const file = path.join(BRAND_DIR, path.basename(new URL(route.request().url()).pathname));
    if (!fs.existsSync(file)) return route.fulfill({status: 404});
    const type = file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.webp') ? 'image/webp' : 'application/octet-stream';
    return route.fulfill({status: 200, contentType: type, body: fs.readFileSync(file)});
  });
  return context;
}

async function inNewPage(work, person) {
  const context = await newContext('light', 'desktop', person ? await sessionOf(person) : undefined);
  try {
    return await work(await context.newPage());
  } finally {
    await context.close();
  }
}

async function sessionOf(name) {
  return (await once(`session ${name}`, async () => {
    const context = await newContext('light', 'desktop');
    const page = await context.newPage();
    await signIn(page, PEOPLE[name]);
    const state = await context.storageState();
    sessions.set(name, Date.now());
    // Sign out at the end, so that the device list of a later run is short.
    cleanUp.sessions.push(async () => {
      await page.goto(`${BASE}/logout?_csrf_token=none`);
      const out = page.getByRole('button', {name: 'Sign out'});
      if (await out.count()) await Promise.all([page.waitForNavigation(), out.click()]);
      await context.close();
    });
    return {state};
  })).state;
}

function record(entry, view, look, device, width, height) {
  manifest[entry] ??= {};
  manifest[entry][view] ??= {shots: {}};
  manifest[entry][view].shots[`${look}-${device}`] = {src: `/img/hosted/${entry}/${view}-${look}-${device}.webp`, width, height};
}

function toWebp(png, webp) {
  const out = execFileSync('python3', ['-c',
    `from PIL import Image; im = Image.open(${JSON.stringify(png)}).convert('RGB'); im.save(${JSON.stringify(webp)}, 'WEBP', quality=80, method=6); print(im.size[0], im.size[1])`,
  ]).toString();
  fs.unlinkSync(png);
  return out.trim().split(' ').map(Number);
}

async function photograph(page, entry, view, look, device, {fit, until} = {}) {
  await tidy(page);
  if (fit) await fitViewport(page, device);
  const id = `${view}-${look}-${device}`;
  const dir = path.join(OUT, entry);
  fs.mkdirSync(dir, {recursive: true});
  const png = path.join(dir, `${id}.png`);
  let clip;
  if (until) {
    // A long list: the picture ends below this element.
    const box = await page.locator(until).boundingBox();
    const {width} = page.viewportSize();
    clip = {x: 0, y: 0, width, height: Math.round(box.y + box.height + 24)};
  }
  await page.screenshot({path: png, fullPage: true, clip});
  const [width, height] = toWebp(png, png.replace(/\.png$/, '.webp'));
  record(entry, view, look, device, width, height);
  console.log('saved ', `${entry}/${id}`, `${width}x${height}`, '<-', page.url().replace(BASE, '').slice(0, 90));
}

/** Tries twice: a development server under load sometimes answers too late. */
async function attempt(id, work, failed) {
  for (let turn = 1; ; turn += 1) {
    try {
      await work();
      return;
    } catch (error) {
      const reason = String(error.message ?? error).split('\n')[0];
      if (turn < 2 && !(error instanceof Refused)) { console.log('again ', id, reason); continue; }
      failures.push(`${id}: ${reason}`);
      failed?.();
      console.log('FAILED', id);
      return;
    }
  }
}
const forget = (entry, view, look, device) => { delete manifest[entry]?.[view]?.shots[`${look}-${device}`]; };

// The email messages: a file for each, in a short window, so that the shot
// ends where the message ends.
for (const [view, by] of Object.entries(EMAILS)) {
  if (!wanted('email', view)) continue;
  for (const [look, send] of Object.entries(by)) {
    await attempt(`email/${view}-${look}`, async () => {
      const message = await send();
      const html = message.html.replaceAll(BASE, `https://${PUBLIC_HOST}`);
      for (const device of BOTH) {
        const context = await newContext('light', device);
        try {
          await context.route('**/images/email/lumoauth-lockup.png', (route) =>
            route.fulfill({status: 200, contentType: 'image/png', body: fs.readFileSync(EMAIL_LOGO)}));
          await context.route('https://email.preview/**', (route) =>
            route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: html}));
          const page = await context.newPage();
          await page.setViewportSize({width: device === 'desktop' ? 760 : 390, height: 320});
          await page.goto('https://email.preview/');
          await photograph(page, 'email', view, look, device);
        } finally {
          await context.close();
        }
      }
    }, () => BOTH.forEach((device) => forget('email', view, look, device)));
  }
}

for (const v of VIEWS) {
  if (!wanted(v.entry, v.view)) continue;
  for (const look of v.looks ?? defaultLooks) {
    for (const device of v.devices) {
      if (v.skip?.includes(`${look}-${device}`)) continue;
      const id = `${v.entry}/${v.view}-${look}-${device}`;
      const org = v.org ?? lookOrg(look);
      const who = typeof v.as === 'string' ? v.as : v.as?.[look];
      const dir = path.join(OUT, v.entry);
      if (v.copy || v.file) {
        // A picture that exists already: the same picture as a view of another
        // entry, or a file.
        const source = v.copy ? path.join(OUT, `${v.copy}-${look}-${device}.webp`) : path.join(APP_SHOTS_DIR, v.file);
        if (!fs.existsSync(source)) { forget(v.entry, v.view, look, device); continue; }
        fs.mkdirSync(dir, {recursive: true});
        fs.copyFileSync(source, path.join(OUT, `${id}.webp`));
        const [width, height] = execFileSync('python3', ['-c',
          `from PIL import Image; im = Image.open(${JSON.stringify(source)}); print(im.size[0], im.size[1])`]).toString().trim().split(' ').map(Number);
        record(v.entry, v.view, look, device, width, height);
        console.log('copied', id, `${width}x${height}`);
        continue;
      }
      await attempt(id, async () => {
        const context = await newContext(look, device, who ? await sessionOf(who) : undefined);
        try {
          const page = await context.newPage();
          if (v.viewport?.[device]) await page.setViewportSize(v.viewport[device]);
          await v.open(page, org);
          await photograph(page, v.entry, v.view, look, device, v);
        } finally {
          await context.close();
        }
      }, () => forget(v.entry, v.view, look, device));
    }
  }
}

// The stories that need an old session come last but one; sign in for them now.
const chosen = STORIES.filter((s) => s.views.some((view) => wanted(s.entry, view)));
for (const s of chosen) if (s.aged && s.as) await sessionOf(s.as).catch(() => {});
const turn = (s) => (s.views.includes('paused') ? 3 : s.views.includes('locked') ? 2 : s.aged ? 1 : 0);
chosen.sort((a, b) => turn(a) - turn(b));
for (const s of chosen) {
  const id = `${s.entry}/${s.views.join('+')} (${s.looks.join(', ')})`;
  await attempt(id, async () => {
    const state = s.as ? await sessionOf(s.as) : undefined;
    if (s.aged) {
      const wait = sessions.get(s.as) + s.aged - Date.now();
      if (wait > 0) console.log('wait  ', id, `${Math.ceil(wait / 60_000)} min, until the sign-in is old enough`);
      await sleep(Math.max(0, wait));
    }
    const context = await newContext(s.looks[0], 'desktop', state);
    try {
      const page = await context.newPage();
      const shoot = async (view) => {
        if (!wanted(s.entry, view)) return;
        for (const look of s.looks) {
          const theme = look === 'dark' ? 'dark' : 'light';
          await page.emulateMedia({colorScheme: theme});
          await page.evaluate((t) => {
            localStorage.setItem('lumo-theme', t);
            const root = document.documentElement;
            if (!root.hasAttribute('data-theme-lock')) root.setAttribute('data-theme', t);
            // The icon of the theme button follows the same event as a click.
            window.dispatchEvent(new StorageEvent('storage', {key: 'lumo-theme', newValue: t}));
          }, theme);
          for (const device of BOTH) {
            await page.setViewportSize(s.viewport?.[device] ?? DEVICES[device].viewport);
            await photograph(page, s.entry, view, look, device, s);
          }
        }
        await page.setViewportSize(DEVICES.desktop.viewport);
      };
      await s.run(page, shoot, s.org);
    } finally {
      await context.close();
    }
  }, () => s.views.forEach((view) => s.looks.forEach((look) => BOTH.forEach((device) => forget(s.entry, view, look, device)))));
}

for (const undo of Object.values(cleanUp).flat()) await undo().catch((error) => console.log('clean-up:', String(error.message ?? error).split('\n')[0]));
await browser.close();

// The manifest lists the views in the order of ENTRIES, and only pictures that
// are on disk.
const ordered = {};
for (const [entry, labels] of Object.entries(ENTRIES)) {
  for (const [view, label] of Object.entries(labels)) {
    const shots = Object.fromEntries(Object.entries(manifest[entry]?.[view]?.shots ?? {})
      .filter(([, shot]) => fs.existsSync(path.join(OUT, shot.src.replace('/img/hosted/', '')))));
    if (Object.keys(shots).length === 0) continue;
    const from = VIEWS.find((v) => v.entry === entry && v.view === view) ?? STORIES.find((s) => s.entry === entry && s.views.includes(view)) ?? {};
    ordered[entry] ??= {};
    ordered[entry][view] = {label, shots, ...(from.note && {note: from.note}), ...(from.plain && {plain: true})};
  }
}
fs.mkdirSync(OUT, {recursive: true});
fs.writeFileSync(manifestPath, JSON.stringify(ordered, null, 2) + '\n');
console.log(`\nmanifest: ${Object.values(ordered).reduce((n, e) => n + Object.values(e).reduce((m, x) => m + Object.keys(x.shots).length, 0), 0)} shots`);
if (failures.length) {
  console.log(`\n${failures.length} failed:`);
  for (const f of failures) console.log('  ' + f);
  process.exitCode = 1;
}
