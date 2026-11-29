#!/usr/bin/env node
// Sandbox-only password-spray simulation for Watchfloor.
//
// SAFETY GUARD:
//   This script REFUSES to run unless LUMOAUTH_ORG_ID starts with "sandbox-"
//   OR ALLOW_NON_SANDBOX_TEST=1 is explicitly set in the environment.
//   Never run password spraying against a production organization.
//
// Usage:
//   npm run attack                    # Sends 1 wrong password to each of the 5 spray-test accounts
//   node scripts/attack-sandbox.mjs --dry-run
//   node scripts/attack-sandbox.mjs --rounds 2 --delay-ms 400
import { isConfigured, loadEnv, org, portalUrl, url } from '../seed/admin.mjs';

loadEnv();

const DRY_RUN = process.argv.includes('--dry-run');
const roundsArgIdx = process.argv.indexOf('--rounds');
const ROUNDS = roundsArgIdx !== -1 ? Math.max(1, Math.min(3, Number(process.argv[roundsArgIdx + 1]) || 1)) : 1;
const delayArgIdx = process.argv.indexOf('--delay-ms');
const DELAY_MS = delayArgIdx !== -1 ? Math.max(100, Number(process.argv[delayArgIdx + 1]) || 350) : 350;

const allowNonSandbox = process.env.ALLOW_NON_SANDBOX_TEST === '1';
const domain = (process.env.SPRAY_TARGET_DOMAIN || 'northwind-labs.example').trim();
const targets = Array.from({ length: 5 }, (_, i) => `spray-test-${i + 1}@${domain}`);

const DOCS = {
  threatDetection: 'https://docs.lumoauth.dev/user-guide/security/threat-detection',
  rateLimiting: 'https://docs.lumoauth.dev/user-guide/security/rate-limiting',
  alerting: 'https://docs.lumoauth.dev/integrations/alerting',
};

let stepCounter = 0;
function logStep({ title, state, method, endpoint, status, note, details, docsHref }) {
  stepCounter += 1;
  const icon = state === 'done' ? '[ok]' : state === 'failed' ? '[!!]' : '[..]';
  console.log(`\n${icon} Step ${stepCounter}: ${title}`);
  if (method && endpoint) {
    console.log(`    Request : ${method} ${endpoint}${status !== undefined ? ` -> HTTP ${status}` : ''}`);
  }
  if (note) console.log(`    Note    : ${note}`);
  if (details) console.log(`    Details : ${JSON.stringify(details)}`);
  if (docsHref) console.log(`    Docs    : ${docsHref}`);
}

// ── 1. Configuration and strict sandbox guard ────────────────────────────────
if (!isConfigured(org)) {
  console.error('Missing LUMOAUTH_ORG_ID in .env.');
  console.error(`Set LUMOAUTH_ORG_ID to a sandbox organization slug (for example "sandbox-northwind").`);
  console.error(`Portal: ${portalUrl('onboarding')}`);
  process.exit(1);
}

const isSandboxOrg = org.startsWith('sandbox-');
if (!isSandboxOrg && !allowNonSandbox) {
  logStep({
    title: 'Refused to run against a non-sandbox organization',
    state: 'failed',
    note:
      `LUMOAUTH_ORG_ID="${org}" does not start with "sandbox-". ` +
      'This script sends intentional failed password logins that trigger threat detection blocks and alerts.',
    details: {
      orgId: org,
      requiredPrefix: 'sandbox-',
      overrideEnv: 'ALLOW_NON_SANDBOX_TEST=1',
    },
    docsHref: DOCS.threatDetection,
  });
  console.error(
    '\nRefusing to continue. Switch LUMOAUTH_ORG_ID to a sandbox organization (prefix "sandbox-"), ' +
      'or set ALLOW_NON_SANDBOX_TEST=1 only if you own a dedicated test organization.',
  );
  process.exit(2);
}

const loginEndpoint = `${url}/orgs/${encodeURIComponent(org)}/api/v1/oauth/login/json`;

console.log('Watchfloor — Sandbox Password-Spray Simulation ("How this works" trace)');
console.log(`  Organization : ${org}${isSandboxOrg ? ' (sandbox verified)' : ' (override ALLOW_NON_SANDBOX_TEST=1)'}`);
console.log(`  Endpoint     : POST ${loginEndpoint}`);
console.log(`  Targets      : ${targets.length} seeded accounts (${targets[0]} .. ${targets[targets.length - 1]})`);
console.log(`  Mode         : ${DRY_RUN ? 'DRY RUN (no HTTP requests sent)' : `LIVE (${ROUNDS} round(s), ${DELAY_MS}ms delay)`}`);

logStep({
  title: 'Verified sandbox organization guard',
  state: 'done',
  note: isSandboxOrg
    ? `Organization "${org}" starts with "sandbox-". Proceeding with controlled failed logins against fictional test accounts.`
    : 'ALLOW_NON_SANDBOX_TEST=1 is set explicitly.',
  details: { targets, rounds: ROUNDS, dryRun: DRY_RUN },
  docsHref: DOCS.threatDetection,
});

if (DRY_RUN) {
  logStep({
    title: 'Dry-run preview complete',
    state: 'done',
    method: 'POST',
    endpoint: loginEndpoint,
    note: 'Re-run without --dry-run to submit five failed password attempts and trigger the Password Spraying rule.',
    docsHref: DOCS.threatDetection,
  });
  process.exit(0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const summary = { sent: 0, invalidCredentials: 0, rateLimitedOrBlocked: 0, other: 0 };

for (let round = 1; round <= ROUNDS; round++) {
  for (const email of targets) {
    // Deliberately wrong password; never matches the random 18-byte passwords from seed.mjs.
    const wrongPassword = `WrongSprayAttempt!${round}`;
    let response;
    let body = null;
    try {
      response = await fetch(loginEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'Watchfloor-Sandbox-Spray-Test/1.0',
        },
        body: JSON.stringify({ email, password: wrongPassword }),
      });
      const text = await response.text();
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { raw: text.slice(0, 120) };
      }
    } catch (error) {
      logStep({
        title: `Network error spraying ${email}`,
        state: 'failed',
        method: 'POST',
        endpoint: loginEndpoint,
        note: error instanceof Error ? error.message : String(error),
        docsHref: DOCS.threatDetection,
      });
      process.exit(1);
    }

    summary.sent += 1;
    const retryAfter = response.headers.get('retry-after');

    if (response.status === 401) {
      summary.invalidCredentials += 1;
      logStep({
        title: `Submitted failed password for ${email} (round ${round})`,
        state: 'done',
        method: 'POST',
        endpoint: loginEndpoint,
        status: response.status,
        note: 'LumoAuth rejected the credentials and recorded a login.failed audit event for threat detection.',
        details: { email, status: body?.status ?? 'invalid_credentials' },
        docsHref: DOCS.threatDetection,
      });
    } else if (response.status === 429) {
      summary.rateLimitedOrBlocked += 1;
      logStep({
        title: `Source rate-limited or threat-blocked on ${email}`,
        state: 'done',
        method: 'POST',
        endpoint: loginEndpoint,
        status: response.status,
        note:
          'LumoAuth returned HTTP 429. Both rate limits and threat-detection blocks intentionally return 429 so an attacker cannot tell which control fired.',
        details: { email, status: body?.status ?? 'rate_limited', retryAfter: retryAfter ?? null },
        docsHref: DOCS.rateLimiting,
      });
    } else {
      summary.other += 1;
      logStep({
        title: `Unexpected response for ${email}`,
        state: 'failed',
        method: 'POST',
        endpoint: loginEndpoint,
        status: response.status,
        note: 'Check that password sign-in is enabled and CAPTCHA is disabled on your sandbox organization.',
        details: { email, body },
        docsHref: DOCS.threatDetection,
      });
    }

    await sleep(DELAY_MS);
  }
}

logStep({
  title: 'Spray simulation complete — wait 1 to 2 minutes for the campaign rule',
  state: 'done',
  note:
    'LumoAuth evaluates threat-detection campaign rules once a minute. ' +
    'Watch your Slack/alert channel, the Watchfloor dashboard (http://localhost:3000), and the Threat Detection portal.',
  details: {
    ...summary,
    threatDetectionPortal: portalUrl('security/threat-detection'),
    auditLogsPortal: portalUrl('audit-logs'),
  },
  docsHref: DOCS.alerting,
});
