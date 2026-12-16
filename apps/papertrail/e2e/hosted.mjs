// Drives the hosted LumoAuth pages (sign-in and consent) with Playwright.
// Only the walkthrough test uses this file.

/** Signs a person in with a password, on the sign-in page that is open. */
export async function signIn(page, { email, password }) {
  const cookies = page.getByRole('button', { name: 'Necessary only' });
  await page.locator('input[name=email]').first().fill(email);
  if (await cookies.count()) await cookies.first().click();
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const field = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await field.or(usePassword).first().waitFor();
  if (!(await field.isVisible())) await usePassword.click();
  await field.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
}

/** Accepts the consent page and skips offers, until `done()` is true. */
export async function continueUntil(page, done) {
  for (let round = 0; round < 60; round++) {
    if (await done()) return;
    const next = page.getByRole('button', { name: /^(Authorize|Not now|Skip for now)$/ });
    if (await next.count()) await next.first().click().catch(() => {});
    await page.waitForTimeout(500);
  }
  throw new Error(
    `The browser stopped at ${page.url().split('?')[0]}. ` +
      'A person who added a passkey or another second factor cannot run this test.',
  );
}
