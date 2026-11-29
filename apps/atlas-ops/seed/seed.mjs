#!/usr/bin/env node
// Idempotent seed script for Atlas Ops.
// Creates the workload agents, budgets, users, Fleet Console client, CIBA poller
// client, SSF/CAEP security event stream and alert webhook via the LumoAuth Admin API.
//
//   npm run seed
//
// Running this script a second time updates bindings in place and creates no duplicates.

import { randomBytes } from 'node:crypto';
import { call, ensure, org, portalUrl, printEnv, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig();

const githubRepo = process.env.GITHUB_REPO || 'northwind-labs/atlas-ops';
const githubRef = process.env.GITHUB_BRANCH_REF || 'refs/heads/main';
const workloadProvider = (process.env.WORKLOAD_PROVIDER || 'k8s').toLowerCase();
const k8sIssuer = process.env.K8S_ISSUER || 'https://oidc.cluster.northwind-labs.test';
const k8sNamespace = process.env.K8S_NAMESPACE || 'atlas-ops';
const k8sServiceAccount = process.env.K8S_SERVICE_ACCOUNT || 'atlas-deploy';
const spiffeTrustDomain = process.env.SPIFFE_TRUST_DOMAIN || 'northwind-labs.test';
const spiffeId = process.env.SPIFFE_ID || `spiffe://${spiffeTrustDomain}/ns/${k8sNamespace}/sa/${k8sServiceAccount}`;
const spiffeJwksUri = process.env.SPIFFE_JWKS_URI || `https://spire-oidc.${spiffeTrustDomain}/keys`;
const ownerEmail = process.env.AGENT_OWNER_EMAIL || 'elena.vance@northwind-labs.example.com';
const oncallEmail = process.env.ONCALL_ENGINEER_EMAIL || 'marcus.okafor@northwind-labs.example.com';
const remediationPublicUrl = (process.env.REMEDIATION_PUBLIC_URL || '').replace(/\/+$/, '');
const ssfAudience = process.env.SSF_AUDIENCE || 'https://remediation.northwind-labs.test';
const ssfBearerToken = process.env.SSF_BEARER_TOKEN || '';
const alertWebhookUrl = (process.env.ALERT_WEBHOOK_URL || '').trim();

console.log(`Seeding Atlas Ops in organization "${org}" (${url})...\n`);

// 1. Fictional Northwind Labs users: owner (owns the deploy agent) and engineer on call
//    (approves production rollbacks on their phone — distinct from the agent owner).
const { item: owner } = await ensure('/admin/users', (u) => u.email === ownerEmail, {
  email: ownerEmail,
  name: 'Elena Vance',
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});
const { item: oncall } = await ensure('/admin/users', (u) => u.email === oncallEmail, {
  email: oncallEmail,
  name: 'Marcus Okafor',
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});
console.log(`Users ready: owner=${owner.email}, on-call=${oncall.email}`);

// 2. Workload agent 1: Atlas Triage Agent (GitHub Actions OIDC, no stored secret, daily budget)
const triageBinding = {
  workloadIdentityProvider: 'github',
  workloadIdentityConfig: {
    repository: githubRepo,
    ref: githubRef,
  },
  dpopBoundAccessTokens: true,
  budgetPolicy: {
    max_tokens_per_day: 25000,
    max_cost_per_day_usd: 2.5,
    max_api_calls_per_hour: 120,
  },
};

const { item: triageBase, created: triageCreated } = await ensure(
  '/admin/agents',
  (a) => a.name === 'Atlas Triage Agent',
  {
    name: 'Atlas Triage Agent',
    description: 'Reads checkout alerts and logs from GitHub Actions without a stored secret.',
    identityType: 'workload',
    capabilities: ['alerts:read', 'logs:read', 'deployments:read', 'incidents:triage'],
    ...triageBinding,
  },
);
const { data: triageAgent } = await call('PATCH', `/admin/agents/${triageBase.agentId}`, triageBinding);
console.log(
  `Triage agent (${triageCreated ? 'created' : 'updated'}): ${triageAgent.agentId} -> ${triageAgent.workloadIdentity}`,
);

// 3. Workload agent 2: Atlas Deploy Agent (Kubernetes projected SA token or SPIFFE JWT-SVID)
const deployWorkloadBinding =
  workloadProvider === 'spiffe'
    ? {
        workloadIdentityProvider: 'spiffe',
        workloadIdentity: spiffeId,
        workloadIdentityConfig: {
          trust_domain: spiffeTrustDomain,
          jwks_uri: spiffeJwksUri,
        },
      }
    : {
        workloadIdentityProvider: 'k8s',
        workloadIdentityConfig: {
          issuer: k8sIssuer,
          namespace: k8sNamespace,
          service_account: k8sServiceAccount,
        },
      };

const deployConfig = {
  ...deployWorkloadBinding,
  dpopBoundAccessTokens: true,
  canActOnBehalfOfUsers: true,
  ownerId: String(owner.id),
  budgetPolicy: {
    max_tokens_per_day: 20000,
    max_cost_per_day_usd: 2.0,
    max_api_calls_per_day: 200,
  },
};

const { item: deployBase, created: deployCreated } = await ensure(
  '/admin/agents',
  (a) => a.name === 'Atlas Deploy Agent',
  {
    name: 'Atlas Deploy Agent',
    description: 'Rolls back staging autonomously and requests on-call approval for production.',
    identityType: 'workload',
    capabilities: ['deployments:read', 'deployments:rollback', 'services:rollback'],
    ...deployConfig,
  },
);
const { data: deployAgent } = await call('PATCH', `/admin/agents/${deployBase.agentId}`, deployConfig);
console.log(
  `Deploy agent (${deployCreated ? 'created' : 'updated'}): ${deployAgent.agentId} -> ${deployAgent.workloadIdentity}`,
);

// 4. OAuth public SPA client for the React Fleet Console (Authorization Code + PKCE)
const { item: webClient, created: webCreated } = await ensure(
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
const webClientId = webClient.clientId ?? webClient.client_id;
console.log(`Fleet Console SPA client (${webCreated ? 'created' : 'reused'}): ${webClientId}`);

// 5. Optional confidential OAuth client for CIBA backchannel polling (if plan includes CIBA)
let cibaClientId = '';
let cibaClientSecret = '';
try {
  const { item: cibaClient, created: cibaCreated } = await ensure(
    '/admin/clients',
    (c) => c.name === 'Atlas Ops CIBA Orchestrator',
    {
      name: 'Atlas Ops CIBA Orchestrator',
      isConfidential: true,
      cibaEnabled: true,
      grantTypes: ['urn:openid:params:grant-type:ciba'],
      scopes: ['openid', 'profile', 'email'],
      accessTokenFormat: 'jwt',
    },
  );
  cibaClientId = cibaClient.clientId ?? cibaClient.client_id ?? '';
  cibaClientSecret = cibaClient.secret ?? '';
  console.log(`CIBA client (${cibaCreated ? 'created' : 'reused'}): ${cibaClientId}`);
} catch (err) {
  console.log(`CIBA client skipped (enable CIBA on your plan if needed): ${err.message}`);
}

// 6. SSF / CAEP security event stream to the Go remediation service (RFC 8935 push)
if (remediationPublicUrl.startsWith('https://') && ssfBearerToken && !ssfBearerToken.startsWith('replace-with-')) {
  const endpointUrl = `${remediationPublicUrl}/ssf/events`;
  const { streams = [] } = await call('GET', '/ssf/stream');
  for (const old of streams.filter((s) => s.delivery?.endpoint_url === endpointUrl)) {
    await call('DELETE', `/ssf/stream?stream_id=${encodeURIComponent(old.stream_id)}`);
  }
  const stream = await call('POST', '/ssf/stream', {
    delivery: {
      method: 'urn:ietf:rfc:8935',
      endpoint_url: endpointUrl,
      authorization_token: ssfBearerToken,
    },
    audience: ssfAudience,
    events_requested: [
      'https://schemas.openid.net/secevent/caep/event-type/session-revoked',
      'https://schemas.openid.net/secevent/caep/event-type/token-claims-change',
    ],
  });
  console.log(`SSF/CAEP stream ready: ${stream.stream_id} -> ${endpointUrl}`);
  try {
    await call('POST', '/ssf/verify', { stream_id: stream.stream_id, state: 'atlas-ops-seed' });
    console.log('Requested SSF verification event (state=atlas-ops-seed).');
  } catch (err) {
    console.log(`SSF verification request deferred until remediation service is reachable: ${err.message}`);
  }
} else {
  console.log('\nSSF/CAEP stream not registered yet:');
  console.log('  LumoAuth delivers SSF events only to a public HTTPS URL.');
  console.log('  Expose remediation-service on HTTPS, set REMEDIATION_PUBLIC_URL and SSF_BEARER_TOKEN,');
  console.log('  then re-run `npm run seed`.');
}

// 7. Alert destination webhook (for fleet suspension, budget exhaustion and threat incidents)
if (alertWebhookUrl.startsWith('https://')) {
  const { item: webhook, created: whCreated } = await ensure(
    '/admin/webhooks',
    (w) => w.url === alertWebhookUrl,
    {
      url: alertWebhookUrl,
      events: [
        'agent.revoked',
        'agent.budget_exhausted',
        'agent.attestation.rejected',
        'threat.incident.opened',
      ],
      isActive: true,
    },
  );
  console.log(`Alert webhook (${whCreated ? 'created' : 'reused'}): id=${webhook.id} -> ${alertWebhookUrl}`);
} else {
  console.log('\nAlert destination:');
  console.log('  Set ALERT_WEBHOOK_URL=https://... and re-run `npm run seed` to register an alert webhook,');
  console.log(`  or add a Slack / PagerDuty / Email alert channel in the portal: ${portalUrl('integrations/alert-channels')}`);
}

// 8. Check Zanzibar relationship tuples (created in the portal; LumoAuth has no REST API to write tuples)
const deploySubject = `agent:${deployAgent.agentId}`;
let stagingAllowed = false;
let prodAllowed = false;
try {
  const stagingCheck = await call('POST', '/zanzibar/check', {
    object: 'service:checkout-staging',
    relation: 'deployer',
    user: deploySubject,
  });
  const prodCheck = await call('POST', '/zanzibar/check', {
    object: 'service:checkout-prod',
    relation: 'deployer',
    user: deploySubject,
  });
  stagingAllowed = Boolean(stagingCheck?.allowed);
  prodAllowed = Boolean(prodCheck?.allowed);
} catch (err) {
  console.log(`\nZanzibar check skipped (${err.message}).`);
}

if (stagingAllowed && prodAllowed) {
  console.log(`Zanzibar relationships verified: ${deploySubject} is deployer of checkout-staging and checkout-prod.`);
} else {
  console.log('\nZanzibar relationships needed (create in the portal):');
  console.log(`  Open ${portalUrl('zanzibar')}`);
  console.log('  1. Create namespace "service" with schema:');
  console.log('     {"relations":{"owner":{"_this":{"relation":"owner"}},"deployer":{"union":[{"computed_userset":{"relation":"owner"}},{"_this":{"relation":"deployer"}}]}}}');
  console.log('  2. Add two tuples:');
  console.log(`     - object=service:checkout-staging  relation=deployer  user=${deploySubject}`);
  console.log(`     - object=service:checkout-prod     relation=deployer  user=${deploySubject}`);
}

const triageAudience =
  triageAgent.workloadIdentityConfig?.audience ?? `${url}/orgs/${org}/api/v1/agents/${triageAgent.agentId}`;
const deployAudience =
  deployAgent.workloadIdentityConfig?.audience ?? `${url}/orgs/${org}/api/v1/agents/${deployAgent.agentId}`;

console.log('\nWorkload audiences:');
console.log(`  GitHub Actions (triage): ${triageAudience}`);
console.log(`  Kubernetes pod (deploy): ${deployAudience}`);

printEnv({
  TRIAGE_AGENT_ID: triageAgent.agentId,
  DEPLOY_AGENT_ID: deployAgent.agentId,
  CIBA_CLIENT_ID: cibaClientId,
  CIBA_CLIENT_SECRET: cibaClientSecret,
  VITE_LUMOAUTH_DOMAIN: url,
  VITE_LUMOAUTH_ORG_ID: org,
  VITE_LUMOAUTH_CLIENT_ID: webClientId,
  VITE_TRIAGE_AGENT_ID: triageAgent.agentId,
  VITE_DEPLOY_AGENT_ID: deployAgent.agentId,
});
