// Structured "How this works" CLI flow tracer and first-run configuration
// checker for the Toolshed Release Agent.
//
// Logs every HTTP step, status code, safe decoded JWT header and payload claims
// (never raw tokens or secrets), and the matching LumoAuth docs link.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadDotEnv(filePath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function portalLink(subpath = '') {
  const base = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const slug = process.env.LUMOAUTH_ORG_ID || '<org>';
  const suffix = subpath ? `/${subpath.replace(/^\/+/, '')}` : '';
  return `${base}/orgs/${slug}/portal${suffix}`;
}

/** Checks required environment variables and prints exact portal links when missing. */
export function requireAgentConfig(requirements) {
  const missing = requirements.filter(({ name }) => !process.env[name]);
  if (missing.length === 0) return;
  console.error('Release Agent is missing required settings in .env:\n');
  for (const { name, hint, portal } of missing) {
    console.error(`  - ${name}: ${hint}`);
    console.error(`    Portal: ${portalLink(portal)}`);
  }
  console.error('\nRun `npm run seed` from the Toolshed root directory to populate .env.');
  process.exit(1);
}

const SAFE_CLAIMS = [
  'iss',
  'sub',
  'aud',
  'scope',
  'client_id',
  'is_agent',
  'capabilities',
  'cnf',
  'act',
  'authorization_details',
  'exp',
  'iat',
  'jti',
];

/**
 * Decodes a JWT's header and non-sensitive claims for trace output.
 * Never returns the signature or raw token string.
 */
export function inspectSafeJwtClaims(jwt) {
  if (typeof jwt !== 'string') return undefined;
  const parts = jwt.trim().split('.');
  if (parts.length !== 3) return undefined;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const safePayload = {};
    for (const key of SAFE_CLAIMS) {
      if (payload[key] !== undefined) safePayload[key] = payload[key];
    }
    return {
      header: { alg: header.alg, typ: header.typ, kid: header.kid },
      payload: safePayload,
    };
  } catch {
    return undefined;
  }
}

export class FlowTracer {
  constructor() {
    this.steps = [];
  }

  record({ title, method, url, status, challenge, note, claims, detail, docsHref }) {
    const entry = {
      step: this.steps.length + 1,
      title,
      method,
      url,
      status,
      challenge,
      note,
      claims,
      detail,
      docsHref,
    };
    this.steps.push(entry);

    const requestLine =
      method && url ? ` [${method} ${url}${status !== undefined ? ` -> HTTP ${status}` : ''}]` : '';
    console.log(`\n[How this works #${entry.step}] ${title}${requestLine}`);
    console.log(`  Note: ${note}`);
    if (challenge) {
      console.log(`  WWW-Authenticate: ${challenge}`);
    }
    if (claims) {
      console.log(`  Decoded token claims: ${JSON.stringify(claims)}`);
    }
    if (detail !== undefined) {
      console.log(`  Result: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
    }
    console.log(`  Docs: ${docsHref}`);
    return entry;
  }

  summary() {
    return [...this.steps];
  }
}
