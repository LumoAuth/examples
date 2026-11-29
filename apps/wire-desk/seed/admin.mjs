// Zero-dependency Admin API helper for the Wire Desk seed script.
// Requires Node.js 20+ (built-in fetch). Loads ../.env automatically.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Loads KEY=VALUE pairs from ../.env into process.env without overwriting
 * variables already provided by the shell.
 */
export function loadEnv(envPath = path.join(ROOT_DIR, '.env')) {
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

loadEnv();

const PLACEHOLDERS = new Set([
  '',
  'REPLACE_ME',
  'your-org-slug',
  'lmk_REPLACE_ME',
  'agt_REPLACE_ME',
  'mcp_REPLACE_ME',
]);

export function isConfigured(value) {
  return typeof value === 'string' && value.trim() !== '' && !PLACEHOLDERS.has(value.trim());
}

export const url = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
export const org = (process.env.LUMOAUTH_ORG_ID || '').trim();
const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();

export function portalUrl(segment = '') {
  const orgSlug = isConfigured(org) ? org : '<org>';
  const suffix = segment ? `/${segment.replace(/^\/+/, '')}` : '';
  return `${url}/orgs/${orgSlug}/portal${suffix}`;
}

export function requireSeedConfig() {
  const missing = [];
  if (!isConfigured(org)) {
    missing.push({
      name: 'LUMOAUTH_ORG_ID',
      help: `Your organization slug. Find it at ${portalUrl('onboarding')}`,
    });
  }
  if (!isConfigured(apiKey)) {
    missing.push({
      name: 'LUMOAUTH_API_KEY',
      help:
        'An API key (lmk_...) with scopes admin:agents:read, admin:agents:write, ' +
        'admin:clients:read, admin:clients:write, admin:roles:read, admin:roles:write, ' +
        'admin:users:read, admin:users:write. ' +
        `Create one at ${portalUrl('settings/api-keys')}`,
    });
  }
  if (missing.length > 0) {
    console.error('Configuration check failed before seeding Wire Desk:\n');
    for (const item of missing) {
      console.error(`  - Missing ${item.name}`);
      console.error(`    ${item.help}`);
    }
    console.error('\nCopy .env.example to .env, fill in the values above, and re-run `npm run seed`.');
    process.exit(1);
  }
}

/** Base URL of the organization API. */
export function apiBase() {
  return `${url}/orgs/${encodeURIComponent(org)}/api/v1`;
}

export class ApiError extends Error {
  constructor(method, apiPath, status, body) {
    super(
      `${method} ${apiPath} answered HTTP ${status}: ${
        typeof body === 'string' ? body : JSON.stringify(body)
      }`,
    );
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** Sends one authenticated Admin API request and returns parsed JSON. */
export async function call(method, apiPath, body) {
  const response = await fetch(`${apiBase()}${apiPath}`, {
    method,
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let parsed = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Keep raw text when the response is not JSON.
  }
  if (!response.ok) {
    throw new ApiError(method, apiPath, response.status, parsed);
  }
  return parsed;
}

/** Reads every page of a paginated Admin API list endpoint. */
export async function list(apiPath) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = apiPath.includes('?') ? '&' : '?';
    const answer = await call('GET', `${apiPath}${sep}page=${page}&limit=100`);
    const rows = Array.isArray(answer) ? answer : (answer?.data ?? []);
    items.push(...rows);
    if (!answer?.pagination?.hasNextPage) return items;
  }
}

/**
 * Returns the first existing resource matching `matches`, or creates it via POST.
 * Running the seed script twice creates no duplicates.
 */
export async function ensure(apiPath, matches, createBody) {
  const existing = (await list(apiPath)).find(matches);
  if (existing) return { item: existing, created: false };
  const created = await call('POST', apiPath, createBody);
  return { item: created?.data ?? created, created: true };
}

/** Prints KEY=VALUE lines ready to copy into .env. */
export function printEnv(values) {
  console.log('\n# Add or update these lines in .env:');
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      console.log(`${name}=${String(value)}`);
    }
  }
}
