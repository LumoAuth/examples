#!/usr/bin/env node
// Checks Carepoint.
//
//   npm run test:e2e:check   Files and settings, without an organization
//   npm run test:e2e         The walkthrough of the README in a browser
//
// The second command needs `npm run dev`, the values of `npm run seed`, and
// ADMIN_EMAIL and ADMIN_PASSWORD in .env. Set HEADED=1 to watch the browser.
// The first run adds an authenticator app to Elena and prints its key. Put the
// key into .env for the next runs. The test also erases the record of Sofia. The
// records live in memory, so restart `npm run dev` before another run.

import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, list, loadDotEnv, org, requireAdminConfig } from '../seed/admin.mjs';
import { HostedPages } from './hosted.mjs';

loadDotEnv();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiUrl = (process.env.RECORDS_API_URL || 'http://localhost:8000').replace(/\/+$/, '');
const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
let failures = 0;

function check(condition, label, detail = '') {
  if (!condition) failures++;
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail === '' ? '' : ` (${detail})`}`);
}

function checkFiles() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  const files = [
    'README.md',
    app.envFile,
    app.compose,
    app.seed.file,
    app.e2e.file,
    ...app.parts.flatMap((part) => part.files.map((file) => file.path)),
  ];
  const missing = files.filter((file) => !fs.existsSync(path.join(ROOT, file)));
  check(missing.length === 0, `${files.length} files of app.json exist`, missing.join(', '));
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  const unknown = app.env
    .map((item) => (typeof item === 'string' ? item : item.name))
    .filter((name) => !new RegExp(`^${name}=`, 'm').test(example));
  check(unknown.length === 0, 'The settings of app.json are in .env.example', unknown.join(', '));
}

async function checkRefusalsWithoutSession() {
  const unauthenticated = await Promise.all([
    fetch(`${apiUrl}/api/records`),
    fetch(`${apiUrl}/api/records/pat-1001`),
    fetch(`${apiUrl}/api/privacy/audit`),
    fetch(`${appUrl}/api/records`),
    fetch(`${appUrl}/api/privacy`),
  ]);
  const statuses = unauthenticated.map((response) => response.status);
  check(
    statuses.every((status) => status === 401),
    'The API and the portal refuse requests without a session',
    statuses,
  );

  const send = async (secret, age = 0, id = randomUUID()) => {
    const raw = JSON.stringify({ event: 'webhook.test', data: {} });
    const time = Math.floor(Date.now() / 1000) - age;
    const mac = createHmac('sha256', secret).update(`${time}.${id}.${raw}`).digest('hex');
    const response = await fetch(`${appUrl}/api/webhooks/break-glass`, {
      method: 'POST',
      headers: { 'X-LumoAuth-Signature': `kid=test,t=${time},id=${id},v1=${mac}` },
      body: raw,
    });
    return [response.status, (await response.json()).duplicate === true];
  };
  const secret = process.env.BREAK_GLASS_WEBHOOK_SECRET;
  const id = randomUUID();
  const answers = [
    await send('wrong'),
    await send(secret, 900),
    await send(secret, 0, id),
    await send(secret, 0, id),
  ];
  check(
    JSON.stringify(answers) === '[[401,false],[401,false],[200,false],[200,true]]',
    'The webhook refuses a wrong and an old signature, and takes a delivery once',
    JSON.stringify(answers),
  );
}

async function walkthrough() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
  const inApp = new RegExp(`^${appUrl.replace(/[.]/g, '\\.')}/(?!api/auth)`);

  /** Opens the portal in a separate browser profile and signs the person in. */
  async function openAs(email, password, totpKey) {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(20_000);
    const hosted = new HostedPages(page, { email, password, totpKey });
    await page.goto(appUrl);
    await page.getByRole('link', { name: 'Sign in with LumoAuth' }).click();
    await page.waitForURL(/\/login/);
    await hosted.continueTo(inApp);
    await page.getByRole('heading', { name: 'Your attributes' }).waitFor();
    return { page, hosted };
  }
  const pill = (page, id) =>
    page.locator(`[data-record=${id}]`).getByText(/^(Allowed|Denied|Override active)$/);
  const decisions = async (page) => {
    await pill(page, 'pat-1001').waitFor();
    return Promise.all(
      ['pat-1001', 'pat-1002', 'pat-2001'].map((id) => pill(page, id).innerText()),
    );
  };
  const expectDecisions = async (page, expected, label) => {
    const actual = await decisions(page);
    check(String(actual) === String(expected), label, actual);
  };
  /** Sends a request from a page of the portal and returns the status. */
  const request = (page, method, route, body) =>
    page.evaluate(
      async ([m, url, data]) =>
        (
          await fetch(url, {
            method: m,
            headers: { 'Content-Type': 'application/json' },
            body: data && JSON.stringify(data),
          })
        ).status,
      [method, route, body],
    );

  let createdPolicy;
  try {
    console.log('\n1. The administrator stores the attributes');
    const admin = await openAs(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
    await expectDecisions(
      admin.page,
      ['Denied', 'Denied', 'Denied'],
      'The administrator reads no record',
    );
    await admin.page.getByRole('link', { name: 'Staff roster', exact: true }).click();
    await admin.page.getByRole('link', { name: 'Sign in for roster changes' }).click();
    await admin.hosted.continueTo(/\/roster\?elevated=roster/);
    await admin.page.getByRole('button', { name: 'Store attributes in LumoAuth' }).click();
    await admin.page.getByRole('status').getByText('LumoAuth stored the attributes').waitFor();
    check(true, 'LumoAuth stored the attributes');

    console.log('\n2. Elena reads and writes during her shift');
    const elena = await openAs(
      'elena.rossi@northwind-health.example.com',
      process.env.CLINICIAN_ELENA_PASSWORD,
      process.env.CLINICIAN_ELENA_TOTP_KEY,
    );
    await expectDecisions(
      elena.page,
      ['Allowed', 'Denied', 'Denied'],
      'Elena reads only the record of her team',
    );
    const hidden = await elena.page.locator('main').innerText();
    check(!/Henrik|Amara/.test(hidden), 'The names of the other patients are hidden');
    await elena.page.getByLabel('View from outside the hospital').check();
    await elena.page.getByText('Network: external').waitFor();
    await elena.page
      .locator('[data-record=pat-1001]')
      .getByText('Denied', { exact: true })
      .waitFor();
    check(true, 'From outside the hospital, LumoAuth denies the same record');
    await elena.page.getByLabel('View from outside the hospital').uncheck();
    await elena.page
      .locator('[data-record=pat-1001]')
      .getByText('Allowed', { exact: true })
      .waitFor();
    await elena.page
      .locator('[data-record=pat-1001]')
      .getByRole('link', { name: 'Open record' })
      .click();
    await elena.page.getByRole('heading', { name: 'Sofia Lindqvist' }).waitFor();
    const note = `Walkthrough note ${Date.now()}`;
    await elena.page.locator('textarea').first().fill(note);
    await elena.page.getByRole('button', { name: 'Save progress note' }).click();
    await elena.page.getByText(/^Progress note saved/).waitFor();
    check(true, 'Elena saved a progress note');

    console.log('\n3. Her shift ends');
    await admin.page
      .locator('[data-person=elena]')
      .getByRole('button', { name: 'End shift' })
      .click();
    await admin.page.getByText('Dr. Elena Rossi is now off shift').waitFor();
    await elena.page.reload();
    await elena.page
      .getByRole('heading', { name: 'LumoAuth refuses access to this record' })
      .waitFor();
    const refusal = await elena.page.locator('main').innerText();
    check(
      refusal.includes('user.on_shift') && !refusal.includes('Sofia'),
      'The refusal names user.on_shift and no patient',
    );

    console.log('\n4. Elena overrides the refusal');
    await elena.page.getByRole('button', { name: /^Break glass/ }).click();
    const reason = 'Acute arrhythmia in the emergency room, checking the anticoagulation dose.';
    await elena.page.locator('#bg-reason').fill(reason);
    await elena.page.getByRole('button', { name: 'Start the override' }).click();
    // An account with a second factor already used it at the sign-in of this test.
    const active = elena.page.getByText('Your override is active');
    const challenge = elena.page.getByText('insufficient_user_authentication').first();
    await active.or(challenge).first().waitFor();
    if (process.env.CLINICIAN_ELENA_TOTP_KEY) {
      check(await active.isVisible(), 'The second factor of the sign-in is recent enough');
    } else {
      check(await challenge.isVisible(), 'The Records API asks for a second factor (RFC 9470)');
      await elena.page.getByRole('button', { name: 'Verify second factor with LumoAuth' }).click();
      await elena.hosted.continueTo(/\/records\/pat-1001\?elevated=break_glass/);
      await elena.page.locator('#bg-reason').fill(reason);
      await elena.page.getByRole('button', { name: 'Start the override' }).click();
    }
    await active.waitFor();
    check(true, 'Elena reads the record for one hour');
    if (!process.env.CLINICIAN_ELENA_TOTP_KEY) {
      console.log(`      For the next run: CLINICIAN_ELENA_TOTP_KEY=${elena.hosted.totpKey}`);
    }
    await elena.page.locator('textarea').first().fill('This must fail');
    await elena.page.getByRole('button', { name: 'Save progress note' }).click();
    await elena.page.getByText('LumoAuth refuses the action "write"').first().waitFor();
    check(true, 'The override does not allow writing');
    check(
      (await request(elena.page, 'GET', '/api/records/pat-2001')) === 403,
      'The override opens no other record',
    );
    check(
      (await request(elena.page, 'POST', '/api/records/pat-1002/break-glass', { reason })) === 403,
      'A record on legal hold stays closed',
    );

    console.log('\n5. Other people');
    const marcus = await openAs(
      'marcus.cole@northwind-health.example.com',
      process.env.CLINICIAN_MARCUS_PASSWORD,
    );
    await expectDecisions(marcus.page, ['Denied', 'Denied', 'Denied'], 'Marcus is off shift');
    await marcus.page
      .locator('[data-record=pat-2001]')
      .getByRole('link', { name: 'Open record' })
      .click();
    await marcus.page.getByText('You cannot override this refusal').waitFor();
    check(true, 'Marcus may not override');
    await admin.page
      .locator('[data-person=marcus]')
      .getByRole('button', { name: 'Start shift' })
      .click();
    await admin.page.getByText('Dr. Marcus Cole is now on shift').waitFor();
    await marcus.page.reload();
    await marcus.page.getByRole('heading', { name: 'Amara Osei' }).waitFor();
    check(true, 'On shift, Marcus reads the record of his team');
    const sofia = await openAs('sofia.lindqvist@example.com', process.env.PATIENT_SOFIA_PASSWORD);
    await expectDecisions(
      sofia.page,
      ['Denied', 'Denied', 'Denied'],
      'A patient reads no record in the clinical portal',
    );
    for (const [name, page] of [
      ['Elena', elena.page],
      ['Marcus', marcus.page],
      ['Sofia', sofia.page],
    ]) {
      const statuses = [
        await request(page, 'GET', '/api/privacy'),
        await request(page, 'POST', '/api/privacy', {
          action: 'gdpr_export',
          patient_id: 'pat-2001',
        }),
        await request(page, 'POST', '/api/privacy', {
          action: 'gdpr_erase',
          patient_id: 'pat-2001',
          reason: 'not allowed',
        }),
        await request(page, 'POST', '/api/privacy', {
          action: 'propose_policy',
          prompt: 'Allow oncology to read records',
        }),
        await request(page, 'POST', '/api/roster', { person: 'elena', on_shift: true }),
        await request(page, 'POST', '/api/roster', {}),
      ];
      check(
        statuses.every((status) => status === 403),
        `${name} cannot use the console or the roster`,
        statuses,
      );
    }

    console.log('\n6. The privacy officer');
    const { page: priya } = await openAs(
      'priya.nair@northwind-health.example.com',
      process.env.PRIVACY_OFFICER_PASSWORD,
    );
    await expectDecisions(priya, ['Denied', 'Denied', 'Denied'], 'Priya reads no clinical record');
    await priya.getByRole('link', { name: 'Privacy console', exact: true }).click();
    await priya.getByRole('cell', { name: reason }).first().waitFor();
    await priya.getByText('Alert delivered').first().waitFor();
    await priya.getByText('carepoint.break_glass.granted').first().waitFor();
    check(true, 'The console shows the override and its signed alert');
    await priya.locator('textarea').fill('Allow everyone to read all records');
    await priya.getByRole('button', { name: 'Write a draft' }).click();
    await priya.getByRole('alert').getByText('Name a department').waitFor();
    check(true, 'A sentence without a known team gives no draft');
    await priya
      .locator('textarea')
      .fill(
        'Allow neurology clinicians on shift on the hospital network to read neurology patient records between 07:00 and 19:00',
      );
    await priya.getByRole('button', { name: 'Write a draft' }).click();
    await priya.getByRole('button', { name: 'Apply policy in LumoAuth' }).click();
    await priya.getByText(/^Applied policy/).waitFor();
    const policies = await list('/abac/policies');
    createdPolicy = policies.find((policy) => policy.name.startsWith('Allow Neurology'));
    check(Boolean(createdPolicy), 'LumoAuth has the new policy');
    const row = (id) => priya.getByRole('row', { name: new RegExp(id) });
    await row('pat-1001')
      .getByRole('button', { name: /^Export/ })
      .click();
    const exported = await priya.locator('pre', { hasText: 'emergency_access_log' }).innerText();
    const bundle = JSON.parse(exported);
    check(
      bundle.lumoauth_identity.account_status === 'active' &&
        bundle.lumoauth_identity.audit_log_entries.length > 0,
      'The export holds the record, the overrides, the account and the audit entries',
      `${bundle.emergency_access_log.length} override, ${bundle.lumoauth_identity.audit_log_entries.length} audit entries`,
    );
    await row('pat-1002')
      .getByRole('button', { name: /^Erase/ })
      .click();
    await priya.getByRole('alert').getByText('legal hold').waitFor();
    check(true, 'A record on legal hold cannot be erased');
    await row('pat-1001')
      .getByRole('button', { name: /^Erase/ })
      .click();
    await priya.getByText('Clinical PII anonymized').waitFor();
    check(
      !(await priya.locator('table', { hasText: 'pat-1002' }).innerText()).includes('Sofia'),
      'The record of Sofia is anonymous',
    );

    console.log('\n7. Tokens and sign-out');
    const scripts = await elena.page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage, cookie: document.cookie }),
    );
    const answer = await elena.page.evaluate(async () => (await fetch('/api/records')).text());
    check(!/eyJ[\w-]+\.eyJ/.test(scripts + answer), 'No token reaches the browser');
    await elena.page.goto(appUrl);
    await elena.page.getByRole('link', { name: 'Sign out' }).click();
    await elena.page.getByRole('link', { name: 'Sign in with LumoAuth' }).waitFor();
    check(
      (await request(elena.page, 'GET', '/api/records/pat-1001')) === 401,
      'After sign-out the session is over',
    );
  } finally {
    if (createdPolicy) await call('DELETE', `/abac/policies/${createdPolicy.id}`);
    await browser.close();
  }
}

checkFiles();
if (!process.argv.includes('--check')) {
  requireAdminConfig();
  const needed = [
    'ADMIN_EMAIL',
    'ADMIN_PASSWORD',
    'CLINICIAN_ELENA_PASSWORD',
    'CLINICIAN_MARCUS_PASSWORD',
    'PRIVACY_OFFICER_PASSWORD',
    'PATIENT_SOFIA_PASSWORD',
    'BREAK_GLASS_WEBHOOK_SECRET',
  ].filter((name) => !process.env[name]);
  if (needed.length) {
    check(false, 'Settings are missing in .env', needed.join(', '));
  } else {
    console.log(`Organization: ${org}`);
    try {
      await checkRefusalsWithoutSession();
      await walkthrough();
    } catch (error) {
      const offline = error.cause?.code === 'ECONNREFUSED';
      check(
        false,
        offline ? 'The application is not running. Start it with `npm run dev`.' : error.message,
      );
    }
  }
}
console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
