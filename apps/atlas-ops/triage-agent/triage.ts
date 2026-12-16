// Atlas Triage Agent: one run for one alert, in GitHub Actions or as a Kubernetes Job.
//
// 1. Proves where it runs with the OIDC token of the platform, and receives a
//    LumoAuth access token that is bound to a key in memory (DPoP).
// 2. Reads the alert and the deployments from the remediation service.
// 3. Reports the model usage of this run, and stops when the daily budget is used up.
// 4. Hands the incident to the deploy agent and waits for the result.

import fs from 'node:fs';
import { attestWorkload, DpopProofSigner, fetchWithDpop } from '@lumoauth/agent';
import { trace } from './tracer.js';

interface Deployment {
  service: string;
  current_revision: string;
  previous_revision: string;
  error_rate_pct: number;
}

interface Alert {
  id: string;
  summary: string;
  status: string;
}

interface Finding {
  targetRevision: string;
  rootCause: string;
}

const setting = (name: string, fallback = ''): string => (process.env[name] ?? '').trim() || fallback;
const lumoUrl = setting('LUMOAUTH_URL', 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = setting('LUMOAUTH_ORG_ID');
const agentId = setting('TRIAGE_AGENT_ID');
const remediationUrl = setting('REMEDIATION_SERVICE_URL', 'http://localhost:8080').replace(/\/+$/, '');
const remediationResource = setting('REMEDIATION_RESOURCE_URI', 'https://remediation.northwind-labs.example.com');
const deployAgentUrl = setting('DEPLOY_AGENT_URL', 'http://localhost:8081').replace(/\/+$/, '');
const deployAgentResource = setting('DEPLOY_AGENT_RESOURCE_URI', 'https://deploy-agent.northwind-labs.example.com');
const apiBase = `${lumoUrl}/orgs/${orgId}/api/v1`;

// The key exists only in the memory of this run.
const dpop = DpopProofSigner.generate('ES256');

async function main(): Promise<void> {
  if (!orgId || !agentId) throw new Error('Set LUMOAUTH_ORG_ID and TRIAGE_AGENT_ID. `npm run seed` prints the agent ID.');

  // 1. No secret: the platform vouches for this run.
  const attested = await attestWorkload({ baseUrl: lumoUrl, orgId, agentId, attestationToken: platformToken, dpop });
  const agentToken = attested.accessToken;
  trace({
    title: 'Exchange the platform token for a LumoAuth token',
    method: 'POST',
    url: `${apiBase}/agents/${agentId}/attest`,
    status: 200,
    note: `LumoAuth verified the workload ${String(attested.identity.subject)}. No secret was sent.`,
    token: agentToken,
    docs: 'https://docs.lumoauth.dev/agents/workload-federation',
  });

  // 2. Read the alert with a token that only the remediation service accepts.
  const readToken = await tokenFor(agentToken, remediationResource, 'deployments:read');
  const state = await send<{ deployments: Deployment[]; alerts: Alert[] }>('GET', `${remediationUrl}/api/deployments`, readToken);
  const alert = state.body.alerts?.find((a) => a.status === 'open');
  trace({
    title: 'Read the alert and the deployments',
    method: 'GET',
    url: `${remediationUrl}/api/deployments`,
    status: state.status,
    note: alert ? `${alert.id}: ${alert.summary}` : 'There is no open alert.',
    token: readToken,
    docs: 'https://docs.lumoauth.dev/oauth/resource-indicators',
  });
  expectOk(state, 'The remediation service');
  if (!alert) return;

  const finding = analyze(state.body.deployments);
  if (!finding) {
    console.log('\nNo release explains the alert. Nothing to roll back.');
    return;
  }
  console.log(`\nTriage of ${alert.id}: ${finding.rootCause}`);

  // 3. Sample numbers: this example has rules in place of a model. Report what your model call used.
  const usage = { tokens: Number(setting('TRIAGE_MODEL_TOKENS', '2400')), cost_usd: Number(setting('TRIAGE_MODEL_COST_USD', '0.018')) };
  const reported = await send<{ budget?: { tokens_used_today?: number; max_tokens_per_day?: number; exhausted?: boolean } }>(
    'POST',
    `${apiBase}/agents/me/usage`,
    agentToken,
    usage,
  );
  const budget = reported.body.budget;
  trace({
    title: 'Report the model usage',
    method: 'POST',
    url: `${apiBase}/agents/me/usage`,
    status: reported.status,
    note: `${budget?.tokens_used_today} of ${budget?.max_tokens_per_day} tokens used today.`,
    docs: 'https://docs.lumoauth.dev/agents/registry',
  });
  expectOk(reported, 'LumoAuth');
  if (budget?.exhausted) throw new Error('The daily budget is used up. LumoAuth refuses this agent with HTTP 429 until the limit resets.');

  // 4. A token for the deploy agent, which accepts this agent and no other.
  const dispatchToken = await tokenFor(agentToken, deployAgentResource, 'incidents:triage');
  const dispatched = await send('POST', `${deployAgentUrl}/incidents`, dispatchToken, {
    incident_id: alert.id,
    target_revision: finding.targetRevision,
    root_cause: finding.rootCause,
  });
  trace({
    title: 'Hand the incident to the deploy agent',
    method: 'POST',
    url: `${deployAgentUrl}/incidents`,
    status: dispatched.status,
    note: 'The deploy agent works on it now. Production waits for the engineer on call.',
    token: dispatchToken,
    docs: 'https://docs.lumoauth.dev/oauth/resource-indicators',
  });
  expectOk(dispatched, 'The deploy agent');

  const deadline = Date.now() + 14 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const result = await send<{ status: string }>('GET', `${deployAgentUrl}/incidents/${alert.id}`, dispatchToken);
    expectOk(result, 'The deploy agent');
    if (result.body.status === 'running') continue;
    console.log(`\nResult of ${alert.id}: ${JSON.stringify(result.body)}`);
    if (result.body.status !== 'finished') process.exitCode = 1;
    return;
  }
  throw new Error('The deploy agent did not finish within 14 minutes.');
}

/** Rules in place of a model: which release explains the errors? */
function analyze(deployments: Deployment[]): Finding | undefined {
  const broken = deployments.filter((d) => d.error_rate_pct > 2 && d.current_revision !== d.previous_revision);
  if (broken.length === 0) return undefined;
  return {
    targetRevision: broken[0].previous_revision,
    rootCause: `Errors rose on ${broken.map((d) => d.service).join(' and ')} with release ${broken[0].current_revision}.`,
  };
}

/** The OIDC token of the platform: from GitHub Actions, or from the file that Kubernetes mounts. */
async function platformToken(): Promise<string> {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  if (requestUrl) {
    const url = new URL(requestUrl);
    url.searchParams.set('audience', `${apiBase}/agents/${agentId}`);
    const answer = await fetch(url, { headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status} to the request for an OIDC token.`);
    return ((await answer.json()) as { value: string }).value;
  }
  const file = setting('WORKLOAD_TOKEN_FILE');
  if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  throw new Error('No platform token. Run this in GitHub Actions with `id-token: write`, or set WORKLOAD_TOKEN_FILE.');
}

/** Exchange the agent's token for one with a single audience and a single scope. */
async function tokenFor(subjectToken: string, resource: string, scope: string): Promise<string> {
  const answer = await fetchWithDpop(
    fetch,
    `${apiBase}/oauth/token`,
    {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: subjectToken,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        resource,
        scope,
      }),
    },
    dpop,
  );
  const body = (await answer.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!answer.ok || !body.access_token) throw new Error(`No token for ${resource}: ${body.error} ${body.error_description ?? ''}`);
  return body.access_token;
}

/** Call an API with a DPoP-bound token. */
async function send<T = unknown>(method: string, url: string, accessToken: string, json?: unknown): Promise<{ status: number; body: T }> {
  const answer = await fetchWithDpop(
    fetch,
    url,
    {
      method,
      headers: { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}) },
      body: json ? JSON.stringify(json) : undefined,
    },
    dpop,
    { accessToken },
  );
  return { status: answer.status, body: (await answer.json().catch(() => ({}))) as T };
}

function expectOk(answer: { status: number; body: unknown }, who: string): void {
  if (answer.status >= 400) throw new Error(`${who} answered ${answer.status}: ${JSON.stringify(answer.body)}`);
}

main().catch((error) => {
  console.error(`\nThe triage agent stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
