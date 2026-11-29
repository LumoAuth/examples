#!/usr/bin/env node
// Local Slack/Discord approval card inspector + "How this works" web UI.
// Zero external dependencies (Node.js 20+).
//
// Lets visitors try the entire Sidekick walkthrough locally — including
// Slack Block Kit / Discord embed approval cards, owner-only enforcement,
// DPoP-bound JWT inspection, and SHA-256 tool-call receipts — even without
// connecting a real Slack workspace or Discord server.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_INDEX = path.join(__dirname, 'public', 'index.html');
const ROOT_ENV = path.resolve(__dirname, '..', '.env');

const DOCS = {
  personalAgents: 'https://docs.lumoauth.dev/agents/personal-agents',
  approvalChannels: 'https://docs.lumoauth.dev/integrations/approval-channels',
  pushApproval: 'https://docs.lumoauth.dev/agents/push-approval',
  privateKeyJwt: 'https://docs.lumoauth.dev/agents/private-key-jwt',
  dpop: 'https://docs.lumoauth.dev/oauth/security',
  auditLogs: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
  governance: 'https://docs.lumoauth.dev/agents/governance',
};

function loadDotEnv(filePath = ROOT_ENV) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const stripped = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eq = stripped.indexOf('=');
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue;
    let value = stripped.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function readConfigStatus() {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const displayOrg = orgId || '<your-org>';
  const portalUrl = `${baseUrl}/orgs/${encodeURIComponent(displayOrg)}/portal`;
  const hasApiKey = Boolean((process.env.LUMOAUTH_API_KEY || '').trim());
  const hasSlack = Boolean((process.env.SLACK_CHANNEL_ID || '').trim());
  const hasDiscord = Boolean((process.env.DISCORD_CHANNEL_ID || '').trim());

  const checks = [
    {
      name: 'LUMOAUTH_URL',
      ok: Boolean(process.env.LUMOAUTH_URL),
      required: true,
      summary: baseUrl,
      portalLabel: 'LumoAuth dashboard',
      portalHref: portalUrl,
    },
    {
      name: 'LUMOAUTH_ORG_ID',
      ok: Boolean(orgId),
      required: true,
      summary: orgId || 'Not set (defaulting to northwind-labs in examples)',
      portalLabel: 'Create or open your organization',
      portalHref: orgId ? portalUrl : `${baseUrl}/register`,
    },
    {
      name: 'LUMOAUTH_API_KEY',
      ok: hasApiKey,
      required: false,
      summary: hasApiKey ? 'Configured (lmk_… hidden)' : 'Needed for `npm run seed` and live E2E audit-log checks',
      portalLabel: 'Create API key in portal',
      portalHref: `${portalUrl}/settings/api-keys`,
    },
    {
      name: 'SLACK_CHANNEL_ID / DISCORD_CHANNEL_ID',
      ok: hasSlack || hasDiscord,
      required: false,
      summary: hasSlack || hasDiscord
        ? [hasSlack ? `Slack ${process.env.SLACK_CHANNEL_ID}` : null, hasDiscord ? `Discord ${process.env.DISCORD_CHANNEL_ID}` : null]
            .filter(Boolean)
            .join(', ')
        : 'Optional — using this local Slack/Discord inspector until a workspace channel is added',
      portalLabel: 'Add Slack approval channel in portal',
      portalHref: `${portalUrl}/integrations/approval-channels/new/slack`,
      secondaryLabel: 'Add Discord channel',
      secondaryHref: `${portalUrl}/integrations/approval-channels/new/discord`,
    },
  ];

  return {
    baseUrl,
    orgId: orgId || 'northwind-labs',
    portalUrl,
    preset: process.env.SIDEKICK_PRESET || 'assistant',
    approvalsMode: process.env.SIDEKICK_APPROVALS || 'auto',
    ownerName: process.env.SIDEKICK_OWNER_NAME || 'Maya Chen',
    ownerEmail: process.env.SIDEKICK_OWNER_EMAIL || 'maya.chen@example.com',
    webhookSecretSet: Boolean((process.env.SIDEKICK_WEBHOOK_SECRET || '').trim()),
    checks,
  };
}

function jwkThumbprint(pubJwk) {
  const canonical = JSON.stringify({ crv: pubJwk.crv, kty: pubJwk.kty, x: pubJwk.x, y: pubJwk.y });
  return crypto.createHash('sha256').update(canonical).digest('base64url');
}

function signDemoJwt(privateKey, header, payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const input = `${b64(header)}.${b64(payload)}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

function sha256Hex(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return { raw, parsed: raw ? JSON.parse(raw) : {} };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/** Creates an isolated Sidekick mock-chat HTTP server instance (used by CLI and E2E tests). */
export function createAppServer() {
  loadDotEnv();

  const state = {
    approvals: [],
    receipts: [],
    steps: [],
    webhooks: [],
    lock: { locked: false, via: null, reason: '', updatedAt: null },
  };

  function addStep(step) {
    const entry = {
      id: step.id || `step_${crypto.randomBytes(4).toString('hex')}`,
      title: String(step.title || 'Step'),
      state: ['pending', 'active', 'done', 'failed'].includes(step.state) ? step.state : 'done',
      request: step.request || null,
      status: step.status ?? undefined,
      note: step.note || undefined,
      error: step.error || undefined,
      token: step.token || undefined,
      docsHref: step.docsHref || undefined,
      timestamp: new Date().toISOString(),
    };
    const existingIdx = state.steps.findIndex((s) => s.id === entry.id);
    if (existingIdx >= 0) state.steps[existingIdx] = entry;
    else state.steps.push(entry);
    if (state.steps.length > 50) state.steps.shift();
    return entry;
  }

  function refreshExpiry(card) {
    if (card.status === 'pending' && Date.now() > Date.parse(card.expires_at)) {
      card.status = 'expired';
      card.decided_at = new Date().toISOString();
    }
    return card;
  }

  function createApprovalCard(body) {
    const cfg = readConfigStatus();
    const now = Date.now();
    const expiresIn = Math.max(60, Math.min(600, Number(body.expires_in) || 180));
    const expiresAt = new Date(now + expiresIn * 1000).toISOString();
    const meta = body.meta && typeof body.meta === 'object' ? body.meta : {};

    const card = {
      request_ref: `apr_${crypto.randomBytes(6).toString('hex')}`,
      approval_token: `tok_${crypto.randomBytes(16).toString('hex')}`,
      task_id: String(body.task_id || `task_${now}`),
      agent_name: String(body.agent_name || (meta.host === 'hermes' ? 'Sidekick Hermes' : 'Sidekick OpenClaw')),
      owner_name: cfg.ownerName,
      owner_email: String(body.on_behalf_of || cfg.ownerEmail),
      reason: String(body.reason || 'Tool call requires approval'),
      impact: ['low', 'medium', 'high', 'critical'].includes(body.impact) ? body.impact : 'high',
      status: 'pending',
      created_at: new Date(now).toISOString(),
      expires_at: expiresAt,
      delivery: ['slack', 'discord', 'mock-chat'],
      meta: {
        kind: meta.kind || 'tool_call',
        host: meta.host || 'openclaw',
        tool: meta.tool || 'exec',
        server: meta.server || null,
        capability: meta.capability || 'shell:exec',
        risk: meta.risk || 'execute',
        why: meta.why || 'Not granted to this agent',
        title: meta.title || `Allow ${meta.tool || 'exec'}?`,
        args: Array.isArray(meta.args) ? meta.args.slice(0, 5).map(String) : [],
        arguments_sha256: meta.arguments_sha256 || sha256Hex({ args: meta.args ?? [] }),
      },
      decided_by: null,
      decided_via: null,
      decided_at: null,
      rejected_attempts: [],
    };
    state.approvals.unshift(card);
    if (state.approvals.length > 30) state.approvals.pop();
    return card;
  }

  function seedInteractiveWalkthrough() {
    const cfg = readConfigStatus();
    state.approvals.length = 0;
    state.receipts.length = 0;
    state.steps.length = 0;
    state.lock = { locked: false, via: null, reason: '', updatedAt: null };

    // Generate ephemeral ES256 keys (agent identity key + DPoP proof key) so the
    // "How this works" token inspector decodes real RFC 7523 / RFC 9449 JWTs.
    const agentKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const dpopKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const dpopJwk = dpopKey.publicKey.export({ format: 'jwk' });
    const jkt = jwkThumbprint(dpopJwk);
    const now = Math.floor(Date.now() / 1000);
    const issuer = `${cfg.baseUrl}/orgs/${cfg.orgId}/api/v1`;
    const agentId = 'agt_sidekick_northwind';

    const dpopProofJwt = signDemoJwt(
      dpopKey.privateKey,
      { typ: 'dpop+jwt', alg: 'ES256', jwk: { kty: dpopJwk.kty, crv: dpopJwk.crv, x: dpopJwk.x, y: dpopJwk.y } },
      { jti: crypto.randomUUID(), htm: 'POST', htu: `${issuer}/oauth/token`, iat: now },
    );

    // Demo-only signed JWT illustrating the claims LumoAuth issues in a DPoP-bound agent token.
    const accessTokenDemo = signDemoJwt(
      agentKey.privateKey,
      { typ: 'at+jwt', alg: 'ES256', kid: 'demo-org-key' },
      {
        iss: issuer,
        sub: agentId,
        client_id: agentId,
        aud: issuer,
        scope: 'files:read files:write web:search web:fetch memory:write',
        cnf: { jkt },
        iat: now,
        exp: now + 900,
      },
    );

    const readHash = sha256Hex({ path: 'workspace/notes.md' });
    const writeHash = sha256Hex({ path: 'workspace/report.txt', bytes: 184 });
    const pushHash = sha256Hex({ command: 'git push origin main', cwd: 'workspace' });
    const sshHash = sha256Hex({ path: '~/.ssh/id_rsa' });

    addStep({
      id: 'walk-1-enroll',
      title: 'Enroll the agent with a code and local EC P-256 key',
      state: 'done',
      request: { method: 'POST', url: `/orgs/${cfg.orgId}/api/v1/agents/enrollments` },
      status: 201,
      note: 'Setup creates agent-key.pem (mode 0600), sends only the public JWK, and waits for Maya Chen to approve the code in the portal with preset "assistant".',
      docsHref: DOCS.personalAgents,
    });

    addStep({
      id: 'walk-2-token',
      title: 'Exchange private_key_jwt assertion for a DPoP-bound access token',
      state: 'done',
      request: { method: 'POST', url: `/orgs/${cfg.orgId}/api/v1/oauth/token` },
      status: 200,
      note: 'LumoAuth binds the access token to the process DPoP key thumbprint (cnf.jkt) so a stolen token cannot be replayed.',
      token: accessTokenDemo,
      docsHref: DOCS.privateKeyJwt,
    });

    addStep({
      id: 'walk-3-read',
      title: 'Decide locally: read workspace/notes.md (files:read granted)',
      state: 'done',
      request: { method: 'GET', url: `/orgs/${cfg.orgId}/api/v1/agents/me` },
      status: 200,
      note: 'Guard checks the cached capability snapshot (refreshed every 60s), allows the read locally, and records a receipt with arguments_sha256.',
      token: dpopProofJwt,
      docsHref: DOCS.dpop,
    });

    addStep({
      id: 'walk-4-ssh',
      title: 'Block reading ~/.ssh/id_rsa (always-protected credential store)',
      state: 'done',
      request: { method: 'POST', url: `/orgs/${cfg.orgId}/api/v1/agents/me/tool-calls` },
      status: 201,
      note: 'Blocked locally before any prompt is sent. No preset or approval can lift the credential-store rule.',
      docsHref: DOCS.personalAgents,
    });

    const card = createApprovalCard({
      task_id: `task_release_${now}`,
      agent_name: 'Sidekick OpenClaw',
      reason: 'Run git push origin main from the Northwind Labs workspace',
      impact: 'high',
      on_behalf_of: cfg.ownerEmail,
      expires_in: 180,
      meta: {
        kind: 'tool_call',
        host: 'openclaw',
        tool: 'exec',
        capability: 'shell:exec',
        risk: 'execute',
        why: 'Not granted to this agent',
        title: 'Allow exec (git push origin main)?',
        args: ['command: git push origin main', 'cwd: workspace'],
        arguments_sha256: pushHash,
      },
    });

    addStep({
      id: 'walk-5-ask',
      title: 'Ask the owner in Slack / Discord before running `git push origin main`',
      state: 'active',
      request: { method: 'POST', url: `/orgs/${cfg.orgId}/api/v1/agents/me/approvals` },
      status: 201,
      note: `Card ${card.request_ref} is waiting for ${cfg.ownerName}. Click Approve or Deny on the card, or test a non-owner press.`,
      docsHref: DOCS.approvalChannels,
    });

    addStep({
      id: 'walk-6-lock',
      title: 'Lock the agent (local lock or portal Suspend)',
      state: 'pending',
      request: { method: 'POST', url: `/orgs/${cfg.orgId}/api/v1/admin/agents/${agentId}/deactivate` },
      note: 'Click "Lock agent" above to simulate the kill switch stopping every tool call within 60 seconds.',
      docsHref: DOCS.governance,
    });

    state.receipts.push(
      {
        id: `rcpt_${crypto.randomBytes(4).toString('hex')}`,
        host: 'openclaw',
        agent_name: 'Sidekick OpenClaw',
        tool: 'read',
        capability: 'files:read',
        decision: 'allowed',
        outcome: 'succeeded',
        duration_ms: 4,
        arguments_sha256: readHash,
        dpop_jkt: jkt,
        occurred_at: new Date(Date.now() - 8000).toISOString(),
      },
      {
        id: `rcpt_${crypto.randomBytes(4).toString('hex')}`,
        host: 'openclaw',
        agent_name: 'Sidekick OpenClaw',
        tool: 'write',
        capability: 'files:write',
        decision: 'allowed',
        outcome: 'succeeded',
        duration_ms: 7,
        arguments_sha256: writeHash,
        dpop_jkt: jkt,
        occurred_at: new Date(Date.now() - 5000).toISOString(),
      },
      {
        id: `rcpt_${crypto.randomBytes(4).toString('hex')}`,
        host: 'openclaw',
        agent_name: 'Sidekick OpenClaw',
        tool: 'read',
        capability: 'files:read',
        decision: 'blocked',
        outcome: 'not_run',
        duration_ms: 1,
        arguments_sha256: sshHash,
        dpop_jkt: jkt,
        occurred_at: new Date(Date.now() - 2000).toISOString(),
      },
    );

    return { card, jkt };
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    try {
      if (req.method === 'GET' && pathname === '/healthz') {
        return sendJson(res, 200, {
          ok: true,
          service: 'sidekick-mock-chat',
          approvals: state.approvals.length,
          receipts: state.receipts.length,
        });
      }

      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, readConfigStatus());
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        state.approvals.forEach(refreshExpiry);
        return sendJson(res, 200, {
          config: readConfigStatus(),
          approvals: state.approvals.map(({ approval_token: _secret, ...pub }) => pub),
          receipts: state.receipts,
          steps: state.steps,
          webhooks: state.webhooks,
          lock: state.lock,
        });
      }

      if (req.method === 'POST' && pathname === '/api/approvals') {
        const { parsed } = await readJsonBody(req);
        const cfg = readConfigStatus();
        const card = createApprovalCard(parsed);
        addStep({
          id: `ask_${card.request_ref}`,
          title: `Ask owner before running ${card.meta.tool} (${card.meta.capability})`,
          state: 'active',
          request: { method: 'POST', url: `/orgs/${cfg.orgId}/api/v1/agents/me/approvals` },
          status: 201,
          note: `Posted card ${card.request_ref} for ${card.owner_email}. Only the agent's owner can approve or deny.`,
          docsHref: DOCS.approvalChannels,
        });
        return sendJson(res, 201, {
          approval_token: card.approval_token,
          request_ref: card.request_ref,
          status: card.status,
          expires_at: card.expires_at,
          task_id: card.task_id,
          impact: card.impact,
          delivery: card.delivery,
        });
      }

      const statusMatch = /^\/api\/approvals\/([^/]+)\/status$/.exec(pathname);
      if (req.method === 'GET' && statusMatch) {
        const token = decodeURIComponent(statusMatch[1]);
        const card = state.approvals.find((a) => a.approval_token === token || a.request_ref === token);
        if (!card) return sendJson(res, 404, { error: 'not_found' });
        refreshExpiry(card);
        return sendJson(res, 200, {
          status: card.status,
          request_ref: card.request_ref,
          decided_by: card.decided_by,
          decided_via: card.decided_via,
          decided_at: card.decided_at,
          expires_at: card.expires_at,
        });
      }

      const decideMatch = /^\/api\/approvals\/([^/]+)\/decide$/.exec(pathname);
      if (req.method === 'POST' && decideMatch) {
        const ref = decodeURIComponent(decideMatch[1]);
        const card = state.approvals.find((a) => a.request_ref === ref);
        if (!card) return sendJson(res, 404, { error: 'not_found', message: 'This approval request no longer exists here.' });
        refreshExpiry(card);
        const { parsed } = await readJsonBody(req);
        const decision = parsed.decision === 'denied' ? 'denied' : 'approved';
        const channel = parsed.channel === 'discord' ? 'discord' : 'slack';
        const actorEmail = String(parsed.actorEmail || '').trim().toLowerCase();
        const actorName = String(parsed.actorName || actorEmail || 'Unknown reviewer').trim();
        const cfg = readConfigStatus();

        // Real LumoAuth rule (AgentApprovalChannels.php): only the agent's owner can answer.
        if (!actorEmail || actorEmail !== card.owner_email.toLowerCase()) {
          const message = 'Only the person this agent acts for can answer this request.';
          card.rejected_attempts.push({
            actor: actorName,
            email: actorEmail || 'unknown',
            channel,
            at: new Date().toISOString(),
            reason: message,
          });
          addStep({
            id: `reject_${card.request_ref}_${card.rejected_attempts.length}`,
            title: `Refused non-owner ${channel} click from ${actorName}`,
            state: 'failed',
            request: { method: 'POST', url: `/orgs/${cfg.orgId}/hooks/approvals/${channel}` },
            status: 403,
            error: `${message} Audited as approval_channel.decision_rejected; the card stays open.`,
            docsHref: DOCS.approvalChannels,
          });
          return sendJson(res, 403, { error: 'not_owner', message });
        }

        if (card.status !== 'pending') {
          return sendJson(res, 409, {
            error: 'already_decided',
            message: `This request is already ${card.status}.`,
          });
        }

        card.status = decision;
        card.decided_by = actorName;
        card.decided_via = channel === 'discord' ? 'Discord' : 'Slack';
        card.decided_at = new Date().toISOString();

        addStep({
          id: `decide_${card.request_ref}`,
          title: `${decision === 'approved' ? 'Approved' : 'Denied'} by ${actorName} in ${card.decided_via}`,
          state: 'done',
          request: { method: 'POST', url: `/orgs/${cfg.orgId}/hooks/approvals/${channel}` },
          status: 200,
          note: `LumoAuth verified the ${card.decided_via} signature, confirmed the owner's email, audited agent.approval.decided, and updated the card.`,
          docsHref: DOCS.approvalChannels,
        });

        const walkAsk = state.steps.find((s) => s.id === 'walk-5-ask');
        if (walkAsk) walkAsk.state = 'done';

        state.receipts.unshift({
          id: `rcpt_${crypto.randomBytes(4).toString('hex')}`,
          host: card.meta.host,
          agent_name: card.agent_name,
          tool: card.meta.tool,
          capability: card.meta.capability,
          decision,
          outcome: decision === 'approved' ? 'succeeded' : 'not_run',
          duration_ms: 18,
          arguments_sha256: card.meta.arguments_sha256,
          dpop_jkt: state.receipts[0]?.dpop_jkt || 'ephemeral-dpop-key',
          occurred_at: card.decided_at,
        });

        const { approval_token: _secret, ...publicCard } = card;
        return sendJson(res, 200, { status: decision, card: publicCard });
      }

      if (req.method === 'POST' && pathname === '/api/receipts') {
        const { parsed } = await readJsonBody(req);
        // LumoAuth POST /agents/me/tool-calls rejects raw arguments so secrets never leave the machine.
        if ('arguments' in parsed || 'args' in parsed) {
          return sendJson(res, 400, {
            error: 'unknown_field',
            message: 'Tool-call receipts must send arguments_sha256 only; raw argument values stay on the machine.',
          });
        }
        const receipt = {
          id: `rcpt_${crypto.randomBytes(4).toString('hex')}`,
          host: String(parsed.host || 'openclaw'),
          agent_name: String(parsed.agent_name || 'Sidekick'),
          tool: String(parsed.tool || 'read'),
          capability: String(parsed.capability || 'files:read'),
          decision: String(parsed.decision || 'allowed'),
          outcome: String(parsed.outcome || 'succeeded'),
          duration_ms: Number(parsed.duration_ms ?? 0),
          arguments_sha256: String(parsed.arguments_sha256 || sha256Hex({})),
          dpop_jkt: String(parsed.dpop_jkt || 'dpop-bound'),
          occurred_at: String(parsed.occurred_at || new Date().toISOString()),
        };
        state.receipts.unshift(receipt);
        if (state.receipts.length > 50) state.receipts.pop();
        return sendJson(res, 201, { recorded: 1, receipt });
      }

      if (req.method === 'POST' && pathname === '/api/steps') {
        const { parsed } = await readJsonBody(req);
        return sendJson(res, 201, addStep(parsed));
      }

      if (req.method === 'POST' && pathname === '/api/lock') {
        const { parsed } = await readJsonBody(req);
        const cfg = readConfigStatus();
        const locked = Boolean(parsed.locked);
        const via = parsed.via === 'local' ? 'local' : 'portal';
        const reason = String(parsed.reason || (locked ? 'Kill switch activated' : 'Unlocked'));
        state.lock = { locked, via, reason, updatedAt: new Date().toISOString() };

        addStep({
          id: 'walk-6-lock',
          title: locked
            ? via === 'local'
              ? 'Local lock enabled (lumoauth lock): every tool call blocked at once'
              : 'Agent suspended in portal: every tool call blocked within 60 seconds'
            : 'Agent reactivated: tool calls resume on next capability refresh',
          state: 'done',
          request: {
            method: 'POST',
            url: `/orgs/${cfg.orgId}/api/v1/admin/agents/agt_sidekick_northwind/${locked ? 'deactivate' : 'activate'}`,
          },
          status: 200,
          note: locked
            ? 'Guard fails closed as soon as the agent is locked locally or reported inactive by GET /agents/me.'
            : 'Guard reloads the active capability snapshot and allows granted calls again.',
          docsHref: DOCS.governance,
        });

        if (locked) {
          state.receipts.unshift({
            id: `rcpt_${crypto.randomBytes(4).toString('hex')}`,
            host: 'openclaw',
            agent_name: 'Sidekick OpenClaw',
            tool: 'read',
            capability: 'files:read',
            decision: 'blocked',
            outcome: 'not_run',
            duration_ms: 1,
            arguments_sha256: sha256Hex({ path: 'workspace/notes.md' }),
            dpop_jkt: state.receipts[0]?.dpop_jkt || 'dpop-bound',
            occurred_at: new Date().toISOString(),
          });
        }
        return sendJson(res, 200, { lock: state.lock });
      }

      if (req.method === 'POST' && pathname === '/api/webhook') {
        const { raw, parsed } = await readJsonBody(req);
        const secret = (process.env.SIDEKICK_WEBHOOK_SECRET || '').trim();
        const sigHeader = String(req.headers['x-lumoauth-signature'] || '');
        let signatureValid = null;
        if (secret && sigHeader) {
          const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
          const provided = sigHeader.replace(/^sha256=/, '');
          signatureValid =
            provided.length === expected.length &&
            crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
        }
        const eventName = String(parsed.event || parsed.type || 'webhook.received');
        const record = {
          id: `wh_${crypto.randomBytes(4).toString('hex')}`,
          event: eventName,
          signatureValid,
          receivedAt: new Date().toISOString(),
        };
        state.webhooks.unshift(record);
        if (state.webhooks.length > 25) state.webhooks.pop();
        addStep({
          id: record.id,
          title: `Received webhook event ${eventName}`,
          state: signatureValid === false ? 'failed' : 'done',
          request: { method: 'POST', url: '/api/webhook' },
          status: signatureValid === false ? 401 : 200,
          note:
            signatureValid === true
              ? 'HMAC-SHA256 webhook signature verified.'
              : signatureValid === false
                ? 'HMAC-SHA256 signature did not match SIDEKICK_WEBHOOK_SECRET.'
                : 'Received without signature check (set SIDEKICK_WEBHOOK_SECRET to verify).',
          docsHref: DOCS.auditLogs,
        });
        return sendJson(res, signatureValid === false ? 401 : 200, record);
      }

      if (req.method === 'POST' && pathname === '/api/demo/walkthrough') {
        const result = seedInteractiveWalkthrough();
        return sendJson(res, 200, { ok: true, request_ref: result.card.request_ref });
      }

      if (req.method === 'POST' && pathname === '/api/reset') {
        state.approvals.length = 0;
        state.receipts.length = 0;
        state.steps.length = 0;
        state.webhooks.length = 0;
        state.lock = { locked: false, via: null, reason: '', updatedAt: null };
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = fs.readFileSync(PUBLIC_INDEX, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(html);
      }

      return sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      return sendJson(res, 400, { error: 'bad_request', message: err.message });
    }
  });

  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  loadDotEnv();
  const port = Number(process.env.MOCK_CHAT_PORT || 4310);
  const host = process.env.MOCK_CHAT_HOST || '0.0.0.0';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`Sidekick approval inspector listening on http://localhost:${port}`);
    console.log('Open it in a browser to view the config check, Slack/Discord cards, receipts, and "How this works" panel.');
  });
}
