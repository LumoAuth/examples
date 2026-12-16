#!/usr/bin/env node
// Runbook preflight check (`npm run seed`).
//
// Runbook creates NOTHING during seeding: the application starts from an empty
// sandbox organization, and the coding agent creates the application, three
// roles, webhook and first administrator through the LumoAuth MCP server.
//
// Running this script once or many times makes no changes. It checks that your
// regional MCP server and sandbox organization are reachable, reports whether
// any customer onboarding objects already exist (when LUMOAUTH_API_KEY is set),
// and prints the exact MCP server URL and consent choices to pick at sign-in.
//
// Usage:
//   npm run seed
//   node seed/seed.mjs --offline   # validate local config and spec only

import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, createAdminClient, createFlowTracer, loadEnv, printEnv } from './admin.mjs';

const offline = process.argv.includes('--offline') || process.argv.includes('--check');
const loadedFiles = loadEnv();

const specPath = path.join(APP_ROOT, 'checklist', 'customer-spec.json');
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));

const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();
const mcpUrl = `${baseUrl}/mcp`;
const webhookUrl = (process.env.WEBHOOK_URL || '').trim();

const tracer = createFlowTracer('Runbook preflight');

console.log('Runbook — sandbox preflight (creates no LumoAuth resources)');
console.log(`Loaded env files: ${loadedFiles.length ? loadedFiles.join(', ') : '(none — using process.env)'}`);
console.log(`Customer spec: ${spec.customer.name} (${spec.customer.domain})`);

if (!orgId) {
  console.error('\nMissing LUMOAUTH_ORG_ID.');
  console.error('1. Copy .env.example to .env');
  console.error('2. Set LUMOAUTH_ORG_ID to the slug of your empty sandbox organization');
  console.error(`   Portal: ${baseUrl}/orgs/<org>/portal/`);
  process.exit(1);
}

const portalBase = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/portal`;

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, ok: response.ok, json };
}

if (offline) {
  tracer.record({
    title: 'Validate local Runbook configuration and onboarding spec (offline mode)',
    state: 'done',
    note: `Target sandbox "${orgId}" at ${baseUrl}. Spec defines 1 application, ${spec.roles.length} roles, 1 webhook and 1 administrator.`,
    docsHref: 'https://docs.lumoauth.dev/mcp-server',
  });
} else {
  // 1. Check RFC 9728 Protected Resource Metadata for the LumoAuth MCP server.
  const prmUrl = `${baseUrl}/.well-known/oauth-protected-resource/mcp`;
  try {
    const prm = await fetchJson(prmUrl);
    if (!prm.ok) {
      tracer.record({
        title: 'Fetch MCP protected resource metadata (RFC 9728)',
        method: 'GET',
        url: prmUrl,
        status: prm.status,
        state: 'failed',
        error: 'Could not read the regional MCP server metadata document.',
        docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers',
      });
      process.exit(1);
    }
    tracer.record({
      title: 'Fetch MCP protected resource metadata (RFC 9728)',
      method: 'GET',
      url: prmUrl,
      status: prm.status,
      state: 'done',
      note: `Resource: ${prm.json?.resource ?? mcpUrl}. Authorization servers: ${(prm.json?.authorization_servers ?? []).join(', ') || baseUrl}.`,
      docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers',
    });
  } catch (err) {
    tracer.record({
      title: 'Fetch MCP protected resource metadata (RFC 9728)',
      method: 'GET',
      url: prmUrl,
      state: 'failed',
      error: err.message,
      docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers',
    });
    process.exit(1);
  }

  // 2. Check organization OIDC Discovery to confirm the target sandbox exists.
  const oidcUrl = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/.well-known/openid-configuration`;
  try {
    const oidc = await fetchJson(oidcUrl);
    if (!oidc.ok) {
      tracer.record({
        title: `Verify sandbox organization "${orgId}" is reachable`,
        method: 'GET',
        url: oidcUrl,
        status: oidc.status,
        state: 'failed',
        error: `Organization "${orgId}" did not answer with OIDC discovery. Check LUMOAUTH_ORG_ID and region (${baseUrl}).`,
        docsHref: 'https://docs.lumoauth.dev/mcp-server',
      });
      process.exit(1);
    }
    tracer.record({
      title: `Verify sandbox organization "${orgId}" is reachable`,
      method: 'GET',
      url: oidcUrl,
      status: oidc.status,
      state: 'done',
      note: `Issuer confirmed: ${oidc.json?.issuer ?? oidcUrl}.`,
      docsHref: 'https://docs.lumoauth.dev/mcp-server',
    });
  } catch (err) {
    tracer.record({
      title: `Verify sandbox organization "${orgId}" is reachable`,
      method: 'GET',
      url: oidcUrl,
      state: 'failed',
      error: err.message,
      docsHref: 'https://docs.lumoauth.dev/mcp-server',
    });
    process.exit(1);
  }

  // 3. Optional read-only Admin API check to confirm the sandbox starts empty.
  if (apiKey) {
    const admin = createAdminClient({ url: baseUrl, orgId, apiKey });
    try {
      const [clients, roles, webhooks] = await Promise.all([
        admin.list('/admin/clients'),
        admin.list('/admin/roles'),
        admin.list('/admin/webhooks'),
      ]);

      const existingApp = clients.find((c) => c.name === spec.application.name);
      const wantedSlugs = new Set(spec.roles.map((r) => r.slug));
      const existingRoles = roles.filter((r) => wantedSlugs.has(r.slug));
      const existingWebhook = webhookUrl ? webhooks.find((w) => w.url === webhookUrl) : undefined;

      const alreadyPresent = [
        existingApp ? `application "${existingApp.name}" (${existingApp.clientId})` : null,
        ...existingRoles.map((r) => `role "${r.slug}"`),
        existingWebhook ? `webhook ${existingWebhook.url}` : null,
      ].filter(Boolean);

      tracer.record({
        title: 'Inspect sandbox organization through the Admin API (read-only)',
        method: 'GET',
        url: `${admin.api}/admin/{clients,roles,webhooks}`,
        status: 200,
        state: 'done',
        note:
          alreadyPresent.length === 0
            ? `Sandbox is clean and ready for the coding agent (${clients.length} existing app(s), ${roles.length} existing role(s), ${webhooks.length} webhook(s)).`
            : `Found existing onboarding resource(s): ${alreadyPresent.join(', ')}. The checklist instructs the agent to reuse matching objects instead of creating duplicates.`,
        docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
      });
    } catch (err) {
      tracer.record({
        title: 'Inspect sandbox organization through the Admin API (read-only)',
        method: 'GET',
        url: `${admin.api}/admin/{clients,roles,webhooks}`,
        status: err.status,
        state: 'failed',
        error: `${err.message} (Ensure LUMOAUTH_API_KEY has admin:clients:read, admin:roles:read and admin:webhooks:read, or leave LUMOAUTH_API_KEY empty for public preflight.)`,
        docsHref: 'https://docs.lumoauth.dev/user-guide/applications/api-keys',
      });
    }
  } else {
    tracer.record({
      title: 'Skip Admin API inventory check (LUMOAUTH_API_KEY not set)',
      state: 'done',
      note: `No API key is required for the coding agent. To inspect existing resources and MCP audit logs from the sample app, create a read-only key at ${portalBase}/settings/api-keys`,
      docsHref: 'https://docs.lumoauth.dev/user-guide/applications/api-keys',
    });
  }
}

console.log('\n====================================================================');
console.log('Next: connect your coding agent to the LumoAuth MCP server');
console.log('====================================================================');
console.log(`Regional MCP server URL : ${mcpUrl}`);
console.log(`Target organization     : ${orgId}`);
console.log(`Portal MCP connections  : ${portalBase}/applications/mcp-connections`);
console.log(`Portal Audit logs       : ${portalBase}/audit-logs`);
console.log('');
console.log('Choices on the page "Choose what this application may do":');
for (const area of spec.mcpAccess.areas) {
  console.log(`  - ${area.area.padEnd(24)} -> ${area.level.padEnd(16)} (${area.scope})`);
}
console.log('  - Every other area         -> None (the page can open with more selected)');
console.log('');
console.log(
  webhookUrl
    ? `Webhook receiver: ${webhookUrl}`
    : 'WEBHOOK_URL is empty: the agent skips the webhook (step 4 of the checklist).',
);
console.log('Then hand checklist/ONBOARDING_CHECKLIST.md to your coding agent.');

printEnv(
  {
    LUMOAUTH_URL: baseUrl,
    LUMOAUTH_ORG_ID: orgId,
    CUSTOMER_NAME: spec.customer.name,
    CUSTOMER_DOMAIN: spec.customer.domain,
  },
  '# Confirmed settings in .env (the coding agent will fill CLIENT_ID, CLIENT_SECRET and WEBHOOK_SECRET):',
);

const { failed } = tracer.summary();
process.exit(failed > 0 ? 1 : 0);
