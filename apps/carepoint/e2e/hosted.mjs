// Drives the hosted LumoAuth pages (sign-in, consent, second factor) with Playwright.
// Only the walkthrough test uses this file.

import { createHmac } from 'node:crypto';

/** The 6-digit code of an authenticator app (RFC 6238, SHA-1, 30 seconds). */
function totp(secret, now = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const hash = createHmac('sha1', key).update(counter).digest();
  const value = hash.readUInt32BE(hash[19] & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

export class HostedPages {
  #secret = '';
  #lastStep = 0;

  /** `totpKey` is the key of an authenticator app that the person already has. */
  constructor(page, { email, password, totpKey = '' }) {
    this.page = page;
    this.#secret = totpKey;
    this.email = email;
    this.password = password;
  }

  get totpKey() {
    return this.#secret;
  }

  async #press(name) {
    const { page } = this;
    await page.getByRole('button', { name }).or(page.getByRole('link', { name })).first().click();
  }

  async signIn() {
    const { page } = this;
    const cookies = page.getByRole('button', { name: 'Necessary only' });
    await page.locator('input[name=email]').first().fill(this.email);
    if (await cookies.count()) await cookies.first().click();
    await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
    const password = page.locator('input[name=_password]');
    const usePassword = page.getByRole('button', { name: 'Use password' });
    await password.or(usePassword).first().waitFor();
    if (!(await password.isVisible())) await usePassword.click();
    await password.fill(this.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  }

  /** Adds an authenticator app on "Secure your account". */
  async enrollAuthenticator() {
    const { page } = this;
    await page.getByText('Use an authenticator app').first().waitFor();
    await this.#press(/^Continue$/);
    await page.getByText("Can't scan?").click();
    const key = page.getByText(/^([A-Z2-7]{4} ?){8}$/).first();
    await key.waitFor();
    this.#secret = (await key.innerText()).replace(/\s/g, '');
    await this.enterCode();
  }

  /** Types the current code. LumoAuth accepts each code once, so wait for a new one. */
  async enterCode() {
    while (Math.floor(Date.now() / 30_000) <= this.#lastStep) {
      await this.page.waitForTimeout(500);
    }
    this.#lastStep = Math.floor(Date.now() / 30_000);
    const before = this.page.url();
    await this.page.locator('input[name=code], input[inputmode=numeric]').first().click();
    await this.page.keyboard.type(totp(this.#secret));
    // The page sends the sixth digit by itself.
    await this.page
      .waitForURL((address) => address.href !== before, { timeout: 8_000 })
      .catch(() => {});
  }

  /**
   * Answers every page that LumoAuth shows until the browser reaches `target`:
   * second factor, offers of another method, and consent.
   */
  async continueTo(target) {
    const { page } = this;
    const matches = () => target.test(page.url());
    for (let round = 0; round < 60; round++) {
      if (matches()) return;
      const offer = page
        .getByRole('button', { name: /^(Not now|Skip for now)$/ })
        .or(page.getByRole('link', { name: /^(Not now|Skip for now)$/ }));
      const authorize = page.getByRole('button', { name: 'Authorize', exact: true });
      const password = page.locator('input[name=email]:visible, input[name=_password]:visible');
      const code = page.locator('input[name=code]:visible, input[inputmode=numeric]:visible');
      if (await offer.count())
        await offer
          .first()
          .click()
          .catch(() => {});
      else if (/\/secure-account\/(recovery-codes|done)/.test(page.url())) {
        const saved = page.getByText("I've saved these codes");
        if (await saved.count()) await saved.click().catch(() => {});
        await this.#press(/^Continue$/).catch(() => {});
      } else if (await authorize.count()) await authorize.click().catch(() => {});
      else if (await page.getByText('Use an authenticator app').count())
        await this.enrollAuthenticator();
      else if ((await code.count()) && this.#secret) await this.enterCode();
      else if (await password.count()) await this.signIn();
      await page.waitForTimeout(500);
      await page.waitForLoadState('domcontentloaded').catch(() => {});
    }
    throw new Error(`The browser did not reach ${target}; it is at ${page.url().split('?')[0]}`);
  }
}
