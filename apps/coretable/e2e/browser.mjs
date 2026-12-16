// The walkthrough of the Coretable page, driven in a real browser.
// `npm run test:e2e` runs it when Coretable is up and DEMO_PASSWORD is in `.env`.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ROOT_DIR } from '../seed/admin.mjs';
import { returnToApp, submitEmail, submitPassword } from './hosted-pages.mjs';

const MAYA = 'maya.chen@northwind-studio.test';
const LIAM = 'liam.patel@northwind-studio.test';
const JORDAN = 'jordan.lee@acme.test';

function scim(mode) {
  execFileSync(process.execPath, [path.join(ROOT_DIR, 'mock-idp', 'scim-sync.mjs'), mode], { stdio: 'pipe' });
}

async function openBoard(page) {
  await page.getByText('Active customer organization', { exact: true }).waitFor();
}

async function signIn(page, webUrl, email, password, organization) {
  await page.goto(webUrl);
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await submitEmail(page, email);
  await submitPassword(page, password);
  await returnToApp(page, webUrl, organization);
  await openBoard(page);
}

export async function runBrowserWalkthrough({ admin, webUrl, demoPassword, log }) {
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
    // 1 and 2. Password sign-in, the claims, the isolation check, the organization switch.
    const maya = await open();
    await signIn(maya, webUrl, MAYA, demoPassword, 'Northwind Studio');
    await maya.getByText('org_slug=northwind-studio and org_role=admin').waitFor();
    log('[pass] Maya signed in with a password; the token carries northwind-studio and admin.');

    await maya.getByRole('button', { name: 'Test cross-org isolation' }).click();
    await maya.getByText('returned HTTP 403 (not_your_organization)').waitFor();
    log('[pass] The API refused the projects of Acme with 403 not_your_organization.');

    // 5. The Customer Admin Portal: an administrator invites a colleague.
    const invitee = `new.colleague+${Date.now()}@northwind-studio.test`;
    const [portal] = await Promise.all([
      maya.context().waitForEvent('page'),
      maya.getByRole('link', { name: /Open Customer Admin Portal/ }).click(),
    ]);
    await portal.getByRole('link', { name: 'Invitations', exact: true }).first().click();
    await portal.locator('input[type=email]:visible').fill(invitee);
    await portal.getByRole('button', { name: 'Send invitation' }).click();
    await portal.getByRole('cell', { name: invitee, exact: true }).waitFor();
    await portal.close();
    const invitations = await admin.list('/admin/organizations/northwind-studio/invitations?status=pending');
    const sent = invitations.find((item) => item.email === invitee);
    assert.ok(sent, 'The invitation is not in the Admin API.');
    await admin.call('DELETE', `/admin/organizations/northwind-studio/invitations/${sent.id}`);
    log('[pass] Maya invited a colleague in the Customer Admin Portal (the test revoked the invitation).');

    await maya.locator('.org-trigger').click();
    await maya.getByRole('menuitem', { name: /Acme/ }).first().click();
    await maya.getByText('org_slug=acme and org_role=editor').waitFor();
    await maya.getByRole('button', { name: 'Delete', exact: true }).first().click();
    await maya.getByText('role_not_allowed').first().waitFor();
    log('[pass] Maya switched to Acme, where she is an editor; the API refused a delete with 403 role_not_allowed.');

    // A viewer cannot create a project.
    const liam = await open();
    await signIn(liam, webUrl, LIAM, demoPassword, 'Northwind Studio');
    await liam.getByLabel('New project title').fill('Not allowed');
    await liam.getByRole('button', { name: 'Add project' }).click();
    await liam.getByText('role_not_allowed').first().waitFor();
    log('[pass] Liam is a viewer; the API refused a new project with 403 role_not_allowed.');

    // The public sign-up form must not hand out an existing customer.
    const stranger = await open();
    await stranger.goto(webUrl);
    await stranger.getByLabel('Company name').fill('Acme');
    await stranger.getByLabel('First administrator email').fill('stranger@example.com');
    await stranger.getByRole('button', { name: 'Create organization and invite admin' }).click();
    await stranger.getByText('exists already').waitFor();
    log('[pass] Sign-up refused the name of an existing customer.');

    // 3, 4 and 6. SAML sign-in, SCIM provisioning, and offboarding.
    const jordan = await open();
    if (process.env.SCIM_TOKEN) {
      const users = await admin.list(`/admin/users?search=${encodeURIComponent(JORDAN)}`);
      if (users.some((user) => user.email === JORDAN)) scim('--reactivate');
    }
    await jordan.goto(webUrl);
    await jordan.getByLabel('Work email').fill(JORDAN);
    await jordan.getByRole('button', { name: 'Continue with email' }).click();
    await submitEmail(jordan, JORDAN);
    const username = jordan.locator('input[name=username]');
    const routed = await username.waitFor({ timeout: 8_000 }).then(() => true, () => false);
    if (!routed) {
      log('[skip] SAML sign-in: LumoAuth did not send acme.test to the sample identity provider.');
      log('       Start it with `docker compose up -d saml-idp` and add the connection in the Portal (see README.md).');
      return;
    }
    await username.fill('jordan');
    await jordan.locator('input[name=password]').fill('password');
    await jordan.locator('[type=submit]').first().click();
    await returnToApp(jordan, webUrl);
    log('[pass] Jordan signed in through the SAML identity provider.');

    if (!process.env.SCIM_TOKEN) {
      log('[skip] SCIM provisioning: SCIM_TOKEN is not in .env.');
      return;
    }
    scim('--provision');
    // LumoAuth ends the browser session of a person whose roles change. The sample
    // identity provider still knows Jordan, so this sign-in asks for no password.
    await jordan.goto(new URL('/api/auth/login?organization=acme&return_to=/', webUrl).href);
    const email = jordan.locator('input[name=email]').first();
    const board = jordan.getByText('org_slug=acme and org_role=editor');
    await email.or(board).first().waitFor();
    if (await email.isVisible()) {
      await submitEmail(jordan, JORDAN);
      await returnToApp(jordan, webUrl, 'Acme');
    }
    await board.waitFor();
    log('[pass] SCIM gave Jordan the Editor role, and the script added him to Acme as editor.');

    scim('--deactivate');
    await jordan.getByRole('button', { name: 'Refresh session' }).click();
    await jordan.getByText('session_ended').first().waitFor();
    log('[pass] SCIM set active to false; the next request ended with 401 session_ended.');
    scim('--reactivate');
  } finally {
    await browser.close();
  }
}
