#!/usr/bin/env node
// Creates what Watchfloor needs, through the Admin API:
//
//   1. The permission watchfloor.operate and the role SOC Analyst
//   2. The analyst Maya Chen, and five accounts for the attack drill
//   3. The agent "Watchfloor Triage Agent"
//   4. The application "Watchfloor" for the sign-in of the console
//   5. A policy that asks for a managed, compliant device
//   6. With RECEIVER_PUBLIC_URL: a webhook to the receiver
//
// A second run creates no duplicates. LumoAuth shows a secret only once, so the
// script replaces a secret that .env lacks.
import crypto from 'node:crypto';
import { call, ensure, list, org, portal, publicUrl, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig();

const saved = (name) => (process.env[name] || '').trim();
const random = () => crypto.randomBytes(32).toString('base64url');
const env = {};
// LumoAuth shows a new secret once. Print the values also when a later step fails.
process.on('exit', () => {
  const changed = Object.entries(env).filter(([name, value]) => saved(name) !== value);
  if (changed.length === 0) return;
  console.log('\n# Copy these lines into .env:');
  for (const [name, value] of changed) console.log(`${name}=${value}`);
});
const log = (what, created) => console.log(`${created ? 'created' : 'kept   '}  ${what}`);

const receiver = saved('RECEIVER_URL') || 'http://localhost:3000';
const publicReceiver = publicUrl();
const analystEmail = (saved('ANALYST_EMAIL') || 'maya.chen@northwind-labs.example.com').toLowerCase();
const domain = analystEmail.split('@')[1];
console.log(`Organization ${org} at ${url}\n`);

// 1. The permission and the role
const permission = {
  name: 'Operate Watchfloor',
  slug: 'watchfloor.operate',
  description: 'Use the Watchfloor console, its kill switch and its signals.',
  resource: 'watchfloor',
  action: 'operate',
};
log(`permission ${permission.slug}`, (await ensure('/admin/permissions', (p) => p.slug === permission.slug, permission)).created);
const role = await ensure('/admin/roles', (r) => r.slug === 'soc-analyst', {
  name: 'SOC Analyst',
  slug: 'soc-analyst',
  description: 'Works in the Watchfloor console.',
});
await call('PUT', `/admin/roles/${role.item.id}/permissions`, { permissions: [permission.slug] });
log('role SOC Analyst', role.created);

// 2. The people
async function ensureUser(email, name, password) {
  const found = (await list(`/admin/users?search=${encodeURIComponent(email)}`)).find((u) => u.email?.toLowerCase() === email);
  if (found) return { item: found, created: false };
  const answer = await call('POST', '/admin/users', { email, name, password, emailVerified: true });
  return { item: answer.data ?? answer, created: true };
}
const analystPassword = saved('ANALYST_PASSWORD') || `Watch-${random().slice(0, 16)}-7`;
const analyst = await ensureUser(analystEmail, 'Maya Chen', analystPassword);
if (!saved('ANALYST_PASSWORD')) {
  if (!analyst.created) await call('PUT', `/admin/users/${analyst.item.id}/password`, { password: analystPassword });
  env.ANALYST_PASSWORD = analystPassword;
}
const roles = (await call('GET', `/admin/users/${analyst.item.id}/roles`)).data ?? [];
if (!roles.some((r) => r.slug === 'soc-analyst')) await call('POST', `/admin/users/${analyst.item.id}/roles`, { roleSlug: 'soc-analyst' });
log(`analyst ${analystEmail}`, analyst.created);

// Nobody signs in to these. The drill sends wrong passwords only.
for (let n = 1; n <= 5; n++) {
  const email = `spray-test-${n}@${domain}`;
  log(`drill account ${email}`, (await ensureUser(email, `Spray Test ${n}`, `${random()}#Aa1`)).created);
}

// 3. The agent
const agent = await ensure('/admin/agents', (a) => a.name === 'Watchfloor Triage Agent', {
  name: 'Watchfloor Triage Agent',
  description: 'Reads new alerts and sorts them. Suspend it in Watchfloor to test the kill switch.',
  identityType: 'client_secret',
  capabilities: ['incidents:read', 'alerts:triage'],
});
const agentId = agent.item.agentId ?? agent.item.id;
env.WATCHFLOOR_AGENT_ID = agentId;
log(`agent Watchfloor Triage Agent (${agentId})`, agent.created);

// 4. The application
const origins = [receiver.replace(/\/+$/, ''), publicReceiver].filter(Boolean);
const clientSpec = {
  name: 'Watchfloor',
  redirectUris: origins.map((origin) => `${origin}/auth/callback`),
  postLogoutRedirectUris: origins.map((origin) => `${origin}/`),
  scopes: ['openid', 'profile', 'email', 'abac:read'],
  grantTypes: ['authorization_code', 'refresh_token'],
  isConfidential: true,
};
const app = await ensure('/admin/clients', (c) => c.name === clientSpec.name, clientSpec);
if (!app.created) {
  const { redirectUris, postLogoutRedirectUris, scopes } = clientSpec;
  await call('PATCH', `/admin/clients/${app.item.id}`, { redirectUris, postLogoutRedirectUris, scopes });
}
env.LUMOAUTH_CLIENT_ID = app.item.clientId;
if (app.created) env.LUMOAUTH_CLIENT_SECRET = app.item.secret;
else if (!saved('LUMOAUTH_CLIENT_SECRET')) {
  const rotated = await call('POST', `/admin/clients/${app.item.id}/rotate-secret`);
  env.LUMOAUTH_CLIENT_SECRET = (rotated.data ?? rotated).secret;
}
log('application Watchfloor', app.created);

// 5. The policy. Watchfloor asks for it only with REQUIRE_COMPLIANT_DEVICE=1.
const policyName = 'Watchfloor kill switch needs a compliant device';
log(`policy "${policyName}"`, (await ensure('/abac/policies', (p) => p.name === policyName, {
  name: policyName,
  description: 'Allows "suspend" on an agent only from a managed, compliant device.',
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
})).created);

// 6. What LumoAuth sends to the public address
for (const name of ['SESSION_SECRET', 'SSF_BEARER_TOKEN', 'SIEM_BEARER_TOKEN']) if (!saved(name)) env[name] = random();
if (publicReceiver) {
  if (!saved('SSF_AUDIENCE')) env.SSF_AUDIENCE = publicReceiver;
  const hookUrl = `${publicReceiver}/webhooks/lumoauth`;
  const hook = await ensure('/admin/webhooks', (w) => w.url === hookUrl, {
    url: hookUrl,
    type: 'custom',
    isActive: true,
    events: ['threat.incident.opened', 'threat.incident.resolved', 'agent.updated', 'agent.revoked', 'user.login_failed'],
  });
  if (hook.created) env.LUMOAUTH_WEBHOOK_SECRET = hook.item.secret;
  else if (!saved('LUMOAUTH_WEBHOOK_SECRET')) {
    const rotated = await call('POST', `/admin/webhooks/${hook.item.id}/rotate-secret`);
    env.LUMOAUTH_WEBHOOK_SECRET = (rotated.data ?? rotated).secret;
  }
  log(`webhook to ${hookUrl}`, hook.created);
} else {
  console.log('skipped  webhook: RECEIVER_PUBLIC_URL has no value');
}

const host = publicReceiver || 'https://<public address of the receiver>';
console.log(`
The portal has the rest. README.md lists the values for each page:
  1. Log sink            ${portal('integrations/log-sinks')}
       Generic HTTP (OCSF), ${host}/siem/ocsf
  2. Alert channel       ${portal('integrations/alert-channels')}
  3. Threat detection    ${portal('security/threat-detection')}
  4. Signals out         ${portal('agent-guard/security-signals')}
       Delivery endpoint ${host}/ssf/receive, audience ${host}
  5. Signals in          ${portal('agent-guard/security-signals?tab=receivers')}
       Issuer ${host}, JWKS URL ${host}/ssf/jwks.json

Sign in to ${receiver} as ${analystEmail} with ANALYST_PASSWORD.`);
