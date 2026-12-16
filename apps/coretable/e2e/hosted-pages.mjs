// Playwright helpers for the pages that LumoAuth hosts: sign-in, organization
// choice, and consent. They find each control by its visible name.

/** Closes the cookie notice when it covers the page. */
export async function closeCookieNotice(page) {
  const necessaryOnly = page.getByRole('button', { name: 'Necessary only' });
  if (await necessaryOnly.count()) await necessaryOnly.first().click();
}

/** Enters the email address on the first step of the hosted sign-in page. */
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
 * Continues from LumoAuth to the application. Chooses `organization` when the
 * account belongs to more than one, and approves the consent page, which LumoAuth
 * shows the first time that a person signs in to an application.
 */
export async function returnToApp(page, appUrl, organization) {
  const home = new URL(appUrl);
  const choice = page.getByRole('heading', { name: 'Select an organization' });
  const authorize = page.getByRole('button', { name: 'Authorize', exact: true });
  for (let step = 0; step < 4; step++) {
    const next = await Promise.any([
      page
        .waitForURL((url) => url.origin === home.origin && !url.pathname.startsWith('/api/auth/'), { timeout: 20_000 })
        .then(() => 'app'),
      choice.waitFor({ timeout: 20_000 }).then(() => 'organization'),
      authorize.waitFor({ timeout: 20_000 }).then(() => 'consent'),
    ]).catch(() => null);
    if (next === 'app') return;
    if (next === null) throw new Error(`LumoAuth did not return to ${home.origin}. The browser is at ${page.url()}`);
    const button = next === 'organization' ? page.getByRole('button', { name: organization }).first() : authorize;
    await button.click();
    await button.waitFor({ state: 'detached', timeout: 20_000 }).catch(() => {});
  }
  throw new Error(`LumoAuth did not return to ${home.origin} after four pages.`);
}
