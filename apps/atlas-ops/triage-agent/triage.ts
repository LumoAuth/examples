// Atlas Ops Triage Agent — runs in GitHub Actions without any stored secret.
//
// 1. Requests a short-lived GitHub Actions OIDC token whose audience is this agent.
// 2. Exchanges it at LumoAuth's workload attestation endpoint with a fresh in-memory
//    DPoP key (RFC 9449), receiving a 15-minute DPoP-bound access token.
// 3. Evaluates the checkout error-rate alert through a structured triage graph.
// 4. Reports LLM token and USD usage to LumoAuth's agent budget endpoint and stops
//    if the daily limit is reached.
// 5. Sends the rollback recommendation to the Kubernetes deploy agent.

import fs from 'node:fs';
import {
  attestWorkload,
  DpopProofSigner,
  fetchWithDpop,
  LumoAuthBudgetExceededError,
  LumoAuthRateLimitError,
} from '@lumoauth/agent';
import { FlowTracer, inspectSafeJwtClaims } from './tracer.js';

interface TriageState {
  incidentId: string;
  service: string;
  errorRatePct: number;
  suspectRevision: string;
  targetRevision: string;
  rootCause: string;
  modelTokensUsed: number;
  modelCostUsd: number;
  shouldRollback: boolean;
}

const lumoUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID || '';
const agentId = process.env.TRIAGE_AGENT_ID || '';
const deployAgentUrl = (process.env.DEPLOY_AGENT_URL || 'http://localhost:8081').replace(/\/+$/, '');
const remediationUrl = (process.env.REMEDIATION_SERVICE_URL || 'http://localhost:8080').replace(/\/+$/, '');

if (!orgId || !agentId) {
  console.error('Missing LUMOAUTH_ORG_ID or TRIAGE_AGENT_ID.');
  console.error(`Run "npm run seed" at the app root or check ${lumoUrl}/orgs/${orgId || '<org>'}/portal/agents`);
  process.exit(1);
}

const apiBase = `${lumoUrl}/orgs/${orgId}/api/v1`;
const agentAudience = `${apiBase}/agents/${agentId}`;
const tracer = new FlowTracer();

/** Fetches a fresh platform OIDC JWT from GitHub Actions, or from a local projected token file. */
async function acquirePlatformOidcToken(): Promise<string> {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;

  if (requestUrl && requestToken) {
    const oidcUrl = new URL(requestUrl);
    oidcUrl.searchParams.set('audience', agentAudience);
    const res = await fetch(oidcUrl, {
      headers: { Authorization: `Bearer ${requestToken}`, Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`GitHub OIDC token request failed with HTTP ${res.status}`);
    }
    const data = (await res.json()) as { value?: string };
    if (!data.value) throw new Error('GitHub OIDC response did not contain a token value');
    return data.value;
  }

  const tokenFile = process.env.WORKLOAD_TOKEN_FILE;
  if (tokenFile && fs.existsSync(tokenFile)) {
    return fs.readFileSync(tokenFile, 'utf8').trim();
  }

  throw new Error(
    'No workload OIDC token source found. Run inside GitHub Actions with "permissions: id-token: write" ' +
      'or set WORKLOAD_TOKEN_FILE for local testing.',
  );
}

/** Deterministic triage graph (mirrors LangGraph node transitions: alert -> logs -> deploy diff). */
async function runTriageGraph(): Promise<TriageState> {
  const incidentId = process.env.INCIDENT_ID || 'INC-0300';
  let currentRevision = 'v2.14.3';
  let previousRevision = 'v2.14.2';
  let errorRatePct = 8.4;

  try {
    const res = await fetch(`${remediationUrl}/api/deployments`);
    if (res.ok) {
      const data = (await res.json()) as {
        deployments?: Array<{ service: string; current_revision: string; previous_revision: string; error_rate_pct: number }>;
        alerts?: Array<{ id: string; suspect_revision: string; target_revision: string }>;
      };
      const staging = data.deployments?.find((d) => d.service === 'checkout-staging');
      if (staging) {
        currentRevision = staging.current_revision;
        previousRevision = staging.previous_revision;
        errorRatePct = staging.error_rate_pct || errorRatePct;
      }
    }
  } catch {
    // Continue with default alert snapshot when remediation-service is unreachable from CI.
  }

  // Node 1: inspect alert & log burst -> Node 2: correlate release -> Node 3: decide rollback.
  return {
    incidentId,
    service: 'checkout',
    errorRatePct,
    suspectRevision: currentRevision,
    targetRevision: previousRevision,
    rootCause: `Null pointer spike in payment intent serializer introduced in ${currentRevision}`,
    modelTokensUsed: 2400,
    modelCostUsd: 0.018,
    shouldRollback: currentRevision !== previousRevision,
  };
}

async function main(): Promise<void> {
  // 1. Generate an in-memory DPoP keypair for this workflow run (never written to disk).
  const dpop = DpopProofSigner.generate('ES256');

  // 2. Exchange the GitHub Actions OIDC token for a 15-minute DPoP-bound LumoAuth token.
  // Passing a function lets attestWorkload fetch a fresh OIDC token if LumoAuth sends use_dpop_nonce.
  let attested;
  try {
    attested = await attestWorkload({
      baseUrl: lumoUrl,
      orgId,
      agentId,
      attestationToken: acquirePlatformOidcToken,
      dpop,
    });
  } catch (err) {
    if (err instanceof LumoAuthBudgetExceededError) {
      tracer.record({
        title: 'Workload attestation blocked by daily budget',
        method: 'POST',
        url: `${apiBase}/agents/${agentId}/attest`,
        status: 429,
        note: `Budget is exhausted. Retry after ${err.retryAfter ?? 60} seconds.`,
        docsHref: 'https://docs.lumoauth.dev/agents/registry',
      });
      process.exit(1);
    }
    throw err;
  }

  tracer.record({
    title: 'Exchange GitHub Actions OIDC token for a DPoP-bound LumoAuth token',
    method: 'POST',
    url: `${apiBase}/agents/${agentId}/attest`,
    status: 200,
    note: `Verified workload ${String(attested.identity.subject ?? 'github')} without any stored secret. Issued ${attested.tokenType} token valid for ${attested.expiresIn ?? 900}s (cnf.jkt=${dpop.thumbprint}).`,
    claims: inspectSafeJwtClaims(attested.accessToken),
    docsHref: 'https://docs.lumoauth.dev/agents/workload-federation',
  });

  // 3. Confirm active agent status and capabilities with the DPoP-bound token.
  const meUrl = `${apiBase}/agents/me`;
  const meRes = await fetchWithDpop(
    fetch,
    meUrl,
    { method: 'GET', headers: { Accept: 'application/json' } },
    dpop,
    { accessToken: attested.accessToken },
  );
  const meBody = (await meRes.json()) as { identity?: { agent_id?: string; status?: string }; capabilities?: string[] };
  tracer.record({
    title: 'Verify agent identity and capabilities',
    method: 'GET',
    url: meUrl,
    status: meRes.status,
    note: `Confirmed active agent ${meBody.identity?.agent_id ?? agentId} (${meBody.identity?.status ?? 'unknown'}) with capabilities: ${(meBody.capabilities ?? []).join(', ')}.`,
    docsHref: 'https://docs.lumoauth.dev/agents/attestation',
  });
  if (!meRes.ok) {
    throw new Error(`GET /agents/me failed with HTTP ${meRes.status}`);
  }

  // 4. Run the triage graph on the 03:00 checkout incident.
  const triage = await runTriageGraph();
  console.log(`\nTriage conclusion for ${triage.incidentId}: ${triage.rootCause}`);

  // 5. Report language model token and USD usage to LumoAuth's agent budget tracker.
  const usageUrl = `${apiBase}/agents/me/usage`;
  const usageRes = await fetchWithDpop(
    fetch,
    usageUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ tokens: triage.modelTokensUsed, cost_usd: triage.modelCostUsd }),
    },
    dpop,
    { accessToken: attested.accessToken },
  );
  const usageBody = (await usageRes.json()) as {
    budget?: { tokens_used_today?: number; max_tokens_per_day?: number; cost_today_usd?: number; max_cost_per_day_usd?: number; exhausted?: boolean };
  };
  const budget = usageBody.budget ?? {};

  tracer.record({
    title: 'Report model tokens and cost against daily agent budget',
    method: 'POST',
    url: usageUrl,
    status: usageRes.status,
    note: `Reported ${triage.modelTokensUsed} tokens ($${triage.modelCostUsd.toFixed(3)}). Today's usage: ${budget.tokens_used_today ?? triage.modelTokensUsed}/${budget.max_tokens_per_day ?? 25000} tokens, exhausted=${String(Boolean(budget.exhausted))}.`,
    docsHref: 'https://docs.lumoauth.dev/agents/registry',
  });

  if (budget.exhausted) {
    console.log('Daily budget reached. Stopping before dispatching rollback so runaway runs cannot continue.');
    return;
  }

  // 6. Ask LumoAuth preflight Ask API before handing off to the deploy agent.
  const askUrl = `${apiBase}/agents/ask`;
  const askRes = await fetchWithDpop(
    fetch,
    askUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        action: 'incidents:triage',
        context: { incident_id: triage.incidentId, service: triage.service },
      }),
    },
    dpop,
    { accessToken: attested.accessToken },
  );
  if (askRes.status === 429) {
    const retryAfter = askRes.headers.get('Retry-After') ?? '60';
    throw new LumoAuthRateLimitError('Daily agent budget exceeded', Number(retryAfter));
  }
  const askBody = (await askRes.json()) as { allowed?: boolean; reason?: string };
  tracer.record({
    title: 'Check Ask API policy before dispatching incident',
    method: 'POST',
    url: askUrl,
    status: askRes.status,
    note: `Ask API decision for incidents:triage -> allowed=${String(askBody.allowed)} (${askBody.reason ?? 'ok'}).`,
    docsHref: 'https://docs.lumoauth.dev/agents/ask-api',
  });
  if (!askBody.allowed) {
    throw new Error(`Ask API refused incidents:triage: ${askBody.reason ?? 'denied'}`);
  }

  // 7. Hand off the triaged incident to the Kubernetes deploy agent.
  const dispatchUrl = `${deployAgentUrl}/incidents`;
  const dispatchRes = await fetch(dispatchUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      incident_id: triage.incidentId,
      service: triage.service,
      suspect_revision: triage.suspectRevision,
      target_revision: triage.targetRevision,
      root_cause: triage.rootCause,
      triaged_by: agentId,
    }),
  });
  tracer.record({
    title: 'Dispatch rollback plan to Kubernetes deploy agent',
    method: 'POST',
    url: dispatchUrl,
    status: dispatchRes.status,
    note: `Handed off ${triage.incidentId} (${triage.suspectRevision} -> ${triage.targetRevision}) to Atlas Deploy Agent.`,
    docsHref: 'https://docs.lumoauth.dev/agents/workload-federation',
  });
}

main().catch((err) => {
  console.error(`Triage agent failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
