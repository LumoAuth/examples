// Sandbox-only abuse simulation for Sundry.
//
// Demonstrates how LumoAuth protects Sundry against automated link-request
// scripts:
//   Phase 1 — Sends unverified POST /orgs/{orgId}/api/v1/oauth/magic-link
//             requests without a `captcha_token` to show `400 captcha_required`
//             when CAPTCHA is turned on for the `magic_link` placement.
//   Phase 2 — Sends a rapid burst to POST /orgs/{orgId}/api/v1/oauth/check-email
//             to trigger `429 rate_limited` and demonstrates `Retry-After`
//             backoff.
//
// Safety guard: refuses to send live requests unless SANDBOX_ABUSE_OK=1 is set.
// Use `--dry-run` to inspect the exact requests and flow trace offline.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
function loadDotEnv(filePath = resolve(ROOT_DIR, '.env')) {
  if (!existsSync(filePath)) return;
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || (process.env[key] !== undefined && process.env[key] !== '')) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
loadDotEnv();

const dryRun = process.argv.includes('--dry-run');
const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
const clientId = (process.env.LUMOAUTH_CLIENT_ID || process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '').trim();
const webOrigin = new URL((process.env.WEB_URL || 'http://localhost:3000').replace(/\/+$/, '')).origin;
const magicLinkAttempts = Math.min(25, Math.max(1, Number(process.env.ABUSE_MAGIC_LINK_CALLS || 5)));
const checkEmailAttempts = Math.min(60, Math.max(1, Number(process.env.ABUSE_CHECK_EMAIL_CALLS || 25)));

const DOCS_BOT = 'https://docs.lumoauth.dev/integrations/risk-and-bot-protection';
const DOCS_RATE = 'https://docs.lumoauth.dev/user-guide/security/rate-limiting';
const DOCS_MAGIC = 'https://docs.lumoauth.dev/user-guide/authentication/magic-link';

/** Structured "How this works" CLI tracer — never logs secrets or raw tokens. */
function traceStep(stepNumber, { title, method, url, status, note, error, docsHref }) {
  const statusTag = status !== undefined ? ` -> HTTP ${status}` : '';
  console.log(`\n[How this works #${stepNumber}] ${title}`);
  console.log(`  Request: ${method} ${url}${statusTag}`);
  if (note) console.log(`  Detail:  ${note}`);
  if (error) console.log(`  Refusal: ${error}`);
  if (docsHref) console.log(`  Docs:    ${docsHref}`);
}

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

async function run() {
  const displayOrg = orgId || '<org>';
  const apiBase = `${baseUrl}/orgs/${displayOrg}/api/v1`;

  if (dryRun) {
    console.log('Sundry abuse simulation (--dry-run: no network requests sent)');
    traceStep(1, {
      title: 'Probe magic-link endpoint without a CAPTCHA token',
      method: 'POST',
      url: `${apiBase}/oauth/magic-link`,
      note: `Would send ${magicLinkAttempts} requests for probe-N@abuse-sim.test with Origin: ${webOrigin} and no captcha_token.`,
      docsHref: DOCS_BOT,
    });
    traceStep(2, {
      title: 'Burst email-first checks until 429 rate_limited',
      method: 'POST',
      url: `${apiBase}/oauth/check-email`,
      note: `Would send up to ${checkEmailAttempts} rapid requests and respect Retry-After backoff on 429.`,
      docsHref: DOCS_RATE,
    });
    return;
  }

  if (process.env.SANDBOX_ABUSE_OK !== '1') {
    console.error('Refusing to run abuse simulation without SANDBOX_ABUSE_OK=1.');
    console.error('Only run this script against a sandbox organization you own:');
    console.error('  SANDBOX_ABUSE_OK=1 npm run abuse:sim');
    console.error('Or preview the trace offline with:');
    console.error('  node api/src/abuse-sim.mjs --dry-run');
    process.exit(1);
  }

  if (!orgId || !clientId) {
    console.error('Set LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID in .env (run `npm run seed` first).');
    process.exit(1);
  }

  console.log(`Running Sundry sandbox abuse simulation against organization "${orgId}" (${baseUrl})`);
  console.log(`Portal CAPTCHA settings: ${baseUrl}/orgs/${orgId}/portal/integrations/captcha`);

  // ── Phase 1: Magic-link CAPTCHA probe ──────────────────────────────────────
  let captchaRejected = 0;
  let magicLinkAccepted = 0;
  let magicLinkRateLimited = 0;

  for (let i = 1; i <= magicLinkAttempts; i++) {
    const address = `probe-${i}@abuse-sim.test`;
    const url = `${apiBase}/oauth/magic-link`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: webOrigin,
      },
      body: JSON.stringify({
        email: address,
        client_id: clientId,
      }),
    });
    const body = await res.json().catch(() => ({}));

    if (res.status === 400 && (body.error === 'captcha_required' || body.error === 'captcha_failed')) {
      captchaRejected++;
      if (captchaRejected === 1) {
        traceStep(1, {
          title: 'CAPTCHA blocked magic-link request without a widget token',
          method: 'POST',
          url,
          status: res.status,
          error: `${body.error}: ${body.message || 'CAPTCHA verification required'}`,
          note: 'LumoAuth stopped the request before checking accounts or queuing email.',
          docsHref: DOCS_BOT,
        });
      }
    } else if (res.status === 429) {
      magicLinkRateLimited++;
      if (magicLinkRateLimited === 1) {
        traceStep(1, {
          title: 'Rate limit triggered on magic-link endpoint',
          method: 'POST',
          url,
          status: res.status,
          error: `${body.error || 'rate_limited'} (Retry-After: ${res.headers.get('retry-after') ?? 'none'})`,
          docsHref: DOCS_RATE,
        });
      }
    } else if (res.ok) {
      magicLinkAccepted++;
      if (magicLinkAccepted === 1) {
        traceStep(1, {
          title: 'Magic-link endpoint returned uniform status=sent (CAPTCHA not enabled yet)',
          method: 'POST',
          url,
          status: res.status,
          note: 'LumoAuth returns {"status":"sent"} even for nonexistent addresses and drops excess requests silently to stop enumeration. Enable CAPTCHA in the portal for magic_link to see 400 captcha_required.',
          docsHref: DOCS_MAGIC,
        });
      }
    } else {
      traceStep(1, {
        title: 'Magic-link probe returned an error',
        method: 'POST',
        url,
        status: res.status,
        error: `${body.error || 'request_failed'}: ${body.message || ''}`,
        docsHref: DOCS_MAGIC,
      });
      break;
    }
  }

  console.log(
    `\nPhase 1 summary (${magicLinkAttempts} probes): ${captchaRejected} captcha_required/failed, ${magicLinkRateLimited} rate_limited, ${magicLinkAccepted} uniform 200 sent.`,
  );

  // ── Phase 2: Burst email-first checks to observe 429 + Retry-After ─────────
  let okChecks = 0;
  let rateLimitedChecks = 0;
  let lastRetryAfter = null;

  for (let i = 1; i <= checkEmailAttempts; i++) {
    const url = `${apiBase}/oauth/check-email`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: webOrigin,
      },
      body: JSON.stringify({
        email: `burst-${i}@abuse-sim.test`,
        client_id: clientId,
      }),
    });
    const body = await res.json().catch(() => ({}));

    if (res.status === 429) {
      rateLimitedChecks++;
      lastRetryAfter = res.headers.get('retry-after');
      if (rateLimitedChecks === 1) {
        traceStep(2, {
          title: 'Rate limit enforced on email-first burst',
          method: 'POST',
          url,
          status: res.status,
          error: `${body.error || 'rate_limited'}`,
          note: `Retry-After header: ${lastRetryAfter ?? 'not set'}. Waiting respectfully before stopping the burst.`,
          docsHref: DOCS_RATE,
        });
        const waitSeconds = Math.min(5, Math.max(1, Number(lastRetryAfter || 1)));
        await sleep(waitSeconds * 1000);
      }
      break;
    }

    if (res.ok) {
      okChecks++;
    } else {
      traceStep(2, {
        title: 'Email-first check returned an unexpected status',
        method: 'POST',
        url,
        status: res.status,
        error: `${body.error || 'error'}: ${body.message || ''}`,
        docsHref: DOCS_MAGIC,
      });
      break;
    }
  }

  console.log(
    `Phase 2 summary: ${okChecks} accepted, ${rateLimitedChecks} answered 429 rate_limited${lastRetryAfter ? ` (Retry-After: ${lastRetryAfter}s)` : ''}.`,
  );
}

run().catch((error) => {
  console.error('Abuse simulation failed:', error.message);
  process.exit(1);
});
