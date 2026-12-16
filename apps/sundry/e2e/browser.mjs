// The walkthrough of the README in a browser. `walkthrough.mjs` starts it.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline/promises';

const FULL_NAME = 'Rosa Lindqvist';
const PHONE = '+1 555 010 0142';

/** Closes the cookie notice when it covers the page. */
async function closeCookieNotice(page) {
  const necessaryOnly = page.getByRole('button', { name: 'Necessary only' });
  if (await necessaryOnly.count()) await necessaryOnly.first().click();
}

/** Gives the page a passkey device that confirms each request, as Touch ID or Windows Hello does. */
async function addPasskeyDevice(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('WebAuthn.enable');
  await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

/** Signs out on the account page and signs in again with the passkey. Returns at the question of LumoAuth. */
async function signInAgainWithPasskey(page, webUrl, email) {
  await page.goto(`${webUrl}/account`);
  await page.getByRole('button', { name: 'Sign out to trigger next sign-in milestone' }).click();
  await page.waitForURL(`${webUrl}/checkout`);
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByRole('link', { name: 'Use a passkey or password' }).click();
  await page.locator('input[name=email]').first().waitFor();
  await closeCookieNotice(page);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
}

export async function runBrowserWalkthrough({ webUrl, accountSecurityUrl, email, webhooks, log }) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    log('[skip] Browser walkthrough: run `npm install` and `npx playwright install chromium` in this folder first.');
    return;
  }

  const browser = await chromium.launch();
  const open = async () => {
    const context = await browser.newContext();
    context.setDefaultTimeout(20_000);
    return context.newPage();
  };

  try {
    // 1. A guest orders a kettle with an email address and nothing else.
    const page = await open();
    await page.goto(webUrl);
    await page.getByRole('button', { name: 'Add to basket' }).first().click();
    await page.goto(`${webUrl}/checkout`);
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Continue with email' }).click();
    await page.getByRole('button', { name: 'Place order & email sign-in link' }).click();
    await page.getByText('Check your inbox').waitFor();
    log(`[pass] The guest order is placed, and LumoAuth sent a sign-in link to ${email}.`);

    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    const link = (await terminal.question('    Paste the sign-in link from the email: ')).trim();
    terminal.close();

    // 2. The link signs the shopper in, and the order moves to the account.
    await page.goto(link);
    await closeCookieNotice(page);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const consent = page.getByRole('button', { name: 'Authorize', exact: true });
    const confirmation = page.getByRole('heading', { name: /^Order ORD-\w+ is yours$/ });
    await consent.or(confirmation).first().waitFor();
    if (await consent.count()) await consent.click();
    await confirmation.waitFor();
    const orderId = (await confirmation.textContent()).match(/ORD-\w+/)[0];
    log(`[pass] The link signed the shopper in, and order ${orderId} belongs to the new account.`);

    // 3. The refusals: a used link, and a visitor without a session.
    const visitor = await open();
    await visitor.goto(link);
    await visitor.getByText('This sign-in link is invalid or has expired.').waitFor();
    log('[pass] LumoAuth refused the same link a second time.');
    for (const path of ['/api/orders', '/api/profile']) {
      assert.equal((await visitor.request.get(`${webUrl}${path}`)).status(), 401);
    }
    const claim = await visitor.request.post(`${webUrl}/api/orders/claim`, {
      data: { orderId },
      headers: { Origin: new URL(webUrl).origin },
    });
    assert.equal(claim.status(), 401);
    const foreignSite = await page.request.post(`${webUrl}/api/orders/claim`, {
      data: { orderId },
      headers: { Origin: 'https://other-site.example' },
    });
    assert.equal(foreignSite.status(), 403);
    log('[pass] A visitor without a session gets no order, and a request of another site is refused.');

    // 4. A passkey for the next visits.
    const passkeyLink = page.getByRole('link', { name: 'Add a passkey' });
    assert.equal(await passkeyLink.getAttribute('href'), accountSecurityUrl);
    await addPasskeyDevice(page);
    await page.goto(accountSecurityUrl);
    await page.getByRole('button', { name: 'Add a sign-in method' }).first().click();
    await page.getByRole('menuitem', { name: 'Passkey' }).click();
    await page.getByRole('button', { name: 'Create a passkey' }).click();
    // The first passkey comes with recovery codes, on the second of two pages.
    await page.getByRole('heading', { name: 'Save your recovery codes' }).waitFor();
    await page.getByRole('button', { name: 'Continue' }).click();
    const saved = page.locator('input[name=saved]');
    await saved.check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.waitForURL((url) => !url.pathname.includes('recovery-codes'));
    await page.goto(accountSecurityUrl);
    await page.getByRole('heading', { name: /^Two-step verification/ }).first().waitFor();
    assert.equal(await page.getByText('No second step yet').count(), 0);
    log('[pass] The shopper added a passkey on the security page of LumoAuth.');

    // 5. One question on the second sign-in, and one on the third.
    for (const [attribute, label, answer] of [
      ['self_full_name', 'Full name', FULL_NAME],
      ['self_phone_number', 'Phone number', PHONE],
    ]) {
      await signInAgainWithPasskey(page, webUrl, email);
      await page.getByLabel(label).fill(answer);
      await page.getByRole('button', { name: 'Continue' }).first().click();
      await page.waitForURL(`${webUrl}/**`);
      await page.goto(`${webUrl}/account`);
      await page.locator('dl div', { hasText: attribute }).getByText(answer).waitFor();
      log(`[pass] The sign-in with the passkey asked for "${label}", and /account shows ${attribute}.`);
    }

    // 6. Signed webhooks, forwarded as marketing events. LumoAuth sends them from a queue.
    if (!webhooks) {
      log('[skip] Webhooks: set WEBHOOK_URL in .env and run `npm run seed` again.');
      return;
    }
    const signedUp = page.getByRole('listitem').filter({ hasText: 'user.created' });
    for (let i = 0; i < 15 && !(await signedUp.count()); i++) {
      await page.waitForTimeout(2000);
      await page.reload();
      await page.getByRole('heading', { name: 'Upgrade to a passkey' }).waitFor();
    }
    assert.equal(await signedUp.count(), 1, 'the account page shows no user.created event');
    log('[pass] LumoAuth sent signed webhooks, and /account shows the events of this shopper.');
  } finally {
    await browser.close();
  }
}
