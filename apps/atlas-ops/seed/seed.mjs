#!/usr/bin/env node
// Creates everything that Atlas Ops needs in your LumoAuth organization.
// A second run updates the two agents and creates no duplicates.
//
//   npm run seed

import { randomBytes } from 'node:crypto';
import { call, ensure, org, portalUrl, printEnv, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig(['K8S_ISSUER']);

const setting = (name, fallback = '') => (process.env[name] ?? '').trim() || fallback;

const ownerEmail = setting('AGENT_OWNER_EMAIL', 'elena.vance@northwind-labs.example.com');
const oncallEmail = setting('ONCALL_ENGINEER_EMAIL', 'marcus.okafor@northwind-labs.example.com');
const triageProvider = setting('TRIAGE_WORKLOAD_PROVIDER', 'k8s');
const remediationResource = setting('REMEDIATION_RESOURCE_URI', 'https://remediation.northwind-labs.example.com');
const remediationPublicUrl = setting('REMEDIATION_PUBLIC_URL').replace(/\/+$/, '');
const alertWebhookUrl = setting('ALERT_WEBHOOK_URL');

if (ownerEmail.toLowerCase() === oncallEmail.toLowerCase()) {
  console.error('AGENT_OWNER_EMAIL and ONCALL_ENGINEER_EMAIL must be two people: the owner of an agent cannot approve its requests.');
  process.exit(1);
}

const kubernetes = (serviceAccount) => {
  const namespace = setting('K8S_NAMESPACE', 'atlas-ops');
  return {
    workloadIdentityProvider: 'k8s',
    workloadIdentity: `k8s:${namespace}/${serviceAccount}`,
    workloadIdentityConfig: { issuer: setting('K8S_ISSUER').replace(/\/+$/, ''), namespace, service_account: serviceAccount },
  };
};

const github = (repository, ref) => ({
  workloadIdentityProvider: 'github',
  workloadIdentity: `github:${repository}:${ref}`,
  workloadIdentityConfig: { repository, ref },
});

console.log(`Seeding Atlas Ops in organization "${org}" (${url})...\n`);

// 1. The permission to operate the fleet, and a role that carries it.
await ensure('/admin/permissions', (p) => p.slug === 'fleet.operate', {
  name: 'Operate the fleet',
  slug: 'fleet.operate',
  description: 'Use the Fleet Console and approve production rollbacks.',
});
const { item: role } = await ensure('/admin/roles', (r) => r.slug === 'fleet-operator', {
  name: 'Fleet operator',
  slug: 'fleet-operator',
  description: 'Operates the agents of Atlas Ops.',
});
await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: ['fleet.operate'] });

// 2. Two people. Only the engineer on call is a fleet operator.
const owner = await person('Elena Vance', ownerEmail);
const oncall = await person('Marcus Okafor', oncallEmail);
await call('POST', `/admin/users/${oncall.id}/roles`, { roleId: role.id });

// 3. Two agents that prove where they run. Neither of them has a secret.
const triageAgent = await agent('Atlas Triage Agent', {
  description: 'Reads the checkout alert and finds the release that caused it.',
  capabilities: ['deployments:read', 'incidents:triage'],
  ...(triageProvider === 'github'
    ? github(setting('GITHUB_REPO', 'northwind-labs/atlas-ops'), setting('GITHUB_BRANCH_REF', 'refs/heads/main'))
    : kubernetes(setting('K8S_TRIAGE_SERVICE_ACCOUNT', 'atlas-triage'))),
  budgetPolicy: { max_tokens_per_day: 25000, max_cost_per_day_usd: 2.5, max_api_calls_per_hour: 120 },
});
const deployAgent = await agent('Atlas Deploy Agent', {
  description: 'Rolls back staging by itself and asks the engineer on call before production.',
  capabilities: ['deployments:rollback'],
  ...kubernetes(setting('K8S_DEPLOY_SERVICE_ACCOUNT', 'atlas-deploy')),
  // It may ask a person for approval, so it needs an owner who answers for it.
  canActOnBehalfOfUsers: true,
  ownerId: String(owner.id),
  budgetPolicy: { max_api_calls_per_day: 2000 },
});

// 4. The public client of the Fleet Console: authorization code with PKCE, no secret.
const { item: consoleClient, created: consoleCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Atlas Ops Fleet Console',
  {
    name: 'Atlas Ops Fleet Console',
    isConfidential: false,
    requiresPkce: true,
    grantTypes: ['authorization_code', 'refresh_token'],
    redirectUris: ['http://localhost:5173/auth/callback'],
    postLogoutRedirectUris: ['http://localhost:5173/'],
    allowedOrigins: ['http://localhost:5173'],
    scopes: ['openid', 'profile', 'email', 'offline_access'],
    accessTokenFormat: 'jwt',
  },
);
console.log(`Fleet Console client (${consoleCreated ? 'created' : 'found'}): ${consoleClient.clientId}`);

// 5. Optional: alerts about the fleet to your own endpoint.
if (alertWebhookUrl.startsWith('https://')) {
  const { item: webhook, created } = await ensure('/admin/webhooks', (w) => w.url === alertWebhookUrl, {
    url: alertWebhookUrl,
    events: ['agent.revoked', 'agent.budget_exhausted', 'agent.attestation.rejected', 'threat.incident.opened'],
    isActive: true,
  });
  console.log(`Alert webhook (${created ? 'created' : 'found'}): ${alertWebhookUrl}`);
  // The signing secret is shown once, when the webhook is created.
  if (created && webhook.secret) console.log(`  Signing secret (shown once): ${webhook.secret}`);
}

await printPortalSteps();

printEnv({
  TRIAGE_AGENT_ID: triageAgent.agentId,
  DEPLOY_AGENT_ID: deployAgent.agentId,
  CONSOLE_CLIENT_ID: consoleClient.clientId,
});

async function person(name, email) {
  const password = `${randomBytes(12).toString('base64url')}-Aa1`;
  const { item, created } = await ensure('/admin/users', (u) => u.email === email, {
    email,
    name,
    password,
    emailVerified: true,
  });
  console.log(created ? `${name} (created): ${email}  password, shown once: ${password}` : `${name} (found): ${email}`);
  return item;
}

async function agent(name, config) {
  const settings = { ...config, dpopBoundAccessTokens: true };
  const { item, created } = await ensure('/admin/agents', (a) => a.name === name, {
    name,
    identityType: 'workload',
    ...settings,
  });
  const { data } = created ? { data: item } : await call('PATCH', `/admin/agents/${item.agentId}`, settings);
  console.log(`${name} (${created ? 'created' : 'updated'}): ${data.agentId} runs as ${data.workloadIdentity}`);
  return data;
}

// LumoAuth has no API for relationships, and an API key cannot create an event
// stream. Both are a short form in the portal.
async function printPortalSteps() {
  const subject = `agent:${deployAgent.agentId}`;
  const services = ['checkout-staging', 'checkout-prod'];
  const missing = [];
  for (const service of services) {
    const answer = await call('POST', '/zanzibar/check', { object: `service:${service}`, relation: 'deployer', user: subject });
    if (!answer.allowed) missing.push(service);
  }
  if (missing.length === 0) {
    console.log(`Relationships (found): ${subject} is a deployer of ${services.join(' and ')}`);
  } else {
    console.log('\nCreate the relationships in the portal:');
    console.log(`  1. Open ${portalUrl('zanzibar/namespaces/create')}`);
    console.log('     Name: service');
    console.log('     Schema: {"relations":{"deployer":{"_this":{"relation":"deployer"}}}}');
    console.log(`  2. Open ${portalUrl('zanzibar/tuples/create')} and add a tuple for each service:`);
    for (const service of missing) {
      console.log(`     Object: service / ${service}   Relation: deployer   User: agent / ${deployAgent.agentId}`);
    }
  }
  if (remediationPublicUrl.startsWith('https://')) {
    console.log('\nCreate the stream for security events in the portal, unless it exists:');
    console.log(`  Open ${portalUrl('agent-guard/security-signals')} and select Create stream.`);
    console.log(`     Delivery endpoint: ${remediationPublicUrl}/ssf/events`);
    console.log(`     Audience: ${setting('SSF_AUDIENCE', remediationResource)}`);
    console.log('     Authorization token: the value of SSF_BEARER_TOKEN in .env');
  } else {
    console.log('\nNo security events yet: set REMEDIATION_PUBLIC_URL to a public HTTPS address and run the seed again.');
  }
}
