// Idempotent seed script for Research Crew (Northwind Labs Market Research Desk).
//
// Creates:
//   1. Custom scopes: documents:read, warehouse:query, reports:write
//   2. Organization auth setting: txn_tokens_enabled = true
//   3. Public OAuth application "Northwind Research Desk" for the analyst sign-in
//   4. Confidential OAuth application "Northwind Document Service" with token exchange enabled
//   5. Four agents with distinct capabilities, individual budgets, and user delegation:
//      - Research Coordinator (documents:read, warehouse:query, reports:write)
//      - Document Searcher    (documents:read only)
//      - Warehouse Reader     (warehouse:query only)
//      - Report Writer        (reports:write only — NO read capability)
//
// Run:
//   npm run seed
//   node seed/seed.mjs --rotate-secrets   # optional: rotate existing client/agent secrets
import { call, ensure, org, printEnv, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig();

const rotateSecrets = process.argv.includes('--rotate-secrets');
const webPort = process.env.WEB_PORT || '5173';
const signinPort = process.env.SIGNIN_PORT || '3000';
const documentAudience =
  process.env.DOCUMENT_SERVICE_AUDIENCE || 'https://documents.northwind.example.com';

const SCOPES = [
  ['documents:read', 'Read internal Northwind Labs market research documents.'],
  ['warehouse:query', 'Query aggregated revenue and shipment data from the warehouse.'],
  ['reports:write', 'Publish finished Northwind Labs market research reports.'],
];

const AGENT_SPECS = [
  {
    envPrefix: 'COORDINATOR',
    name: 'Research Coordinator',
    description:
      'Splits an analyst market research request and delegates narrowed tokens to specialist agents.',
    capabilities: ['documents:read', 'warehouse:query', 'reports:write'],
    budgetPolicy: {
      max_api_calls_per_hour: 600,
      max_tokens_per_day: 60000,
      max_cost_per_day_usd: 3,
    },
    a2aSkill: 'coordinate-research | Coordinate research | Splits a report request across specialists',
  },
  {
    envPrefix: 'SEARCHER',
    name: 'Document Searcher',
    description:
      'Searches internal Northwind Labs research briefs. Holds documents:read and nothing else.',
    capabilities: ['documents:read'],
    budgetPolicy: {
      max_api_calls_per_hour: 300,
      max_tokens_per_day: 25000,
      max_cost_per_day_usd: 1.25,
    },
    a2aSkill: 'search-documents | Search documents | Finds internal market briefs',
  },
  {
    envPrefix: 'WAREHOUSE_READER',
    name: 'Warehouse Reader',
    description:
      'Queries aggregated Northwind Labs shipment and revenue metrics from the data warehouse.',
    capabilities: ['warehouse:query'],
    budgetPolicy: {
      max_api_calls_per_hour: 300,
      max_tokens_per_day: 20000,
      max_cost_per_day_usd: 1,
    },
    a2aSkill: 'query-warehouse | Query warehouse | Reads regional shipment and revenue aggregates',
  },
  {
    envPrefix: 'WRITER',
    name: 'Report Writer',
    description:
      'Drafts and saves market research reports. Holds reports:write only and cannot read documents.',
    capabilities: ['reports:write'],
    budgetPolicy: {
      max_api_calls_per_hour: 300,
      max_tokens_per_day: 30000,
      max_cost_per_day_usd: 1.5,
    },
    a2aSkill: 'write-report | Write report | Compiles findings into a market report',
  },
];

console.log(`Seeding Research Crew in organization "${org}" at ${url}...`);

// 1. Custom OAuth scopes shared by the analyst sign-in, agents, and document service.
for (const [name, description] of SCOPES) {
  const { created } = await ensure('/admin/scopes', (s) => s.name === name, { name, description });
  console.log(`  Scope "${name}": ${created ? 'created' : 'already exists'}`);
}

// 2. Enable short-lived RFC Transaction Tokens for the organization.
await call('PATCH', '/admin/settings/auth', { txn_tokens_enabled: true });
console.log('  Organization setting txn_tokens_enabled: enabled');

// 3. Public OAuth application for the analyst sign-in (Web UI + CLI helper).
const analystScopes = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'documents:read',
  'warehouse:query',
  'reports:write',
];
const analystRedirectUris = [
  `http://localhost:${webPort}/callback`,
  `http://localhost:${signinPort}/auth/callback`,
];
const analystOrigins = [`http://localhost:${webPort}`];
const analystSignOutUris = [`http://localhost:${webPort}/`];

const { item: analystClient, created: analystCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Northwind Research Desk',
  {
    name: 'Northwind Research Desk',
    isConfidential: false,
    requiresPkce: true,
    grantTypes: ['authorization_code', 'refresh_token'],
    redirectUris: analystRedirectUris,
    postLogoutRedirectUris: analystSignOutUris,
    allowedOrigins: analystOrigins,
    scopes: analystScopes,
    accessTokenFormat: 'jwt',
  },
);
await call('PATCH', `/admin/clients/${analystClient.clientId}`, {
  redirectUris: analystRedirectUris,
  postLogoutRedirectUris: analystSignOutUris,
  allowedOrigins: analystOrigins,
  scopes: analystScopes,
  accessTokenFormat: 'jwt',
});
console.log(
  `  Analyst app "Northwind Research Desk" (${analystClient.clientId}): ${analystCreated ? 'created' : 'updated'}`,
);

// 4. Confidential OAuth application representing the Document Service gateway.
//    It exchanges incoming delegated access tokens for short-lived Transaction Tokens.
const { item: docClient, created: docCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Northwind Document Service',
  {
    name: 'Northwind Document Service',
    isConfidential: true,
    grantTypes: ['client_credentials'],
    scopes: ['documents:read', 'warehouse:query', 'reports:write'],
    tokenExchangeEnabled: true,
  },
);
await call('PATCH', `/admin/clients/${docClient.clientId}`, {
  scopes: ['documents:read', 'warehouse:query', 'reports:write'],
  tokenExchangeEnabled: true,
});

let docSecret = docClient.secret;
if (!docSecret && rotateSecrets) {
  docSecret = (await call('POST', `/admin/clients/${docClient.clientId}/rotate-secret`)).data
    .secret;
}
console.log(
  `  Resource gateway "Northwind Document Service" (${docClient.clientId}): ${docCreated ? 'created' : 'updated'}`,
);

// 5. Register the four agents with distinct capabilities and budgets.
const envOutput = {
  LUMOAUTH_URL: url,
  LUMOAUTH_ORG_ID: org,
  LUMOAUTH_CLIENT_ID: analystClient.clientId,
  VITE_LUMOAUTH_URL: url,
  VITE_LUMOAUTH_ORG_ID: org,
  VITE_LUMOAUTH_CLIENT_ID: analystClient.clientId,
  DOCUMENT_SERVICE_AUDIENCE: documentAudience,
  DOCUMENT_SERVICE_CLIENT_ID: docClient.clientId,
  ...(docSecret ? { DOCUMENT_SERVICE_CLIENT_SECRET: docSecret } : {}),
};

const cardLinks = [];
let reusedSecrets = !docSecret;

for (const spec of AGENT_SPECS) {
  const { item: agent, created } = await ensure(
    '/admin/agents',
    (a) => a.name === spec.name,
    {
      name: spec.name,
      description: spec.description,
      identityType: 'client_secret',
      capabilities: spec.capabilities,
      budgetPolicy: spec.budgetPolicy,
      canActOnBehalfOfUsers: true,
    },
  );

  // Keep capabilities, scopes, budgets, and delegation aligned on re-runs.
  await call('PATCH', `/admin/agents/${agent.agentId}`, {
    description: spec.description,
    capabilities: spec.capabilities,
    budgetPolicy: spec.budgetPolicy,
    canActOnBehalfOfUsers: true,
  });
  await call('PUT', `/admin/agents/${agent.agentId}/scopes`, { scopes: spec.capabilities });

  let secret = agent.clientSecret;
  if (!secret && rotateSecrets) {
    secret = (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data
      .clientSecret;
  }
  if (!secret) reusedSecrets = true;

  envOutput[`${spec.envPrefix}_CLIENT_ID`] = agent.agentId;
  if (secret) envOutput[`${spec.envPrefix}_CLIENT_SECRET`] = secret;

  cardLinks.push({
    name: spec.name,
    agentId: agent.agentId,
    editUrl: `${url}/orgs/${org}/portal/agents/${agent.id}/edit`,
    a2aUrl: `https://crew.northwind.example.com/a2a/${spec.envPrefix.toLowerCase()}`,
    skill: spec.a2aSkill,
  });

  console.log(
    `  Agent "${spec.name}" (${agent.agentId}): ${created ? 'created' : 'updated'} | capabilities=[${spec.capabilities.join(', ')}]`,
  );
}

printEnv(envOutput);

if (reusedSecrets) {
  console.log(
    '\n# Existing secrets are kept intact on re-runs so your .env keeps working.',
  );
  console.log('# Pass --rotate-secrets if you need freshly generated secrets.');
}

console.log('\n# Optional: publish the agent cards, so that the Coordinator can verify their signatures.');
console.log('# Open each link, fill in the section "A2A agent card", turn on');
console.log('# "Publish at the well-known location", and save.');
for (const entry of cardLinks) {
  console.log(`#   ${entry.name} (${entry.agentId})`);
  console.log(`#     Portal:           ${entry.editUrl}`);
  console.log(`#     A2A endpoint URL: ${entry.a2aUrl}`);
  console.log(`#     A2A skills:       ${entry.skill}`);
}
console.log(
  `\n# Next step: copy the values into .env, then run \`npm run dev\` and sign in at http://localhost:${webPort}.`,
);
