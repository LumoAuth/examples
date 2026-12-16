// Runs the walkthrough in the chain view, as a person does: signs the analyst in, allows the
// scopes, presses both buttons, and reads the chain and the refusals from the page.
//
// Optional. It needs Playwright and the sign-in of a test user of your organization:
//   npm install --no-save playwright && npx playwright install chromium
//   ANALYST_EMAIL=… ANALYST_PASSWORD=… npm run test:e2e
import assert from 'node:assert/strict';

/** Returns { token, report, close }, or null when Playwright or the sign-in is missing. */
export async function openChainView({ webUrl, email, password }) {
  if (!email || !password) return null;
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return null;
  }

  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(20_000);
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));

  // The chain view sends the analyst's token to the document service. The API checks reuse it.
  let token = '';
  page.on('request', (request) => {
    if (!request.url().includes('/api/chain-events')) return;
    token = (request.headers().authorization ?? '').replace('Bearer ', '') || token;
  });

  await page.goto(webUrl);
  const runButton = page.getByRole('button', { name: 'Request market report' });
  assert.ok(await runButton.isDisabled(), 'The crew must not run before the sign-in');
  await page.getByRole('button', { name: 'Sign in as analyst' }).click();

  const cookieNotice = page.getByRole('button', { name: 'Necessary only' });
  await page.locator('input[name=email]').first().waitFor();
  if (await cookieNotice.count()) await cookieNotice.first().click();
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).first().waitFor();
  if (!(await passwordField.isVisible())) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();

  // LumoAuth asks for consent once for each user and application.
  const authorize = page.getByRole('button', { name: 'Authorize', exact: true });
  const signedIn = page.getByText('Analyst: ');
  await authorize.or(signedIn).first().waitFor();
  if (await authorize.isVisible()) await authorize.click();
  await signedIn.waitFor();
  while (!token) await page.waitForTimeout(200);

  const chain = page.locator('.card', { hasText: 'Delegation chain' }).first();
  return {
    token: () => token,

    /** Requests a report and returns what the page shows. A model can need some minutes. */
    async requestReport() {
      await page.getByText('No requests recorded yet').waitFor();
      await runButton.click();
      const alert = page.locator('.controls-bar ~ .denial-box');
      const published = page.getByText('Published market report');
      await published.or(alert).first().waitFor({ timeout: 15 * 60_000 });
      if (await alert.isVisible()) assert.fail(`The run failed: ${await alert.innerText()}`);
      await page.getByRole('button', { name: /GET \/api\/documents/ }).last().click();
      await chain.getByText('Hop 3: ').waitFor();
      return chain.innerText();
    },

    /** Asks the writer to read a document and returns the text of the whole page. */
    async askWriterToRead() {
      await page.getByRole('button', { name: 'Ask Writer to read document' }).click();
      const refusal = page.getByText('Document Service refuses').first();
      const alert = page.locator('.controls-bar ~ .denial-box');
      await refusal.or(alert).first().waitFor({ timeout: 60_000 });
      if (await alert.isVisible()) assert.fail(`The test failed: ${await alert.innerText()}`);
      return page.locator('body').innerText();
    },

    async signOut() {
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('button', { name: 'Sign in as analyst' }).waitFor();
      assert.ok(await runButton.isDisabled(), 'The crew must not run after the sign-out');
    },

    async close() {
      await browser.close();
      assert.deepEqual(problems, [], 'The page reported errors');
    },
  };
}
