// Answers a waiting request in the portal's approvals inbox, as a person does: signs in,
// opens AI Agents → Approvals, and chooses Approve or Deny on the row.
//
// Optional. It needs Playwright and the sign-in of a person who may approve:
//   npm install --no-save playwright && npx playwright install chromium
//   APPROVER_EMAIL=… APPROVER_PASSWORD=… node e2e/walkthrough.mjs
// Use a test organization. Without these, you answer the requests yourself (--full).

/** Returns { answer, close }, or null when Playwright or the approver's sign-in is missing. */
export async function openInbox({ baseUrl, orgId, email, password }) {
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
  const inbox = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/portal/approvals`;

  await page.goto(`${baseUrl}/orgs/${encodeURIComponent(orgId)}/login`);
  const cookieNotice = page.getByRole('button', { name: 'Necessary only' });
  if (await cookieNotice.count()) await cookieNotice.first().click();
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).first().waitFor();
  if (!(await passwordField.isVisible())) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.waitForURL((url) => !url.pathname.endsWith('/login'));

  return {
    /** Waits for a request whose row contains `text`, then approves or denies it. */
    async answer(decision, text, timeoutMs = 60_000) {
      const row = page.locator('tr', { hasText: text }).first();
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        await page.goto(inbox);
        if (await row.count()) break;
        if (Date.now() > deadline) throw new Error(`No waiting request with "${text}" in ${inbox}`);
        await page.waitForTimeout(1500);
      }
      await row.getByRole('button', { name: /^Actions for/ }).click();
      if (decision === 'deny') {
        await row.getByRole('button', { name: 'Deny', exact: true }).click();
        await page.getByRole('button', { name: 'Deny request' }).click();
      } else {
        await row.getByRole('button', { name: 'Approve', exact: true }).click();
        await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      }
      const outcome = decision === 'deny' ? 'Permission request denied' : 'Permission request approved';
      await page.getByText(outcome).first().waitFor();
    },
    close: () => browser.close(),
  };
}
