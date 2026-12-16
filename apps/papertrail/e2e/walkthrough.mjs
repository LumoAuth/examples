#!/usr/bin/env node
/**
 * Automated end-to-end walkthrough and configuration check for Papertrail.
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check   Validate files, manifest, config, and local /health wiring
 *   node e2e/walkthrough.mjs           Run live Zanzibar, AuthZEN and RBAC checks, and the walkthrough in a browser
 *
 * The browser part needs the running application, Playwright (`npm install` and
 * `npx playwright install chromium`), and the passwords that `npm run seed`
 * printed. It leaves one comment behind. Set HEADED=1 to watch the browser.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, createAdminClient, loadEnvFile } from '../seed/admin.mjs';
import { continueUntil, signIn } from './hosted.mjs';

loadEnvFile();

const checkOnly = process.argv.includes('--check');
const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID?.trim() || '';
const apiKey = process.env.LUMOAUTH_API_KEY?.trim() || '';
const apiUrl = (process.env.API_URL || `http://localhost:${process.env.API_PORT || '8000'}`).replace(/\/+$/, '');
const authorId = process.env.AUTHOR_USER_ID?.trim() || '';
const teammateId = process.env.TEAMMATE_USER_ID?.trim() || '';
const guestId = process.env.GUEST_USER_ID?.trim() || '';
const webUrl = (process.env.WEB_URL || 'http://localhost:5173').replace(/\/+$/, '');
const author = { email: process.env.AUTHOR_EMAIL, password: process.env.AUTHOR_PASSWORD };
const teammate = { email: process.env.TEAMMATE_EMAIL, password: process.env.TEAMMATE_PASSWORD };
const guestEmail = process.env.GUEST_EMAIL;
const designGroupSlug = (process.env.DESIGN_GROUP_SLUG || 'design-team').trim();

let failures = 0;

function pass(label, detail = '') {
  console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail = '') {
  failures += 1;
  console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
}

function info(label, detail = '') {
  console.log(`  [INFO] ${label}${detail ? ` — ${detail}` : ''}`);
}

function logFlowStep(method, url, status, note, docsHref) {
  console.log(`         ${method} ${url} -> ${status}`);
  console.log(`         ${note}`);
  console.log(`         Docs: ${docsHref}`);
}

async function runStaticChecks() {
  console.log('1. Checking project structure and manifests');

  const requiredFiles = [
    'README.md',
    '.env.example',
    'package.json',
    'compose.yaml',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'api/main.py',
    'api/rebac.py',
    'api/store.py',
    'api/requirements.txt',
    'api/Dockerfile',
    'web/package.json',
    'web/src/main.tsx',
    'web/src/App.tsx',
    'web/src/components/ShareDialog.tsx',
    'web/src/components/RelationshipPanel.tsx',
    'web/src/components/HowThisWorks.tsx',
    'web/src/components/ConfigCheck.tsx',
    'e2e/walkthrough.mjs',
    'e2e/hosted.mjs',
  ];

  for (const rel of requiredFiles) {
    if (fs.existsSync(path.join(ROOT_DIR, rel))) {
      pass(`exists: ${rel}`);
    } else {
      fail(`missing: ${rel}`);
    }
  }

  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'app.json'), 'utf8'));
    if (!Array.isArray(manifest.parts) || manifest.parts.length === 0) {
      fail('app.json parts', 'expected at least one part');
    } else {
      pass('app.json schema', `${manifest.parts.length} parts declared`);
      for (const part of manifest.parts) {
        for (const entry of part.files ?? []) {
          const p = typeof entry === 'string' ? entry : entry.path;
          if (!fs.existsSync(path.join(ROOT_DIR, p))) {
            fail(`app.json file missing`, p);
          }
        }
      }
    }
  } catch (err) {
    fail('app.json parse', err instanceof Error ? err.message : String(err));
  }

  console.log('\n2. Checking local API endpoint (optional in --check mode)');
  try {
    const resp = await fetch(`${apiUrl}/health`);
    if (resp.ok) {
      const body = await resp.json();
      pass(`GET ${apiUrl}/health`, `status=${body.status}, configured=${body.configured}`);
    } else {
      info(`GET ${apiUrl}/health answered ${resp.status}`);
    }
  } catch {
    info(`FastAPI server not running at ${apiUrl} (start with \`npm run dev\` for live UI testing)`);
  }
}

async function runLiveWalkthrough() {
  console.log('\n3. Running live LumoAuth Zanzibar, AuthZEN, and group-RBAC walkthrough');

  const missingEnv = [];
  if (!orgId) missingEnv.push('LUMOAUTH_ORG_ID');
  if (!apiKey) missingEnv.push('LUMOAUTH_API_KEY');
  if (!authorId) missingEnv.push('AUTHOR_USER_ID');
  if (!teammateId) missingEnv.push('TEAMMATE_USER_ID');
  if (!guestId) missingEnv.push('GUEST_USER_ID');

  if (missingEnv.length > 0) {
    console.error('\nCannot run live walkthrough — missing values in .env:');
    for (const key of missingEnv) console.error(`  - ${key}`);
    console.error('Run `npm run seed` first, or run `node e2e/walkthrough.mjs --check` for offline validation.');
    process.exit(1);
  }

  const client = createAdminClient({ baseUrl, orgId, apiKey });

  // Step A: Zanzibar checks covering direct ownership, folder/group inheritance,
  // guest document-only share, and private folder isolation.
  const zanzibarCases = [
    {
      label: 'Author Maya owns document:design-tokens',
      object: 'document:design-tokens',
      relation: 'owner',
      subject: `user:${authorId}`,
      expect: true,
    },
    {
      label: 'Author Maya inherits editor from owner on document:design-tokens',
      object: 'document:design-tokens',
      relation: 'editor',
      subject: `user:${authorId}`,
      expect: true,
    },
    {
      label: 'Teammate Liam inherits viewer on document:design-tokens via design-team -> folder:design-specs',
      object: 'document:design-tokens',
      relation: 'viewer',
      subject: `user:${teammateId}`,
      expect: true,
    },
    {
      label: 'Teammate Liam is denied editor on document:design-tokens (read-only folder share)',
      object: 'document:design-tokens',
      relation: 'editor',
      subject: `user:${teammateId}`,
      expect: false,
    },
    {
      label: 'Teammate Liam is denied viewer on private document:q4-launch-plan',
      object: 'document:q4-launch-plan',
      relation: 'viewer',
      subject: `user:${teammateId}`,
      expect: false,
    },
    {
      label: 'Guest Samira holds direct viewer on document:brand-guidelines',
      object: 'document:brand-guidelines',
      relation: 'viewer',
      subject: `user:${guestId}`,
      expect: true,
    },
    {
      label: 'Guest Samira is denied viewer on sibling document:design-tokens',
      object: 'document:design-tokens',
      relation: 'viewer',
      subject: `user:${guestId}`,
      expect: false,
    },
  ];

  // Step 3 of the walkthrough shares the folder of the plan, and step 8 ends the share.
  const launchShare = await client.callAuthz('POST', '/zanzibar/check', {
    object: 'folder:launch-docs',
    relation: 'viewer',
    subject: `group:${designGroupSlug}#member`,
  });
  if (launchShare?.allowed) {
    const plan = zanzibarCases.find((tc) => tc.object === 'document:q4-launch-plan');
    plan.label = 'Teammate Liam can view document:q4-launch-plan, because its folder is shared';
    plan.expect = true;
  }

  for (const tc of zanzibarCases) {
    const res = await client.callAuthz('POST', '/zanzibar/check', {
      object: tc.object,
      relation: tc.relation,
      subject: tc.subject,
    });
    const actual = Boolean(res?.allowed);
    if (actual === tc.expect) {
      pass(tc.label, `allowed=${actual}`);
    } else {
      fail(tc.label, `expected allowed=${tc.expect}, got allowed=${actual}`);
    }
    logFlowStep(
      'POST',
      `${baseUrl}/api/v1/authz/zanzibar/check`,
      200,
      `${tc.object}#${tc.relation}@${tc.subject} -> allowed=${actual}`,
      'https://docs.lumoauth.dev/authorization/zanzibar',
    );
  }

  // Step B: Zanzibar expand on document:design-tokens#viewer and group:design-team#member
  const expandDoc = await client.callAuthz('POST', '/zanzibar/expand', {
    object: 'document:design-tokens',
    relation: 'viewer',
  });
  const collect = (node) => [
    ...(node?.subjects ?? []),
    ...(node?.children ?? []).flatMap(collect),
  ];
  const docLeaves = [...new Set(collect(expandDoc?.tree))];
  if (docLeaves.includes(`group:${designGroupSlug}#member`) && docLeaves.includes(`user:${authorId}`)) {
    pass('Zanzibar expand on document:design-tokens#viewer', `leaves=[${docLeaves.join(', ')}]`);
  } else {
    fail(
      'Zanzibar expand on document:design-tokens#viewer',
      `expected owner and group:${designGroupSlug}#member, got [${docLeaves.join(', ')}]`,
    );
  }
  logFlowStep(
    'POST',
    `${baseUrl}/api/v1/authz/zanzibar/expand`,
    200,
    `Expanded userset tree leaves: ${docLeaves.join(', ') || 'none'}`,
    'https://docs.lumoauth.dev/authorization/zanzibar#expand-who-has-this-relation',
  );

  // Step C: AuthZEN 1.0 boxcarred batch evaluation across all 3 personas
  const batchRes = await client.callAuthz('POST', '/v1/evaluations', {
    action: { name: 'viewer' },
    resource: { type: 'document', id: 'design-tokens' },
    evaluations: [
      { subject: { type: 'user', id: authorId } },
      { subject: { type: 'user', id: teammateId } },
      { subject: { type: 'user', id: guestId } },
    ],
  });
  const decisions = (batchRes?.evaluations ?? []).map((e) => Boolean(e.decision));
  if (decisions[0] === true && decisions[1] === true && decisions[2] === false) {
    pass('AuthZEN 1.0 batch evaluation on document:design-tokens#viewer', `decisions=${JSON.stringify(decisions)}`);
  } else {
    fail('AuthZEN 1.0 batch evaluation on document:design-tokens#viewer', `expected [true,true,false], got ${JSON.stringify(decisions)}`);
  }
  logFlowStep(
    'POST',
    `${baseUrl}/api/v1/authz/v1/evaluations`,
    200,
    `AuthZEN batch decisions for [Maya, Liam, Samira]: ${JSON.stringify(decisions)}`,
    'https://docs.lumoauth.dev/agents/fine-grained-authz',
  );

  // Step D: RBAC group-inherited comment permission check
  const liamComment = await client.callAuthz('POST', '/check', {
    permission: 'papertrail.documents.comment',
    subject: { type: 'user', id: teammateId },
  });
  const samiraComment = await client.callAuthz('POST', '/check', {
    permission: 'papertrail.documents.comment',
    subject: { type: 'user', id: guestId },
  });
  if (liamComment?.allowed === true && samiraComment?.allowed === false) {
    pass('Group RBAC permission papertrail.documents.comment', 'Liam=allowed, Samira=denied');
  } else {
    fail(
      'Group RBAC permission papertrail.documents.comment',
      `Liam=${liamComment?.allowed}, Samira=${samiraComment?.allowed}`,
    );
  }
  logFlowStep(
    'POST',
    `${baseUrl}/api/v1/authz/check`,
    200,
    `papertrail.documents.comment -> Liam=${liamComment?.allowed}, Samira=${samiraComment?.allowed}`,
    'https://docs.lumoauth.dev/authorization/check',
  );

  // Step E: the API refuses requests without a token.
  let running = true;
  try {
    const unauth = await fetch(`${apiUrl}/workspace`);
    if (unauth.status === 401) {
      pass(`FastAPI rejects unauthenticated GET ${apiUrl}/workspace`, 'HTTP 401');
    } else {
      fail(`FastAPI unauthenticated GET ${apiUrl}/workspace`, `expected 401, got ${unauth.status}`);
    }
    // The first start of the web app takes a few seconds.
    for (let attempt = 0; ; attempt++) {
      try {
        await fetch(webUrl);
        break;
      } catch (error) {
        if (attempt === 20) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } catch {
    running = false;
    fail('The application is not running', `start it with \`npm run dev\` (${apiUrl} and ${webUrl})`);
  }
  if (running) await runBrowserWalkthrough(Boolean(launchShare?.allowed));
}

async function runBrowserWalkthrough(launchIsShared) {
  console.log('\n4. Walkthrough in the browser');
  if (!author.password || !teammate.password) {
    fail('AUTHOR_PASSWORD or TEAMMATE_PASSWORD is empty', 'run `npm run seed -- --new-passwords`');
    return;
  }
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    fail('Playwright is not installed', 'run `npm install` and `npx playwright install chromium`');
    return;
  }

  const browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
  const expect = (condition, label, detail) => (condition ? pass(label, detail) : fail(label, detail));

  /** Opens Papertrail in a separate browser profile and signs the person in. */
  async function openAs(person) {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(webUrl);
    await page.getByRole('button', { name: /^Sign in with passkey or password/ }).click();
    await page.waitForURL(/\/login/);
    await signIn(page, person);
    await continueUntil(page, async () =>
      page.url() === `${webUrl}/` && (await page.getByText('Signed in as:').count()) > 0,
    );
    return page;
  }
  const openDocument = async (page, title) => {
    await page.locator('.doc-item-btn', { hasText: title }).click();
    await page.getByRole('heading', { name: title }).waitFor();
  };
  /** Sends one request with the access token of the page, as an attacker could. */
  const callApi = (page, method, route, body) =>
    page.evaluate(
      async ([url, requestMethod, requestBody]) => {
        const stored = Object.values({ ...sessionStorage }).join(' ');
        const token = stored.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)[0];
        const response = await fetch(url, {
          method: requestMethod,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: requestBody ? JSON.stringify(requestBody) : undefined,
        });
        return response.status;
      },
      [`${apiUrl}${route}`, method, body],
    );

  try {
    // Steps 1 and 2: Maya signs in and replays a check for Liam.
    const maya = await openAs(author);
    pass('Maya signed in with PKCE');
    await openDocument(maya, 'Q4 Launch Plan');
    const panel = maya.locator('section[aria-labelledby=relationship-panel-title]');
    await panel.getByText('Inspecting Q4 Launch Plan').waitFor();
    await maya.selectOption('#replay-person-select', teammateId);
    await panel.getByText(launchIsShared ? 'Allowed (viewer)' : 'Denied (viewer)').waitFor();
    pass('The panel replays the check for Liam', launchIsShared ? 'allowed' : 'denied');

    // Step 3: record the share. The tuple itself is added in the portal.
    if (!launchIsShared) {
      const folder = maya.locator('.folder-row', { hasText: 'Q4 Launch' });
      await folder.getByTitle('Share folder').click();
      const dialog = maya.getByRole('dialog');
      await dialog.getByRole('button', { name: /^Record share/ }).click();
      await dialog.getByText('Add tuple in LumoAuth portal').waitFor();
      const tuple = await dialog.locator('.callout-warn code').first().innerText();
      expect(
        tuple === `folder:launch-docs#viewer@group:${designGroupSlug}#member`,
        'The share dialog shows the tuple to add',
        tuple,
      );
      await dialog.getByRole('button', { name: 'Remove' }).click();
      await dialog.getByText('Tuple removed in LumoAuth').waitFor();
      await dialog.getByRole('button', { name: 'Close share dialog' }).click();
    }

    // Steps 4 to 6: Liam reads, is refused an edit, and comments.
    const liam = await openAs(teammate);
    await openDocument(liam, 'Design Tokens v3');
    await liam.getByRole('button', { name: 'Save changes' }).click();
    const refusal = liam.getByText(/^Denied \(403\)/);
    await refusal.waitFor();
    pass('Liam cannot save', await refusal.innerText());
    const note = `Walkthrough note ${Date.now()}`;
    await liam.getByPlaceholder('Add a review note…').fill(note);
    await liam.getByRole('button', { name: 'Post comment' }).click();
    await liam.getByText(note).waitFor();
    pass('Liam posted a comment');
    const path = (await liam.locator('.path-chain').first().innerText()).replace(/\s+/g, ' ');
    expect(
      path.includes(`group:${designGroupSlug}`) && path.includes('folder:design-specs'),
      'The panel draws the path through the group and the folder',
    );
    await liam.getByRole('button', { name: 'Check everyone (viewer)' }).click();
    const rows = liam.locator('.callout', { hasText: /(allow|deny)$/ });
    await rows.nth(2).waitFor();
    const decisions = (await rows.allInnerTexts()).map((row) => row.trim().split(/\s+/).pop());
    expect(decisions.join() === 'allow,allow,deny', 'Check everyone answers for three people', decisions.join());

    const refused = [
      ['POST', '/shares', { object_namespace: 'folder', object_id: 'design-specs', relation: 'viewer', user_namespace: 'user', user_id: guestId }],
      ['DELETE', '/shares/share-design-specs-group'],
      ['POST', '/folders', { name: 'Not allowed' }],
      ['POST', '/documents', { folder_id: 'design-specs', title: 'Not allowed' }],
      ['POST', '/documents/design-tokens/guest-invite', { email: guestEmail }],
      ['GET', '/documents/no-such-document'],
    ];
    for (const [method, route, body] of refused) {
      const status = await callApi(liam, method, route, body);
      expect(status === 403, `${method} ${route} as Liam answers 403`, String(status));
    }

    // Step 7: Maya sends the sign-in link. A person opens it in the mailbox.
    await openDocument(maya, 'Brand Guidelines');
    await maya.locator('article').getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = maya.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Send magic sign-in link' }).click();
    await dialog.getByText(`Magic-link request accepted for ${guestEmail}`).waitFor();
    pass('LumoAuth accepted the sign-in link for the guest', `${guestEmail}; open the email to continue`);
  } finally {
    await browser.close();
  }
}

async function main() {
  console.log(`Papertrail walkthrough (${checkOnly ? '--check mode' : 'live mode'})\n`);
  await runStaticChecks();
  if (!checkOnly) {
    await runLiveWalkthrough();
  }
  console.log('');
  if (failures > 0) {
    console.error(`Walkthrough finished with ${failures} failure(s).`);
    process.exit(1);
  }
  console.log('All Papertrail walkthrough checks passed.');
}

main().catch((err) => {
  console.error('\nWalkthrough failed:', err.message);
  process.exit(1);
});
