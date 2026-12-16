// Playwright helpers for the pages that LumoAuth hosts: sign-in, the second factor,
// and consent. They find each control by its visible name.

import { createHmac } from 'node:crypto';

/** The current code of an authenticator app (RFC 6238) for a base32 secret. */
export function totp(secret, at = Date.now()) {
  const bits = [...secret.replace(/[\s=]/g, '').toUpperCase()]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Closes the cookie notice when it covers the page. */
export async function closeCookieNotice(page) {
  const necessaryOnly = page.getByRole('button', { name: 'Necessary only' });
  if (await necessaryOnly.count()) await necessaryOnly.first().click();
}

/** Enters the email address or the username on the first step of the hosted sign-in page. */
export async function submitEmail(page, email) {
  await page.locator('input[name=email]').first().waitFor();
  await closeCookieNotice(page);
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
}

/** Enters the password on the second step. */
export async function submitPassword(page, password) {
  const field = page.locator('input[name=_password]');
  const choice = page.getByRole('button', { name: 'Use password' });
  await field.or(choice).filter({ visible: true }).first().waitFor();
  if (!(await field.isVisible())) await choice.click();
  await field.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
}

/**
 * Continues from LumoAuth to the application: postpones the setup of a second
 * factor, declines the offer of a passkey, and approves the consent page, which
 * LumoAuth shows the first time that a person signs in to an application.
 * `onMfaSetup` can set up the factor instead.
 */
export async function returnToApp(page, appUrl, { onMfaSetup } = {}) {
  const origin = new URL(appUrl).origin;
  const inApp = (url) => url.origin === origin && !/^\/(api\/auth|saml)\//.test(url.pathname);
  const pages = {
    consent: page.getByRole('button', { name: 'Authorize', exact: true }),
    setup: page.getByRole('heading', { name: 'Secure your account' }),
    passkeyOffer: page.getByRole('button', { name: 'Not now', exact: true }),
  };
  for (let step = 0; step < 5; step++) {
    const waits = [page.waitForURL(inApp, { timeout: 20_000 }).then(() => 'app')];
    for (const [name, locator] of Object.entries(pages)) {
      waits.push(locator.waitFor({ timeout: 20_000 }).then(() => name));
    }
    const next = await Promise.any(waits).catch(() => null);
    if (next === 'app') return;
    if (next === null) throw new Error(`LumoAuth did not return to ${origin}. The browser is at ${page.url()}`);
    if (next === 'consent' || next === 'passkeyOffer') await pages[next].click();
    else if (onMfaSetup) await onMfaSetup(page);
    else await page.getByText('Remind me later').click();
    await pages[next].waitFor({ state: 'detached', timeout: 20_000 }).catch(() => {});
  }
  throw new Error(`LumoAuth did not return to ${origin} after five pages.`);
}
