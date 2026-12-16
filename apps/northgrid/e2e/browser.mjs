// The walkthrough of the Northgrid page, driven in a real browser.
// `npm run test:e2e` runs it when Northgrid is up, DEMO_PASSWORD is in `.env`, and
// WIKI_PUBLIC_URL and ERP_PUBLIC_URL name public addresses of the two applications.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ROOT_DIR } from '../seed/admin.mjs';
import { returnToApp, submitEmail, submitPassword, totp } from './hosted-pages.mjs';

const ADA = 'ada.lindholm@northgrid.example.com';
const OMAR = 'omar.hassan@northgrid.example.com';

const leaver = (...args) =>
  execFileSync(process.execPath, [path.join(ROOT_DIR, 'seed', 'leaver.mjs'), ...args], { encoding: 'utf8' });

const signInToErp = (page) => page.getByRole('link', { name: 'Sign in via LumoAuth (SAML 2.0)' });
const erpSession = (page) => page.getByText('Signature verified');

/** Reloads the page until `locator` is there: LumoAuth delivers these messages from a queue. */
async function reloadUntil(page, locator, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
    if (await locator.count()) return;
    await page.waitForTimeout(2000);
    await page.reload();
  }
  throw new Error(`Not on the page after ${seconds} seconds: ${locator}`);
}

async function signInToWiki(page, wikiUrl, login, password, options) {
  await page.goto(wikiUrl);
  await page.getByRole('link', { name: 'Sign in with LumoAuth', exact: true }).click();
  await submitEmail(page, login);
  await submitPassword(page, password);
  await returnToApp(page, wikiUrl, options);
  await page.getByText('Signed in via LumoAuth').waitFor();
}

/** Sets up an authenticator app and returns its key. The page sends the form after the sixth digit. */
async function setUpAuthenticatorApp(page) {
  const next = page.getByRole('button', { name: 'Continue' }).or(page.getByRole('link', { name: 'Continue' }));
  await next.first().click();
  const code = page.locator('input[name=code]');
  await code.waitFor();
  const secret = (await page.locator('code').first().textContent()).trim();
  await code.fill(totp(secret));
  // LumoAuth offers a backup method, and then shows the recovery codes.
  const skip = page.getByRole('button', { name: 'Skip for now' });
  const saved = page.locator('input[name=saved]');
  const codes = page.getByRole('heading', { name: 'Save your recovery codes' });
  await skip.or(codes).first().waitFor();
  if (await skip.count()) await skip.click();
  await codes.waitFor();
  await next.first().click();
  await saved.check();
  await next.first().click();
  // A last page lists the sign-in methods. Its Continue link leads back to the application.
  await page.waitForURL('**/auth/secure-account/done');
  await next.first().click();
  return secret;
}

export async function runBrowserWalkthrough({ wikiUrl, erpUrl, demoPassword, directoryPassword, log }) {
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
    // 1 and 2. OpenID Connect sign-in to the Wiki, with the setup of an authenticator app.
    const ada = await open();
    await signInToWiki(ada, wikiUrl, ADA, demoPassword);
    await ada.getByText('Verified against live JWKS', { exact: true }).waitFor();
    await ada.getByText('Signed current token').waitFor();
    log('[pass] Ada signed in to the Wiki; a key of the published key set verifies her token.');

    // 3. Single sign-on to the ERP: no password.
    const adaErp = await ada.context().newPage();
    await adaErp.goto(erpUrl);
    await adaErp.getByText('Sign in to see the provisioned employees.').waitFor();
    await signInToErp(adaErp).click();
    await erpSession(adaErp).waitFor({ timeout: 10_000 }).catch(() => {
      throw new Error('The ERP got no SAML assertion. Create the SAML application in the Portal first (see README.md).');
    });
    await adaErp.getByRole('cell', { name: 'Email (LDAP mail)' }).waitFor();
    log('[pass] Ada opened the ERP with SAML and typed no password.');

    // A SAML response that this browser did not ask for is refused.
    const forged = await ada.context().request.post(`${erpUrl}/saml/acs`, {
      form: { SAMLResponse: Buffer.from('<a/>').toString('base64') },
    });
    assert.equal(forged.status(), 400);
    log('[pass] The ERP refused a SAML response that nobody asked for.');

    // 4. Single logout that starts in the ERP.
    await adaErp.getByRole('button', { name: 'Sign out (SAML single logout)' }).click();
    await adaErp.getByText('Signed out. LumoAuth ended its session').waitFor();
    await reloadUntil(ada, ada.getByText('Signed out via Back-Channel Logout'));
    log('[pass] Ada signed out in the ERP; LumoAuth sent the Wiki a logout token, and the Wiki ended its session.');

    await signInToErp(adaErp).click();
    await adaErp.locator('input[name=email]').first().waitFor();
    log('[pass] The next SAML sign-in asked for the password again.');

    // 6. The leaver: blocked in LumoAuth, deactivated in the ERP, signed out of the Wiki.
    // The ERP forgets its accounts when it restarts. A block and a rehire send Omar again.
    leaver();
    leaver('--rehire');
    const omar = await open();
    await signInToWiki(omar, wikiUrl, OMAR, demoPassword);
    await reloadUntil(omar, omar.locator('tr', { hasText: OMAR }).getByText('Active', { exact: true }));
    const omarErp = await omar.context().newPage();
    await omarErp.goto(erpUrl);
    await signInToErp(omarErp).click();
    await erpSession(omarErp).waitFor();
    leaver();
    await reloadUntil(omarErp, signInToErp(omarErp));
    await reloadUntil(omar, omar.getByText('Signed out via Back-Channel Logout'));
    log('[pass] Omar was blocked; outbound SCIM ended his ERP session, and a logout token ended his Wiki session.');

    await omar.context().clearCookies();
    await omar.goto(wikiUrl);
    await omar.getByRole('link', { name: 'Sign in with LumoAuth', exact: true }).click();
    await submitEmail(omar, OMAR);
    await submitPassword(omar, demoPassword);
    await omar.locator('[role=alert]').first().waitFor();
    assert.equal(new URL(omar.url()).origin === new URL(wikiUrl).origin, false);
    log('[pass] LumoAuth refused the next sign-in of Omar.');

    const adaAgain = await open();
    await signInToWiki(adaAgain, wikiUrl, ADA, demoPassword);
    await adaAgain.locator('tr', { hasText: OMAR }).getByText('Deactivated (Leaver)').waitFor();
    log('[pass] Ada sees Omar as deactivated.');
    leaver('--rehire');
    await reloadUntil(adaAgain, adaAgain.locator('tr', { hasText: OMAR }).getByText('Active', { exact: true }));
    log('[pass] The rehire made the ERP account of Omar active again.');

    // 1. The directory: Tessa has an account only in OpenLDAP.
    const tessa = await open();
    await tessa.goto(wikiUrl);
    await tessa.getByRole('link', { name: 'Sign in with LumoAuth', exact: true }).click();
    const usernames = tessa.getByText('Email or username');
    await tessa.locator('input[name=email]').first().waitFor();
    if (!(await usernames.count())) {
      log('[skip] Directory sign-in: LumoAuth has no LDAP directory. Add it in the Portal (see README.md).');
      return;
    }
    await submitEmail(tessa, 'tessa');
    await submitPassword(tessa, `${directoryPassword}-wrong`);
    await tessa.locator('[role=alert]').first().waitFor();
    log('[pass] LumoAuth refused a wrong directory password.');

    const tessaAgain = await open();
    await tessaAgain.goto(wikiUrl);
    await tessaAgain.getByRole('link', { name: 'Sign in with LumoAuth', exact: true }).click();
    await submitEmail(tessaAgain, 'tessa');
    await submitPassword(tessaAgain, directoryPassword);
    const challenge = tessaAgain.getByText('Open your authenticator app and enter the 6-digit code.');
    const setup = tessaAgain.getByRole('heading', { name: 'Secure your account' });
    await challenge.or(setup).first().waitFor();
    if (await challenge.count()) {
      log('[pass] LumoAuth accepted the directory password of Tessa and asked for her second factor.');
      log('[skip] Setup of the authenticator app: Tessa did it in an earlier run.');
      return;
    }

    let secret;
    await returnToApp(tessaAgain, wikiUrl, {
      onMfaSetup: async (page) => {
        secret = await setUpAuthenticatorApp(page);
      },
    });
    await tessaAgain.getByText('tessa.brooks@northgrid.example.com').first().waitFor();
    log('[pass] Tessa signed in with the directory password, and LumoAuth created her account.');
    log('[pass] Tessa set up an authenticator app.');

    const tessaOtherDevice = await open();
    await tessaOtherDevice.goto(wikiUrl);
    await tessaOtherDevice.getByRole('link', { name: 'Sign in with LumoAuth', exact: true }).click();
    await submitEmail(tessaOtherDevice, 'tessa');
    await submitPassword(tessaOtherDevice, directoryPassword);
    // LumoAuth accepts each code once, so wait for the next one.
    await tessaOtherDevice.waitForTimeout(31_000);
    await tessaOtherDevice.locator('input[autocomplete=one-time-code]').first().fill(totp(secret));
    await returnToApp(tessaOtherDevice, wikiUrl);
    await tessaOtherDevice.getByText('tessa.brooks@northgrid.example.com').first().waitFor();
    log('[pass] The next sign-in asked for the code of the app.');
  } finally {
    await browser.close();
  }
}
