// Structured "How this works" terminal flow tracer for Invoice Copilot.
// Modeled on the FlowStep schema (id, title, state, request, status, note,
// error, tokenClaims, docsHref). Never prints raw tokens or secrets.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Loads KEY=VALUE pairs from ../.env without overriding existing process.env values. */
export function loadDotEnv(envPath = path.join(APP_ROOT, '.env')) {
  if (!fs.existsSync(envPath)) return false;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const stripped = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = stripped.indexOf('=');
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    let value = stripped.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
    }
  }
  return true;
}

const PLACEHOLDERS = new Set([
  '',
  'REPLACE_ME',
  'your-org-slug',
  'lmk_REPLACE_ME',
  'mcp_REPLACE_ME',
  'agt_REPLACE_ME',
]);

export function isConfigured(value) {
  return typeof value === 'string' && value.trim() !== '' && !PLACEHOLDERS.has(value.trim());
}

export function portalUrl(segment = '') {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const org = isConfigured(process.env.LUMOAUTH_ORG_ID) ? process.env.LUMOAUTH_ORG_ID.trim() : '<org>';
  const suffix = segment ? `/${segment.replace(/^\/+/, '')}` : '';
  return `${baseUrl}/orgs/${org}/portal${suffix}`;
}

/**
 * First-run configuration check: names every missing setting and prints the
 * exact LumoAuth portal page that creates it.
 */
export function checkAgentConfig() {
  const missing = [];
  if (!isConfigured(process.env.LUMOAUTH_ORG_ID)) {
    missing.push({
      name: 'LUMOAUTH_ORG_ID',
      help: `Find your organization slug at ${portalUrl('onboarding')}`,
    });
  }
  if (!isConfigured(process.env.AGENT_CLIENT_ID)) {
    missing.push({
      name: 'AGENT_CLIENT_ID',
      help: `Run \`npm run seed\` or register an agent at ${portalUrl('agents')}`,
    });
  }
  if (!isConfigured(process.env.AGENT_CLIENT_SECRET)) {
    missing.push({
      name: 'AGENT_CLIENT_SECRET',
      help: `Run \`npm run seed\` or rotate the agent secret at ${portalUrl('agents')}`,
    });
  }
  return missing;
}

/**
 * Decodes a JWT header and payload for display without ever exposing the raw
 * token string or signature bytes.
 */
export function inspectJwt(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    const expiresInSeconds = typeof payload.exp === 'number' ? Math.max(0, payload.exp - now) : null;

    const claims = {
      iss: payload.iss,
      sub: payload.sub,
      aud: payload.aud,
      client_id: payload.client_id,
      scope: payload.scope,
      is_agent: payload.is_agent,
      jit: payload.jit,
      expires_in_seconds: expiresInSeconds,
    };

    if (payload.permissions && typeof payload.permissions === 'object') {
      claims.permissions = {
        agent_id: payload.permissions.agent_id,
        task_id: payload.permissions.task_id,
        jit_request_id: payload.permissions.jit_request_id,
        authorization_details: payload.permissions.authorization_details,
      };
    } else if (Array.isArray(payload.authorization_details)) {
      claims.authorization_details = payload.authorization_details;
    }

    // Drop undefined entries for concise display.
    const cleanClaims = Object.fromEntries(
      Object.entries(claims).filter(([, value]) => value !== undefined),
    );

    return {
      redacted: `${token.slice(0, 10)}…[redacted]`,
      header: {
        alg: header.alg,
        typ: header.typ,
        kid: header.kid,
      },
      claims: cleanClaims,
    };
  } catch {
    return null;
  }
}

const BADGE = {
  pending: '[ ]',
  active: '[~]',
  done: '[ok]',
  failed: '[x]',
};

export class FlowTracer {
  constructor({ title = 'How this works — Invoice Copilot', json = false } = {}) {
    this.title = title;
    this.json = json;
    this.steps = [];
    if (!this.json) {
      console.log(`\n=== ${this.title} ===\n`);
    }
  }

  record(step) {
    const entry = {
      number: this.steps.length + 1,
      id: step.id,
      title: step.title,
      state: step.state ?? 'done',
      ...(step.request ? { request: step.request } : {}),
      ...(step.status !== undefined ? { status: step.status } : {}),
      ...(step.note ? { note: step.note } : {}),
      ...(step.error ? { error: step.error } : {}),
      ...(step.token ? { token: inspectJwt(step.token) } : {}),
      ...(step.data ? { data: step.data } : {}),
      ...(step.docsHref ? { docsHref: step.docsHref } : {}),
    };
    this.steps.push(entry);

    if (!this.json) {
      this.printStep(entry);
    }
    return entry;
  }

  printStep(entry) {
    const icon = BADGE[entry.state] ?? '[ ]';
    console.log(`${icon} ${entry.number}. ${entry.title}`);
    if (entry.request) {
      const statusSuffix = entry.status !== undefined ? ` -> HTTP ${entry.status}` : '';
      console.log(`    Request: ${entry.request.method} ${entry.request.url}${statusSuffix}`);
    }
    if (entry.note) {
      console.log(`    What LumoAuth did: ${entry.note}`);
    }
    if (entry.error) {
      console.log(`    Refusal: ${entry.error}`);
    }
    if (entry.token) {
      console.log(`    Token (${entry.token.redacted}):`);
      console.log(`      header: ${JSON.stringify(entry.token.header)}`);
      console.log(`      claims: ${JSON.stringify(entry.token.claims)}`);
    }
    if (entry.data) {
      console.log(`    Details: ${JSON.stringify(entry.data)}`);
    }
    if (entry.docsHref) {
      console.log(`    Docs:    ${entry.docsHref}`);
    }
    console.log('');
  }

  finish() {
    if (this.json) {
      console.log(JSON.stringify({ title: this.title, steps: this.steps }, null, 2));
    }
  }
}
