#!/usr/bin/env node
// Verifies the .env settings written by the coding agent against
// checklist/customer-spec.json and (in live mode) against the LumoAuth
// organization. Never prints raw secrets or full tokens.
//
// Usage:
//   node sample-app/verify-env.mjs
//   node sample-app/verify-env.mjs --offline

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROOT, createAdminClient, createFlowTracer, loadEnv } from '../seed/admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const offline = process.argv.includes('--offline') || process.argv.includes('--check');

loadEnv([path.join(__dirname, '.env'), path.join(APP_ROOT, '.env')]);

const spec = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'checklist', 'customer-spec.json'), 'utf8'));
const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
const clientId = (process.env.LUMOAUTH_CLIENT_ID || '').trim();
const clientSecret = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
const webhookUrl = (process.env.WEBHOOK_URL || '').trim();
const webhookSecret = (process.env.LUMOAUTH_WEBHOOK_SECRET || '').trim();
const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();

const portalBase = orgId
  ? `${baseUrl}/orgs/${encodeURIComponent(orgId)}/portal`
  : `${baseUrl}/orgs/<org>/portal`;

const tracer = createFlowTracer('Runbook onboarding verification');
let failures = 0;

function checkEnvKey(name, value, { secret = false, portalPath, hint }) {
  const present = Boolean(value && !value.startsWith('replace-with-'));
  const display = present
    ? secret
      ? `set (${value.length} chars, redacted)`
      : value
    : 'MISSING';
  console.log(`  ${present ? 'PASS' : 'MISS'}  ${name.padEnd(26)} ${display}`);
  if (!present) {
    console.log(`        Fix: ${hint}`);
    if (portalPath) console.log(`        Portal: ${portalBase}${portalPath}`);
  }
  return present;
}

console.log(`Runbook environment verification — ${spec.customer.name} (${spec.customer.domain})`);
console.log('Checking settings expected from checklist/ONBOARDING_CHECKLIST.md:\n');

const envChecks = [
  checkEnvKey('LUMOAUTH_URL', baseUrl, {
    portalPath: '/',
    hint: 'Set to https://app.lumoauth.dev (US) or https://eu.app.lumoauth.dev (EU).',
  }),
  checkEnvKey('LUMOAUTH_ORG_ID', orgId, {
    portalPath: '/',
    hint: 'Set to your sandbox organization slug from /orgs/<org>/portal/.',
  }),
  checkEnvKey('LUMOAUTH_CLIENT_ID', clientId, {
    portalPath: '/applications',
    hint: 'Ask the coding agent to run Step 2 (create_application) and write LUMOAUTH_CLIENT_ID into .env.',
  }),
  checkEnvKey('LUMOAUTH_CLIENT_SECRET', clientSecret, {
    secret: true,
    portalPath: '/applications',
    hint: 'Returned once by create_application for a confidential client (or rotate in the portal).',
  }),
  // Without a public address there is no webhook, and no signing secret to check.
  ...(webhookUrl
    ? [
        checkEnvKey('LUMOAUTH_WEBHOOK_SECRET', webhookSecret, {
          secret: true,
          portalPath: '/integrations?section=webhooks',
          hint: 'Returned once by create_webhook and used to verify X-LumoAuth-Signature.',
        }),
      ]
    : []),
];

const missingRequired = envChecks.filter((ok) => !ok).length;
if (missingRequired > 0) {
  failures += missingRequired;
  tracer.record({
    title: 'Validate required .env values',
    state: 'failed',
    error: `${missingRequired} required setting(s) missing or still using placeholder values.`,
    docsHref: 'https://docs.lumoauth.dev/mcp-server',
  });
} else {
  tracer.record({
    title: 'Validate required .env values',
    state: 'done',
    note: 'All required onboarding settings are present (secrets redacted).',
    docsHref: 'https://docs.lumoauth.dev/mcp-server',
  });
}

// Confirm .gitignore protects .env so one-time secrets stay out of git.
const gitignorePath = path.join(APP_ROOT, '.gitignore');
const gitignoreText = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
const ignoresEnv = /^\.env$/m.test(gitignoreText);
if (!ignoresEnv) {
  failures++;
  tracer.record({
    title: 'Check .gitignore protects .env secrets',
    state: 'failed',
    error: '.gitignore does not list .env. Add .env before storing one-time secrets.',
    docsHref: 'https://docs.lumoauth.dev/mcp-server/access#new-secrets',
  });
} else {
  tracer.record({
    title: 'Check .gitignore protects .env secrets',
    state: 'done',
    note: '.gitignore excludes .env so one-time client and webhook secrets are not committed.',
    docsHref: 'https://docs.lumoauth.dev/mcp-server/access#new-secrets',
  });
}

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

if (!offline && orgId) {
  // 1. Verify RFC 9728 Protected Resource Metadata on the regional MCP server.
  const prmUrl = `${baseUrl}/.well-known/oauth-protected-resource/mcp`;
  try {
    const prm = await fetchJson(prmUrl);
    if (!prm.ok) throw new Error(`HTTP ${prm.status}`);
    tracer.record({
      title: 'Verify MCP protected resource metadata (RFC 9728)',
      method: 'GET',
      url: prmUrl,
      status: prm.status,
      state: 'done',
      note: `Confirmed MCP resource ${prm.json?.resource ?? `${baseUrl}/mcp`}.`,
      docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers',
    });
  } catch (err) {
    failures++;
    tracer.record({
      title: 'Verify MCP protected resource metadata (RFC 9728)',
      method: 'GET',
      url: prmUrl,
      state: 'failed',
      error: err.message,
      docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers',
    });
  }

  // 2. Verify organization OIDC Discovery.
  const oidcUrl = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/.well-known/openid-configuration`;
  try {
    const oidc = await fetchJson(oidcUrl);
    if (!oidc.ok) throw new Error(`HTTP ${oidc.status}`);
    tracer.record({
      title: 'Verify organization OIDC discovery document',
      method: 'GET',
      url: oidcUrl,
      status: oidc.status,
      state: 'done',
      note: `Issuer: ${oidc.json?.issuer}. Authorization endpoint: ${oidc.json?.authorization_endpoint}.`,
      docsHref: 'https://docs.lumoauth.dev/mcp-server',
    });
  } catch (err) {
    failures++;
    tracer.record({
      title: 'Verify organization OIDC discovery document',
      method: 'GET',
      url: oidcUrl,
      state: 'failed',
      error: err.message,
      docsHref: 'https://docs.lumoauth.dev/mcp-server',
    });
  }

  // 3. When LUMOAUTH_API_KEY is available, verify every object the agent created.
  if (apiKey) {
    const admin = createAdminClient({ url: baseUrl, orgId, apiKey });

    // 3a. Application check
    try {
      const clients = await admin.list('/admin/clients');
      const matched = clients.find((c) => clientId ? c.clientId === clientId : c.name === spec.application.name);
      if (!matched) {
        failures++;
        tracer.record({
          title: `Verify application "${spec.application.name}" exists`,
          method: 'GET',
          url: `${admin.api}/admin/clients`,
          status: 200,
          state: 'failed',
          error: `Application "${spec.application.name}" (or ${clientId || 'missing clientId'}) was not found.`,
          docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
        });
      } else {
        const detail = await admin.call('GET', `/admin/clients/${encodeURIComponent(matched.clientId)}`);
        const appData = detail?.data ?? detail;
        const hasCallback = (appData.redirectUris ?? []).includes(spec.application.redirectUris[0]);
        tracer.record({
          title: `Verify application "${matched.name}"`,
          method: 'GET',
          url: `${admin.api}/admin/clients/${matched.clientId}`,
          status: 200,
          state: hasCallback ? 'done' : 'failed',
          note: `Client ${matched.clientId} (confidential=${matched.isConfidential}) has redirect URIs: ${(appData.redirectUris ?? []).join(', ')}.`,
          error: hasCallback ? undefined : `Expected redirect URI ${spec.application.redirectUris[0]}.`,
          docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
        });
        if (!hasCallback) failures++;
      }
    } catch (err) {
      failures++;
      tracer.record({
        title: 'Verify customer application via Admin API',
        method: 'GET',
        url: `${admin.api}/admin/clients`,
        status: err.status,
        state: 'failed',
        error: err.message,
        docsHref: 'https://docs.lumoauth.dev/user-guide/applications/api-keys',
      });
    }

    // 3b. Roles check (customer-admin, customer-editor, customer-viewer)
    try {
      const roles = await admin.list('/admin/roles');
      const slugs = new Set(roles.map((r) => r.slug));
      const missingRoles = spec.roles.filter((r) => !slugs.has(r.slug)).map((r) => r.slug);
      if (missingRoles.length > 0) failures++;
      tracer.record({
        title: 'Verify the three customer roles exist',
        method: 'GET',
        url: `${admin.api}/admin/roles`,
        status: 200,
        state: missingRoles.length === 0 ? 'done' : 'failed',
        note:
          missingRoles.length === 0
            ? `Confirmed roles: ${spec.roles.map((r) => r.slug).join(', ')}.`
            : undefined,
        error: missingRoles.length > 0 ? `Missing role(s): ${missingRoles.join(', ')}.` : undefined,
        docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
      });
    } catch (err) {
      failures++;
      tracer.record({
        title: 'Verify customer roles via Admin API',
        method: 'GET',
        url: `${admin.api}/admin/roles`,
        status: err.status,
        state: 'failed',
        error: err.message,
        docsHref: 'https://docs.lumoauth.dev/user-guide/access-control/roles-permissions',
      });
    }

    // 3c. Webhook check (user.created, organization.member.added)
    if (webhookUrl) try {
      const webhooks = await admin.list('/admin/webhooks');
      const matchedHook = webhooks.find(
        (w) => w.url === webhookUrl,
      );
      if (!matchedHook) {
        failures++;
        tracer.record({
          title: 'Verify customer onboarding webhook exists',
          method: 'GET',
          url: `${admin.api}/admin/webhooks`,
          status: 200,
          state: 'failed',
          error: `No webhook for ${webhookUrl} was found.`,
          docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
        });
      } else {
        const missingEvents = spec.webhook.events.filter((ev) => !(matchedHook.events ?? []).includes(ev));
        if (missingEvents.length > 0) failures++;
        tracer.record({
          title: 'Verify customer onboarding webhook',
          method: 'GET',
          url: `${admin.api}/admin/webhooks`,
          status: 200,
          state: missingEvents.length === 0 ? 'done' : 'failed',
          note: `Webhook #${matchedHook.id} -> ${matchedHook.url} (${(matchedHook.events ?? []).join(', ')}).`,
          error: missingEvents.length > 0 ? `Missing webhook event(s): ${missingEvents.join(', ')}.` : undefined,
          docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
        });
      }
    } catch (err) {
      failures++;
      tracer.record({
        title: 'Verify customer webhook via Admin API',
        method: 'GET',
        url: `${admin.api}/admin/webhooks`,
        status: err.status,
        state: 'failed',
        error: err.message,
        docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
      });
    }

    // 3d. First administrator check
    const person = spec.firstAdministrator;
    const usersPath = `/admin/users?search=${encodeURIComponent(person.email)}`;
    try {
      const user = (await admin.list(usersPath)).find((u) => u.email === person.email);
      const roles = user ? ((await admin.call('GET', `/admin/users/${encodeURIComponent(user.id)}/roles`))?.data ?? []) : [];
      const ok = roles.some((r) => r.slug === person.roleSlug);
      if (!ok) failures++;
      tracer.record({
        title: `Verify first administrator ${person.name}`,
        method: 'GET',
        url: `${admin.api}${usersPath}`,
        status: 200,
        state: ok ? 'done' : 'failed',
        note: ok ? `${person.email} holds the role ${person.roleSlug}.` : undefined,
        error: ok ? undefined : user ? `${person.email} does not hold the role ${person.roleSlug}.` : `No user ${person.email} was found.`,
        docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
      });
    } catch (err) {
      failures++;
      tracer.record({
        title: `Verify first administrator ${person.name}`,
        method: 'GET',
        url: `${admin.api}${usersPath}`,
        status: err.status,
        state: 'failed',
        error: err.message,
        docsHref: 'https://docs.lumoauth.dev/user-guide/applications/api-keys',
      });
    }

    // 3e. MCP audit log check (`mcp.management.tool_call`)
    try {
      const audit = await admin.call('GET', '/admin/audit-logs?eventType=mcp.management.tool_call&limit=10');
      const count = audit?.meta?.total ?? audit?.data?.length ?? 0;
      const toolsSeen = [...new Set((audit?.data ?? []).map((e) => e.targetName || e.targetId).filter(Boolean))];
      tracer.record({
        title: 'Inspect MCP-attributed audit log entries',
        method: 'GET',
        url: `${admin.api}/admin/audit-logs?eventType=mcp.management.tool_call&limit=10`,
        status: 200,
        state: count > 0 ? 'done' : 'failed',
        note:
          count > 0
            ? `Found ${count} mcp.management.tool_call entry(ies). Recent tools: ${toolsSeen.join(', ') || 'none'}.`
            : undefined,
        error:
          count === 0
            ? 'No mcp.management.tool_call entries found yet. Run the checklist through your coding agent first.'
            : undefined,
        docsHref: 'https://docs.lumoauth.dev/mcp-server/access#audit-log',
      });
      if (count === 0) failures++;
    } catch (err) {
      failures++;
      tracer.record({
        title: 'Inspect MCP-attributed audit log entries',
        method: 'GET',
        url: `${admin.api}/admin/audit-logs?eventType=mcp.management.tool_call&limit=10`,
        status: err.status,
        state: 'failed',
        error: err.message,
        docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
      });
    }
  } else {
    tracer.record({
      title: 'Skip Admin API resource & audit verification (LUMOAUTH_API_KEY not set)',
      state: 'done',
      note: `Set a read-only LUMOAUTH_API_KEY from ${portalBase}/settings/api-keys to inspect roles, webhooks and MCP audit logs here.`,
      docsHref: 'https://docs.lumoauth.dev/user-guide/applications/api-keys',
    });
  }
}

tracer.summary();
process.exit(failures > 0 ? 1 : 0);
