// The walkthrough of the Kinocast page, as two people do it: Maya and Noah each have a TV
// (a browser context at TV_APP_URL) and a phone (a second context).

import { ApiError, createAdminClient } from '../seed/admin.mjs';

const env = (name, fallback = '') => (process.env[name] || fallback).trim();

const baseUrl = env('LUMOAUTH_URL', 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = env('LUMOAUTH_ORG_ID');
const tvUrl = env('TV_APP_URL', 'http://localhost:5174').replace(/\/+$/, '');
const apiUrl = env('API_URL', 'http://localhost:4100').replace(/\/+$/, '');
const householdId = env('HOUSEHOLD_ID', 'northwind-home');
const checkSeconds = Number(env('TV_CHECK_SECONDS', '10')) || 10;
const maya = { id: env('OWNER_USER_ID'), email: env('OWNER_EMAIL', 'maya.chen@example.com') };
const noah = { id: env('MEMBER_USER_ID'), email: env('MEMBER_EMAIL', 'noah.rivera@example.com') };

const REQUIRED = [
  'LUMOAUTH_ORG_ID',
  'LUMOAUTH_API_KEY',
  'LUMOAUTH_CLIENT_ID',
  'HOUSEHOLD_CLIENT_ID',
  'OWNER_USER_ID',
  'MEMBER_USER_ID',
  'DEMO_USER_PASSWORD',
];

/** Signs in on LumoAuth's hosted page, and approves the application if it asks. */
async function signIn(page, email) {
  const cookies = page.getByRole('button', { name: 'Necessary only' });
  if (await cookies.count()) await cookies.first().click().catch(() => {});
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const password = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await password.or(usePassword).first().waitFor();
  if (!(await password.isVisible())) await usePassword.click();
  await password.fill(env('DEMO_USER_PASSWORD'));
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
}

async function openTv(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(tvUrl);
  return page;
}

/** Opens the address that the QR code holds, signs in when asked, and answers the request. */
async function answerCode(tv, phone, email, answer) {
  const link = tv.getByRole('link', { name: 'Open phone activation page' });
  await link.waitFor();
  const code = await tv.getByLabel('Device activation code').innerText();
  await phone.goto(await link.getAttribute('href'));
  if (await phone.locator('input[name=email]').count()) await signIn(phone, email);
  await phone.getByText(code.trim()).first().waitFor();
  await phone.getByRole('button', { name: answer, exact: true }).click();
  return code.trim();
}

const signedOut = (tv, text, seconds) =>
  tv.getByRole('alert').filter({ hasText: text }).waitFor({ timeout: seconds * 1000 });

const since = (started) => `${((Date.now() - started) / 1000).toFixed(1)} s`;

/** Waits until the phone page asks for a sign-in again. */
async function pageEnds(phone) {
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; ) {
    await phone.goto(`${apiUrl}/household`);
    if (await phone.getByRole('link', { name: 'Sign in with LumoAuth' }).isVisible()) return true;
    await phone.waitForTimeout(1000);
  }
  return false;
}

/** A new browser in which Maya opens a page of her LumoAuth account. */
async function openAccount(browser, path) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${baseUrl}/orgs/${orgId}/login`);
  await signIn(page, maya.email);
  await page.waitForURL((u) => !/login/.test(u.pathname));
  await page.goto(`${baseUrl}/account/${path}`);
  return page;
}

export async function runLiveWalkthrough({ pass, fail, info }) {
  const missing = REQUIRED.filter((name) => !env(name));
  if (missing.length > 0) {
    throw new Error(`.env has no value for ${missing.join(', ')}. Run \`npm run seed\` and copy its output.`);
  }
  const health = await fetch(`${apiUrl}/health`).then((r) => r.json()).catch(() => null);
  if (!health?.configured) {
    throw new Error(`The streaming API at ${apiUrl} is not running or not configured. Run \`npm run dev\`.`);
  }
  const playwright = await import('playwright').catch(() => null);
  if (!playwright) {
    throw new Error('Run `npm install && npx playwright install chromium` in this folder first.');
  }

  const expect = (ok, label, detail) => (ok ? pass(label, detail) : fail(label, detail));

  // The portal step: without the tuples nobody may open a profile.
  const admin = createAdminClient({ baseUrl, orgId, apiKey: env('LUMOAUTH_API_KEY') });
  const allowed = async (object, relation, user) => {
    try {
      const answer = await admin.callAuthz('POST', '/zanzibar/check', { object, relation, subject: `user:${user.id}` });
      return Boolean(answer?.allowed);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        throw new Error('The API key may not check relationships. It needs authz:check.');
      }
      throw err;
    }
  };
  if (!(await allowed(`household:${householdId}`, 'owner', maya))) {
    throw new Error('The household tuples are missing. Add them in the portal: `npm run seed` prints them.');
  }
  expect(await allowed('profile:living-room', 'viewer', noah), 'Noah inherits viewer on the shared profile');
  expect(!(await allowed('profile:maya-personal', 'viewer', noah)), "Noah is no viewer of Maya's Cinema");

  const browser = await playwright.chromium.launch();
  try {
    // Pairing: refused once, then approved.
    const tvMaya = await openTv(browser);
    const phoneMaya = await (await browser.newContext()).newPage();
    await answerCode(tvMaya, phoneMaya, maya.email, 'Deny');
    await tvMaya.getByText('The request was denied').waitFor({ timeout: 20_000 });
    pass('A denied code leaves the TV signed out');

    await tvMaya.getByRole('button', { name: 'Get a new code' }).click();
    await tvMaya.getByText('authorization_pending').first().waitFor({ timeout: 20_000 });
    pass('The TV polls and gets authorization_pending');
    const code = await answerCode(tvMaya, phoneMaya, maya.email, 'Authorize');
    await tvMaya.getByText("Who's watching?").waitFor({ timeout: 20_000 });
    pass('Maya approved the code on the phone and the TV signed in', code);

    // Profiles, playback, rotation.
    const tile = (tv, name) => tv.locator('.profile-tile').filter({ hasText: name });
    for (const name of ['Living Room', 'Kids Corner', "Maya's Cinema"]) {
      expect((await tile(tvMaya, name).innerText()).includes('Allowed'), `Maya may open ${name}`);
    }
    await tile(tvMaya, 'Living Room').click();
    await tvMaya.getByRole('button', { name: /North Sea Signal/ }).click();
    await tvMaya.getByText('Streaming 4K HDR').waitFor();
    pass('The film plays');
    await tvMaya.getByRole('button', { name: /Rotate refresh token/ }).click();
    await tvMaya.getByText('Refresh token rotated').waitFor();
    pass('The refresh token was rotated');

    // Noah on a second TV.
    const tvNoah = await openTv(browser);
    const phoneNoah = await (await browser.newContext()).newPage();
    await answerCode(tvNoah, phoneNoah, noah.email, 'Authorize');
    await tvNoah.getByText("Who's watching?").waitFor({ timeout: 20_000 });
    await tile(tvNoah, "Maya's Cinema").click();
    await tvNoah.getByRole('alert').filter({ hasText: 'denied' }).waitFor();
    pass("Noah is refused at Maya's Cinema");
    await tile(tvNoah, 'Kids Corner').click();
    await tvNoah.getByText('Kids Corner catalog').waitFor();
    pass('Noah opens Kids Corner');
    await tvNoah.getByRole('button', { name: 'Devices' }).click();
    const panel = tvNoah.getByLabel('Connected household TVs');
    await panel.waitFor();
    expect(!(await panel.innerText()).includes(maya.email), "Noah's list does not show Maya's TV");

    // Requests that the API refuses.
    const tokens = await tvNoah.evaluate(() =>
      Object.values(localStorage).flatMap((value) => {
        try {
          const found = JSON.parse(value);
          return found?.accessToken ? [found] : [];
        } catch {
          return [];
        }
      })[0],
    );
    const mayaDevice = await tvMaya.evaluate(() => localStorage.getItem('kinocast.tv.deviceId'));
    const call = async (method, path, token, extra = {}) =>
      (await fetch(`${apiUrl}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, ...extra })).status;
    expect((await call('GET', '/api/profiles')) === 401, 'No token: 401');
    if (tokens?.idToken) {
      expect((await call('GET', '/api/profiles', tokens.idToken)) === 401, 'An ID token in place of an access token: 401');
    }
    if (tokens?.accessToken) {
      const status = await call('POST', `/api/household/devices/${mayaDevice}/revoke`, tokens.accessToken);
      expect(status === 403, "Noah may not remove Maya's TV", `HTTP ${status}`);
    } else {
      fail('Reading the token of the TV', 'no stored session found');
    }
    const forged = await call('POST', '/auth/backchannel-logout', null, {
      body: new URLSearchParams({ logout_token: 'not.a.token' }),
    });
    expect(forged === 400, 'A forged logout token: 400');

    // The phone page of the household.
    await phoneMaya.goto(`${apiUrl}/household`);
    await phoneMaya.getByRole('link', { name: 'Sign in with LumoAuth' }).click();
    const list = phoneMaya.getByText(`TVs in ${householdId}`);
    const consent = phoneMaya.getByRole('button', { name: /^(Authorize|Allow|Continue)$/ });
    await list.or(consent).first().waitFor();
    if (!(await list.isVisible())) await consent.first().click();
    await list.waitFor();
    pass('Maya signed in to the phone page');
    const noStolenForm = await phoneMaya.request.post(`${apiUrl}/household/remove`, {
      form: { csrf: 'guess', deviceId: mayaDevice },
    });
    expect(noStolenForm.status() === 403, 'A removal without the form token: 403');

    await phoneMaya.locator('.tv').filter({ hasText: noah.email }).getByRole('button', { name: 'Remove this TV' }).click();
    await phoneMaya.getByText('The TV is signed out.').waitFor();
    await signedOut(tvNoah, `Removed by ${maya.email}`, 10);
    pass("Maya removed Noah's TV on the phone, and it signed out");
    expect(await tvMaya.getByText('North Sea Signal').first().isVisible(), "Maya's TV still plays");

    // The same TV can sign in again after a removal.
    await answerCode(tvNoah, phoneNoah, noah.email, 'Authorize');
    await tvNoah.getByText("Who's watching?").waitFor({ timeout: 20_000 });
    pass("Noah's TV signed in again");

    // Signing out at LumoAuth on the phone: the page ends, the TV stays.
    const account = await phoneMaya.context().newPage();
    if (env('BACKCHANNEL_LOGOUT_URI')) {
      await account.goto(`${baseUrl}/logout`);
      await account.getByRole('button', { name: 'Sign out' }).first().click();
      expect(await pageEnds(phoneMaya), 'Sign-out at LumoAuth ended the phone page (back-channel logout)');
      await tvMaya.waitForTimeout((checkSeconds + 2) * 1000);
      expect(await tvMaya.getByText('North Sea Signal').first().isVisible(), "Maya's TV stays signed in");
      await phoneMaya.getByRole('link', { name: 'Sign in with LumoAuth' }).click();
      await signIn(phoneMaya, maya.email);
      await list.waitFor();
    } else {
      info('BACKCHANNEL_LOGOUT_URI is not set: back-channel logout was not tested');
    }

    // "Sign out of all other devices" on a laptop: the phone page and the TV both end.
    const laptop = await openAccount(browser, 'sessions');
    laptop.on('dialog', (dialog) => dialog.accept());
    await laptop.getByRole('button', { name: 'Sign out of all other devices' }).click();
    const confirm = laptop.getByRole('button', { name: 'Confirm' });
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    let started = Date.now();
    await signedOut(tvMaya, 'no longer accepts', checkSeconds + 15);
    pass('"Sign out of all other devices" signed the TV out', since(started));
    if (env('BACKCHANNEL_LOGOUT_URI')) expect(await pageEnds(phoneMaya), '... and ended the phone page');

    // Removing the access of the TV application in the LumoAuth account.
    await answerCode(tvMaya, laptop, maya.email, 'Authorize');
    await tvMaya.getByText("Who's watching?").waitFor({ timeout: 20_000 });
    await laptop.goto(`${baseUrl}/account/consents`);
    await laptop
      .locator('div,section,article,li')
      .filter({ hasText: 'Kinocast Living Room TV' })
      .filter({ has: laptop.getByRole('button', { name: 'Remove access' }) })
      .last()
      .getByRole('button', { name: 'Remove access' })
      .first()
      .click();
    await laptop.getByRole('button', { name: 'Confirm' }).click();
    started = Date.now();
    await signedOut(tvMaya, 'no longer accepts', checkSeconds + 15);
    pass('"Remove access" in the LumoAuth account signed the TV out', since(started));
  } finally {
    await browser.close();
  }
}
