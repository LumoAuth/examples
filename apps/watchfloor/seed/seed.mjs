#!/usr/bin/env node
// Idempotent seed script for Watchfloor (Northwind Labs security operations).
//
// Creates every API-managed resource in your LumoAuth sandbox organization:
//   1. Five fictional spray-test users (`spray-test-1..5@northwind-labs.example`)
//      plus a fictional analyst user (`maya.chen@northwind-labs.example`)
//   2. Monitored agent ("Watchfloor Triage Agent") for the kill-switch & outbound CAEP demo
//   3. Watchfloor SOC Console OAuth application for @lumoauth/express sign-in
//   4. Device-posture ABAC policy requiring a trusted, compliant managed device
//   5. Webhook subscription for threat incidents, agent suspension, and session revocation
//      (when RECEIVER_PUBLIC_URL is set to a public https:// address)
//   6. Optional Slack webhook (when SLACK_WEBHOOK_URL is set)
//   7. Outbound SSF / CAEP 1.0 push stream + verification event (when RECEIVER_PUBLIC_URL is set)
//
// Portal-only configurations (SIEM log sinks, security alert channels, threat
// detection rules & automated responses, and inbound SSF receivers) have no
// Admin API; this script prints exact portal deep links and checklists for each.
//
// Run:
//   npm run seed
import { randomBytes } from 'node:crypto';
import {
  call,
  ensure,
  isConfigured,
  isPublicHttpsUrl,
  org,
  portalUrl,
  printEnv,
  requireSeedConfig,
  url,
} from './admin.mjs';

requireSeedConfig();

const domain = (process.env.SPRAY_TARGET_DOMAIN || 'northwind-labs.example').trim();
const localReceiverUrl = (process.env.RECEIVER_URL || 'http://localhost:3000').replace(/\/+$/, '');
const publicReceiverUrl = (process.env.RECEIVER_PUBLIC_URL || '').trim().replace(/\/+$/, '');
const slackWebhookUrl = (process.env.SLACK_WEBHOOK_URL || '').trim();
const ssfAudience = isConfigured(process.env.SSF_AUDIENCE)
  ? process.env.SSF_AUDIENCE.trim()
  : (publicReceiverUrl || 'https://watchfloor.northwind-labs.example');
const ssfBearer = isConfigured(process.env.SSF_BEARER_TOKEN)
  ? process.env.SSF_BEARER_TOKEN.trim()
  : `wf_ssf_${randomBytes(24).toString('hex')}`;

const WATCHED_WEBHOOK_EVENTS = [
  'threat.incident.opened',
  'threat.incident.resolved',
  'agent.updated',
  'agent.revoked',
  'session.revoked',
  'user.login_failed',
  'token.revoked',
];

const OUTBOUND_CAEP_EVENTS = [
  'https://schemas.openid.net/secevent/caep/event-type/session-revoked',
  'https://schemas.openid.net/secevent/caep/event-type/token-claims-change',
  'https://schemas.openid.net/secevent/caep/event-type/assurance-level-change',
  'https://schemas.openid.net/secevent/caep/event-type/credential-change',
  'https://schemas.openid.net/secevent/caep/event-type/device-compliance-change',
];

const envOut = {};

console.log(`Seeding Watchfloor in organization "${org}" (${url})...\n`);
if (!org.startsWith('sandbox-')) {
  console.warn(
    `[notice] "${org}" does not start with "sandbox-". The password-spray script ` +
      'refuses to run against non-sandbox organizations unless ALLOW_NON_SANDBOX_TEST=1 is set.\n',
  );
}

// ── 1. Fictional users (analyst target + 5 password-spray targets) ───────────
const analystEmail = `maya.chen@${domain}`;
const analyst = await ensure('/admin/users', (u) => u.email === analystEmail, {
  email: analystEmail,
  name: 'Maya Chen',
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});
console.log(
  `[users] ${analyst.created ? 'created' : 'exists '}: ${analystEmail} (target for inbound CAEP session-revoked)`,
);

for (let n = 1; n <= 5; n++) {
  const email = `spray-test-${n}@${domain}`;
  const res = await ensure('/admin/users', (u) => u.email === email, {
    email,
    name: `Spray Test ${n}`,
    // Nobody signs in as these accounts: the sandbox spray test sends wrong passwords only.
    password: `${randomBytes(18).toString('base64url')}#Aa1`,
    emailVerified: true,
  });
  console.log(`[users] ${res.created ? 'created' : 'exists '}: ${email}`);
}

// ── 2. Monitored AI agent ("Watchfloor Triage Agent") ────────────────────────
const agentName = 'Watchfloor Triage Agent';
const agentResult = await ensure('/admin/agents', (a) => a.name === agentName, {
  name: agentName,
  description: 'Triages Northwind Labs alerts. Suspend it from Watchfloor to test the kill switch and outbound CAEP signals.',
  identityType: 'client_secret',
  capabilities: ['incidents:read', 'alerts:triage'],
});
const agentId = agentResult.item.agentId ?? agentResult.item.id;
console.log(`[agent] ${agentResult.created ? 'created' : 'exists '}: ${agentName} (${agentId})`);
envOut.WATCHFLOOR_AGENT_ID = agentId;

// ── 3. Watchfloor SOC Console OAuth application (@lumoauth/express) ──────────
const appName = 'Watchfloor SOC Console';
const redirectUris = [`${localReceiverUrl}/auth/callback`];
const postLogoutRedirectUris = [`${localReceiverUrl}/`];
if (isPublicHttpsUrl(publicReceiverUrl)) {
  redirectUris.push(`${publicReceiverUrl}/auth/callback`);
  postLogoutRedirectUris.push(`${publicReceiverUrl}/`);
}
const clientScopes = ['openid', 'profile', 'email', 'abac:read'];
const clientResult = await ensure('/admin/clients', (c) => c.name === appName, {
  name: appName,
  redirectUris,
  postLogoutRedirectUris,
  scopes: clientScopes,
  grantTypes: ['authorization_code', 'refresh_token'],
  isConfidential: true,
});
const clientId = clientResult.item.clientId;
await call('PATCH', `/admin/clients/${encodeURIComponent(clientId)}`, {
  redirectUris,
  postLogoutRedirectUris,
  scopes: clientScopes,
});
console.log(`[app]   ${clientResult.created ? 'created' : 'exists '}: ${appName} (${clientId})`);
envOut.LUMOAUTH_CLIENT_ID = clientId;
if (clientResult.created && clientResult.item.secret) {
  envOut.LUMOAUTH_CLIENT_SECRET = clientResult.item.secret;
}

// ── 4. Device-posture ABAC policy ────────────────────────────────────────────
const policyName = 'Watchfloor kill switch requires compliant device';
try {
  const policyResult = await ensure('/abac/policies', (p) => p.name === policyName, {
    name: policyName,
    description: 'Requires a trusted, compliant managed device before an analyst triggers high-impact SOC actions.',
    resourceType: 'agent',
    action: 'suspend',
    effect: 'allow',
    priority: 100,
    conditions: {
      operator: 'AND',
      conditions: [
        { subject: 'device.trusted', operator: 'equals', value: true },
        { subject: 'device.compliant', operator: 'equals', value: true },
      ],
    },
  });
  console.log(`[abac]  ${policyResult.created ? 'created' : 'exists '}: ${policyResult.item.name}`);
} catch (error) {
  console.warn(`[abac]  skipped (${error.message}). Check admin:abac:write scope if you want the device-posture policy.`);
}

// ── 5. Webhook subscription (public HTTPS) or local lumo tunnel guidance ─────
if (isPublicHttpsUrl(publicReceiverUrl)) {
  const webhookEndpoint = `${publicReceiverUrl}/webhooks/lumoauth`;
  const webhookResult = await ensure('/admin/webhooks', (w) => w.url === webhookEndpoint, {
    url: webhookEndpoint,
    events: WATCHED_WEBHOOK_EVENTS,
    type: 'custom',
    isActive: true,
  });
  console.log(
    `[hook]  ${webhookResult.created ? 'created' : 'exists '}: webhook #${webhookResult.item.id} -> ${webhookEndpoint}`,
  );
  if (webhookResult.created && webhookResult.item.secret) {
    envOut.LUMOAUTH_WEBHOOK_SECRET = webhookResult.item.secret;
  } else if (!isConfigured(process.env.LUMOAUTH_WEBHOOK_SECRET)) {
    console.log(
      '        Existing webhook secret is shown only once at creation. Rotate it in the portal if needed:\n' +
        `        ${portalUrl('integrations/webhooks')}`,
    );
  }
} else {
  console.log('[hook]  RECEIVER_PUBLIC_URL is not a public https:// URL yet — skipping deployed webhook creation.');
  console.log(`        For local laptop work, set ALLOW_UNSIGNED_TUNNEL=1 and run:`);
  console.log(`        lumo tunnel --to ${localReceiverUrl}/webhooks/lumoauth`);
}

// ── 6. Optional Slack webhook (public https://hooks.slack.com/...) ───────────
if (isPublicHttpsUrl(slackWebhookUrl)) {
  const slackResult = await ensure('/admin/webhooks', (w) => w.url === slackWebhookUrl, {
    url: slackWebhookUrl,
    events: ['threat.incident.opened', 'threat.incident.resolved', 'agent.revoked'],
    type: 'slack',
    isActive: true,
  });
  console.log(
    `[slack] ${slackResult.created ? 'created' : 'exists '}: Slack webhook #${slackResult.item.id}`,
  );
} else {
  console.log('[slack] SLACK_WEBHOOK_URL not set — configure a Slack alert channel in the portal (link below).');
}

// ── 7. Outbound SSF / CAEP 1.0 push stream ───────────────────────────────────
if (isPublicHttpsUrl(publicReceiverUrl)) {
  const ssfEndpoint = `${publicReceiverUrl}/ssf/receive`;
  try {
    const { streams = [] } = await call('GET', '/ssf/stream');
    const matching = streams.filter((s) => s.delivery?.endpoint_url === ssfEndpoint);
    let activeStream = matching[0] ?? null;

    // LumoAuth never returns the write-only bearer token of an existing stream.
    // Reuse the stream on repeat runs when SSF_BEARER_TOKEN is already saved;
    // recreate only if none exists yet or SSF_RESET_STREAM=1 is explicitly set.
    if (activeStream && process.env.SSF_RESET_STREAM === '1') {
      for (const old of matching) {
        await call('DELETE', `/ssf/stream?stream_id=${encodeURIComponent(old.stream_id)}`);
      }
      activeStream = null;
    }

    if (!activeStream) {
      activeStream = await call('POST', '/ssf/stream', {
        delivery: {
          method: 'urn:ietf:rfc:8935',
          endpoint_url: ssfEndpoint,
          authorization_token: ssfBearer,
        },
        audience: ssfAudience,
        events_requested: OUTBOUND_CAEP_EVENTS,
      });
      console.log(
        `[ssf]   created: outbound stream ${activeStream.stream_id} (${activeStream.events_delivered.length} event types) -> ${ssfEndpoint}`,
      );
      envOut.SSF_AUDIENCE = ssfAudience;
      envOut.SSF_BEARER_TOKEN = ssfBearer;
    } else {
      console.log(`[ssf]   exists : outbound stream ${activeStream.stream_id} -> ${ssfEndpoint}`);
      envOut.SSF_AUDIENCE = activeStream.aud || ssfAudience;
    }

    try {
      await call('POST', '/ssf/verify', {
        stream_id: activeStream.stream_id,
        state: 'watchfloor-seed-check',
      });
      console.log('[ssf]   queued : verification SET (start the receiver to observe it arrive)');
    } catch (verifyErr) {
      console.warn(`[ssf]   verification request skipped (${verifyErr.message})`);
    }
  } catch (ssfErr) {
    console.warn(
      `[ssf]   outbound stream skipped (${ssfErr.message}). Check that your plan includes Shared Signals ` +
        'and that your API key belongs to an administrator with settings.manage.',
    );
  }
} else {
  console.log('[ssf]   RECEIVER_PUBLIC_URL is not a public https:// URL yet — skipping outbound SSF stream creation.');
  console.log('        Expose port 3000 with a public HTTPS tunnel (for example ngrok), set RECEIVER_PUBLIC_URL, and re-run `npm run seed`.');
}

// ── 8. Portal-managed configurations (no Admin API endpoints) ────────────────
console.log('\nPortal setup checklist (managed in the portal UI; no Admin API):');
console.log(`  1. SIEM log sink (OpenTelemetry OTLP/HTTP or Generic HTTP OCSF 1.3):`);
console.log(`     ${portalUrl('integrations/log-sinks')}`);
console.log(`     - OpenTelemetry sink -> public HTTPS proxy in front of collector port 4318 (LumoAuth appends /v1/logs)`);
console.log(`     - Or Generic HTTP (OCSF) -> ${publicReceiverUrl || 'https://<your-public-host>'}/siem/ocsf`);
console.log(`  2. Security alert channel (Slack, Teams, PagerDuty, Opsgenie, or email):`);
console.log(`     ${portalUrl('integrations/alert-channels')}`);
console.log(`  3. Threat detection rules and automated responses:`);
console.log(`     ${portalUrl('security/threat-detection')}`);
console.log(`     - Password spraying: Accounts tried by one source = 5, Time span = 10 min, tick "Block the sources"`);
console.log(`     - Agent anomalies: choose "Suspend the agent" to trigger outbound CAEP session-revoked`);
console.log(`  4. Inbound SSF / CAEP receiver (for external IdP / EDR session-revoked signals):`);
console.log(`     ${portalUrl('agent-guard/security-signals?tab=receivers')}`);
console.log(`     - Add receiver -> Generic -> Issuer: ${publicReceiverUrl || 'https://<your-public-host>'}`);
console.log(`     - JWKS URL: ${publicReceiverUrl || 'https://<your-public-host>'}/ssf/jwks.json`);
console.log(`     - Subject mapping: email | Delivery: Push -> copy stream ID (ssfr_...) and bearer (ssfb_...) into .env`);

printEnv(envOut);
console.log('\nSeed complete. Running `npm run seed` again will not create duplicate users, agents, clients, policies, or webhooks.');
