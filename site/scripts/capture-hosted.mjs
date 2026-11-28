#!/usr/bin/env node
/**
 * Takes the screenshots of the "Hosted pages" entries from a running
 * LumoAuth development server with the demo dataset.
 *
 *   node scripts/capture-hosted.mjs                 every shot
 *   node scripts/capture-hosted.mjs sign-in mfa     the shots of some entries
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
 * Every person and organization in the shots is fictional demo data.
 *
 * Needs: the development server with the demo dataset, Playwright with
 * Chromium, and Python with Pillow (WebP). Environment:
 *   LUMO_BASE_URL     default https://localhost:8000
 *   LUMO_PLAYWRIGHT   a package.json from which `playwright` resolves
 *   LUMO_BRAND_DIR    the folder with the Northwind brand files
 *   LUMO_EMAIL_DIR    a folder with rendered emails (*.html), for the
 *                     "email" entry
 *   LUMO_APP_SHOTS_DIR  a folder with screenshots of the phone app, for the
 *                     "push-approval" entry
 */
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(here, '..');
const WORKSPACE = path.resolve(SITE, '..', '..');
const require = createRequire(process.env.LUMO_PLAYWRIGHT ?? path.join(WORKSPACE, 'package.json'));
const {chromium} = require('playwright');

const BASE = process.env.LUMO_BASE_URL ?? 'https://localhost:8000';
const OUT = path.join(SITE, 'static', 'img', 'hosted');
const BRAND_BASE = 'https://docs.lumoauth.dev/img/demo/northwind-labs';
const BRAND_DIR = process.env.LUMO_BRAND_DIR ?? path.join(WORKSPACE, 'docs', 'static', 'img', 'demo', 'northwind-labs');
const EMAIL_DIR = process.env.LUMO_EMAIL_DIR ?? path.join(WORKSPACE, 'server', 'var', 'snapshot', 'out');
const EMAIL_LOGO = path.join(WORKSPACE, 'server', 'public', 'images', 'email', 'lumoauth-lockup.png');
const APP_SHOTS_DIR = process.env.LUMO_APP_SHOTS_DIR ?? path.join(WORKSPACE, 'blog', 'assets', 'images', 'posts', 'lumo-authenticator');

const PASSWORD = 'Northwind#Demo2026';
const NORTHWIND = 'northwind-labs';
const CONTOSO = 'contoso-starter';
const PEOPLE = {
  hannah: {org: NORTHWIND, email: 'hannah.weiss@northwind-labs.test'},
  alex: {org: NORTHWIND, email: 'alex.morgan@example.com'},
  owner: {org: CONTOSO, email: 'owner@contoso-starter.test'},
};

const DEVICES = {
  desktop: {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2},
  phone: {viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true},
};

// ---------------------------------------------------------------- helpers
async function typeEmail(page, org, email) {
  await page.goto(`${BASE}/orgs/${org}/login`);
  await page.locator('#lf-email-input').fill(email);
  await page.locator('#lf-email-form button[type="submit"]').click();
}

async function toPassword(page) {
  const pw = page.locator('#lf-password-input');
  const usePw = page.getByRole('button', {name: 'Use password'});
  await usePw.or(pw).first().waitFor({state: 'visible', timeout: 15000});
  if (await usePw.isVisible().catch(() => false)) await usePw.click();
  await pw.waitFor({state: 'visible', timeout: 15000});
  return pw;
}

async function signIn(page, person) {
  await typeEmail(page, person.org, person.email);
  const pw = await toPassword(page);
  await pw.fill(PASSWORD);
  await page.locator('#lf-password-form button[type="submit"]').first().click();
  await page.waitForURL((u) => !/\/login$/.test(u.pathname), {timeout: 20000});
}

/** Signs in with the password and stops at the second step of that person. */
async function openSecondStep(page, email, heading) {
  await typeEmail(page, NORTHWIND, email);
  const pw = await toPassword(page);
  await pw.fill(PASSWORD);
  await page.locator('#lf-password-form button[type="submit"]').first().click();
  await page.getByText(heading).first().waitFor({state: 'visible', timeout: 20000});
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
    const {width, height} = DEVICES[device].viewport;
    await page.setViewportSize({width, height: Math.min(height + extra + 8, 5000)});
    await page.waitForTimeout(400);
  }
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

const consent = {
  [NORTHWIND]: {
    client_id: 'client_e72ba2bd8ba98db4b95d2c36954c9f05',
    redirect_uri: 'https://app.northwind-labs.test/ios/callback',
    scope: 'openid profile email offline_access tickets:read invoices:read',
    prompt: 'consent',
  },
  [CONTOSO]: {
    client_id: 'lumo_0cf9609fee24f27b4581f12c',
    redirect_uri: 'http://localhost:3000/auth/callback',
    scope: 'openid profile email offline_access',
    prompt: 'consent',
  },
};

// ---------------------------------------------------------------- shot list
/**
 * A view is one state of one page. `looks` says which looks to take, and
 * `devices` which sizes. `as` signs a person in first (once for each person,
 * the session is reused). `open(page, org)` brings the page to the state.
 * `full` takes the whole page, and `fit` does the same for a page that
 * scrolls inside a container. `org` names the organization when the look
 * does not decide it.
 */
const defaultLooks = ['light', 'dark', 'brand'];
const VIEWS = [
  // sign-in
  {entry: 'sign-in', view: 'email', label: 'Email step', devices: ['desktop', 'phone'],
    open: (page, org) => page.goto(`${BASE}/orgs/${org}/login`)},
  // Contoso Starter offers a password only, so it has no method choice.
  {entry: 'sign-in', view: 'methods', label: 'Method choice', looks: ['brand'], devices: ['desktop', 'phone'],
    open: async (page, org) => {
      await typeEmail(page, org, org === NORTHWIND ? 'olivia.brooks@northwind-labs.test' : PEOPLE.owner.email);
      await page.getByRole('button', {name: 'Use password'}).or(page.locator('#lf-password-input')).first()
        .waitFor({state: 'visible', timeout: 15000});
    }},
  {entry: 'sign-in', view: 'password', label: 'Password step', devices: ['desktop', 'phone'],
    open: async (page, org) => {
      await typeEmail(page, org, org === NORTHWIND ? 'olivia.brooks@northwind-labs.test' : PEOPLE.owner.email);
      await toPassword(page);
    }},

  // sign-up
  {entry: 'sign-up', view: 'register', label: 'Sign-up', devices: ['desktop', 'phone'],
    open: (page, org) => page.goto(`${BASE}/orgs/${org}/register`)},
  {entry: 'sign-up', view: 'invitation', label: 'Invitation', looks: ['brand'], devices: ['desktop'],
    open: (page) => page.goto(`${BASE}/orgs/${NORTHWIND}/invite/demo-invite-freya-lund-northwind-2026`)},

  // mfa. The challenge page and the account pages are not on an address of
  // one organization's sign-in page, so they have the default look. The
  // people are members of Northwind Labs (`org`).
  {entry: 'mfa', view: 'challenge', label: 'Code from an authenticator app', looks: ['light', 'dark'], org: NORTHWIND, devices: ['desktop', 'phone'],
    open: openChallenge},
  {entry: 'mfa', view: 'passkey', label: 'Passkey', looks: ['light', 'dark'], org: NORTHWIND, devices: ['desktop', 'phone'],
    open: openPasskey},
  // A person may get 3 push requests in 5 minutes, so this view takes 3 shots.
  // Wait 5 minutes before you take it again.
  {entry: 'mfa', view: 'push', label: 'Push with a number', looks: ['light', 'dark'], org: NORTHWIND, devices: ['desktop', 'phone'], skip: ['dark-phone'],
    open: openPush},
  {entry: 'mfa', view: 'other-ways', label: 'Another way', looks: ['light'], org: NORTHWIND, devices: ['desktop'],
    open: async (page) => {
      await openChallenge(page);
      await page.getByText('Try another way').first().click();
      await page.waitForTimeout(400);
    }},
  {entry: 'mfa', view: 'enroll', label: 'Add a second step', as: 'hannah', looks: ['light', 'dark'], org: NORTHWIND, devices: ['desktop', 'phone'], fit: true,
    open: (page) => page.goto(`${BASE}/account/security`)},
  {entry: 'mfa', view: 'methods', label: 'Choose a method', as: 'hannah', looks: ['light'], org: NORTHWIND, devices: ['desktop'], fit: true,
    open: async (page) => {
      await page.goto(`${BASE}/account/security`);
      await page.getByRole('button', {name: /Add a sign-in method/}).first().click();
      await page.waitForTimeout(600);
    }},

  // consent
  {entry: 'consent', view: 'application', label: 'An application asks', as: {brand: 'hannah', light: 'owner', dark: 'owner'}, devices: ['desktop', 'phone'], full: true,
    open: (page, org) => page.goto(authorizeUrl(org, consent[org]))},

  // device activation
  {entry: 'device-activation', view: 'code', label: 'Enter the code', devices: ['desktop', 'phone'],
    open: (page, org) => page.goto(`${BASE}/orgs/${org}/api/v1/oauth/device`)},

  // account
  ...[
    ['overview', 'Overview', '/dashboard'],
    ['profile', 'Personal info', '/account/profile'],
    ['security', 'Sign-in and security', '/account/security'],
    ['sessions', 'Devices', '/account/sessions'],
    ['authorized-apps', 'Authorized apps', '/account/consents'],
    ['connections', 'Accounts agents can use', '/account/connections'],
    ['my-agents', 'AI agents acting for you', '/account/my-agents'],
    ['privacy', 'Privacy and data', '/account/privacy'],
  ].map(([view, label, url]) => ({
    entry: 'account', view, label, as: 'alex', looks: ['light', 'dark'], org: NORTHWIND, note: 'Signed in as a member of Northwind Labs, a fictional organization.', devices: view === 'overview' ? ['desktop', 'phone'] : ['desktop'], fit: true,
    open: (page) => page.goto(BASE + url),
  })),

  // customer admin portal
  ...[
    ['overview', 'Dashboard', ''],
    ['members', 'Members', '/members'],
    ['invitations', 'Invitations', '/invitations'],
    ['roles', 'Roles', '/roles'],
    ['access', 'Your access', '/access'],
  ].map(([view, label, suffix]) => ({
    entry: 'customer-portal', view, label, as: 'alex', looks: ['light', 'dark'], org: NORTHWIND,
    note: 'Signed in as an administrator of Acme Retail Group, a fictional customer of Northwind Labs.', devices: view === 'overview' ? ['desktop', 'phone'] : ['desktop'], fit: true,
    open: (page) => page.goto(`${BASE}/b2b/${NORTHWIND}/acme-retail${suffix}`),
  })),

  // approval in the LumoAuth app: the sign-in page that waits, and screens of
  // the phone app. The app screens are files (APP_SHOTS_DIR), not captures.
  {entry: 'push-approval', view: 'waiting', label: 'The sign-in page waits', looks: ['light', 'dark'], devices: ['desktop', 'phone'],
    copy: 'mfa/push'},
  {entry: 'push-approval', view: 'notification', label: 'Notification', looks: ['dark'], devices: ['phone'], file: 'lock-screen-sign-in-request.webp',
    note: 'The LumoAuth app on an iPhone: the notification on the lock screen.', plain: true},
  {entry: 'push-approval', view: 'sign-in-request', label: 'Sign-in request', looks: ['dark'], devices: ['phone'], file: 'sign-in-number-match.webp',
    note: 'The LumoAuth app on an iPhone: a sign-in request with three numbers.', plain: true},
  {entry: 'push-approval', view: 'agent-request', label: 'Agent approval request', looks: ['dark'], devices: ['phone'], file: 'agent-action-approval.webp',
    note: 'The LumoAuth app on an iPhone: an agent asks for approval.', plain: true},

  // email
  ...[
    ['magic-link', 'Sign-in link', 'magic_link'],
    ['verification', 'Email verification', 'email_verification'],
    ['password-reset', 'Password reset', 'password_reset'],
    ['invitation', 'Invitation', 'user_invitation'],
    ['code', 'Sign-in code', 'mfa_code'],
    ['approval', 'Approval request', 'jit_approver'],
  ].map(([view, label, file]) => ({
    entry: 'email', view, label, looks: ['light'], devices: ['desktop', 'phone'], full: true, email: file,
    note: 'The default message, for a sample organization named Acme Corp.',
    // A short window, so that the shot ends where the message ends.
    viewport: {desktop: {width: 760, height: 320}, phone: {width: 390, height: 320}},
  })),
];

// ---------------------------------------------------------------- run
const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const v of VIEWS) console.log(`${v.entry.padEnd(18)} ${v.view.padEnd(14)} ${(v.looks ?? defaultLooks).join(',').padEnd(18)} ${v.devices.join(',')}`);
  process.exit(0);
}
const only = args.filter((a) => !a.startsWith('--'));

const manifestPath = path.join(OUT, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
const failures = [];
const browser = await chromium.launch();
const sessions = new Map(); // person -> storage state

async function newContext(look, device, storageState) {
  const theme = look === 'dark' ? 'dark' : 'light';
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    colorScheme: theme,
    locale: 'en-US',
    storageState,
    ...DEVICES[device],
  });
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

async function sessionOf(name) {
  if (sessions.has(name)) return sessions.get(name);
  const context = await newContext('light', 'desktop');
  const page = await context.newPage();
  await signIn(page, PEOPLE[name]);
  const state = await context.storageState();
  await context.close();
  sessions.set(name, state);
  return state;
}

function record(v, look, device, id, width, height) {
  manifest[v.entry] ??= {};
  manifest[v.entry][v.view] ??= {label: v.label, shots: {}};
  manifest[v.entry][v.view].label = v.label;
  manifest[v.entry][v.view].shots[`${look}-${device}`] = {src: `/img/hosted/${id}.webp`, width, height};
}

function toWebp(png, webp) {
  const out = execFileSync('python3', ['-c',
    `from PIL import Image; im = Image.open(${JSON.stringify(png)}).convert('RGB'); im.save(${JSON.stringify(webp)}, 'WEBP', quality=86, method=6); print(im.size[0], im.size[1])`,
  ]).toString();
  fs.unlinkSync(png);
  return out.trim().split(' ').map(Number);
}

for (const v of VIEWS) {
  if (only.length && !only.includes(v.entry)) continue;
  for (const look of v.looks ?? defaultLooks) {
    for (const device of v.devices) {
      if (v.skip?.includes(`${look}-${device}`)) continue;
      const id = `${v.entry}/${v.view}-${look}-${device}`;
      const org = v.org ?? (look === 'brand' ? NORTHWIND : CONTOSO);
      const who = typeof v.as === 'string' ? v.as : v.as?.[look];
      let context;
      try {
        if (v.copy) {
          // The same picture as a view of another entry.
          const source = path.join(OUT, `${v.copy}-${look}-${device}.webp`);
          if (!fs.existsSync(source)) continue;
          const from = manifest[v.copy.split('/')[0]]?.[v.copy.split('/')[1]]?.shots[`${look}-${device}`];
          fs.mkdirSync(path.join(OUT, v.entry), {recursive: true});
          fs.copyFileSync(source, path.join(OUT, `${id}.webp`));
          record(v, look, device, id, from.width, from.height);
          console.log('copied', id, '<-', v.copy);
          continue;
        }
        if (v.file) {
          // A picture that exists already: copy it and record its size.
          const source = path.join(APP_SHOTS_DIR, v.file);
          const dir = path.join(OUT, v.entry);
          fs.mkdirSync(dir, {recursive: true});
          fs.copyFileSync(source, path.join(dir, `${v.view}-${look}-${device}.webp`));
          const [width, height] = execFileSync('python3', ['-c',
            `from PIL import Image; im = Image.open(${JSON.stringify(source)}); print(im.size[0], im.size[1])`]).toString().trim().split(' ').map(Number);
          record(v, look, device, id, width, height);
          console.log('copied', id, `${width}x${height}`);
          continue;
        }
        context = await newContext(look, device, who ? await sessionOf(who) : undefined);
        const page = await context.newPage();
        if (v.viewport?.[device]) await page.setViewportSize(v.viewport[device]);
        if (v.email) {
          // A rendered email is a file. Serve it from an origin, with its logo.
          const file = path.join(EMAIL_DIR, `${v.email}.html`);
          await context.route('**/images/email/lumoauth-lockup.png', (route) =>
            route.fulfill({status: 200, contentType: 'image/png', body: fs.readFileSync(EMAIL_LOGO)}));
          // The sample links of the rendered emails point at a development
          // host. Show the address of the hosted service in their place.
          const html = fs.readFileSync(file, 'utf8').replaceAll('https://lumo.local:8000', 'https://app.lumoauth.dev');
          await context.route('https://email.preview/**', (route) =>
            route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: html}));
          await page.goto(`https://email.preview/${v.email}.html`);
        } else {
          await v.open(page, org);
        }
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
        await page.waitForTimeout(900);
        // The developer toolbar is not part of the product. The cookie banner
        // is shown once to each visitor, and would cover part of every shot.
        // They are removed from the page (the content security policy of the
        // hosted pages refuses an injected style sheet).
        await page.evaluate(() => {
          document
            .querySelectorAll('.sf-toolbar, .sf-minitoolbar, [id^="sfwdt"], #toast-container, #cookie-consent-banner')
            .forEach((el) => el.remove());
        });
        await page.waitForTimeout(150);
        if (v.fit) await fitViewport(page, device);
        const dir = path.join(OUT, v.entry);
        fs.mkdirSync(dir, {recursive: true});
        const png = path.join(dir, `${v.view}-${look}-${device}.png`);
        await page.screenshot({path: png, fullPage: Boolean(v.full)});
        const [width, height] = toWebp(png, png.replace(/\.png$/, '.webp'));
        record(v, look, device, id, width, height);
        console.log('saved ', id, `${width}x${height}`, '<-', page.url().replace(BASE, '').slice(0, 90));
      } catch (error) {
        failures.push(`${id}: ${String(error.message ?? error).split('\n')[0]}`);
        if (manifest[v.entry]?.[v.view]) delete manifest[v.entry][v.view].shots[`${look}-${device}`];
        console.log('FAILED', id);
      } finally {
        await context?.close();
      }
    }
  }
}
await browser.close();

// Keep the views of each entry in the order of the shot list.
const ordered = {};
for (const v of VIEWS) {
  const view = manifest[v.entry]?.[v.view];
  if (!view) continue;
  // The manifest lists only pictures that are on disk.
  for (const [key, shot] of Object.entries(view.shots)) {
    if (!fs.existsSync(path.join(SITE, 'static', shot.src))) delete view.shots[key];
  }
  if (Object.keys(view.shots).length === 0) continue;
  if (v.note) view.note = v.note; else delete view.note;
  if (v.plain) view.plain = true; else delete view.plain;
  ordered[v.entry] ??= {};
  ordered[v.entry][v.view] = view;
}
fs.mkdirSync(OUT, {recursive: true});
fs.writeFileSync(manifestPath, JSON.stringify(ordered, null, 2) + '\n');
console.log(`\nmanifest: ${Object.values(ordered).reduce((n, e) => n + Object.values(e).reduce((m, x) => m + Object.keys(x.shots).length, 0), 0)} shots`);
if (failures.length) {
  console.log(`\n${failures.length} failed:`);
  for (const f of failures) console.log('  ' + f);
  process.exitCode = 1;
}
