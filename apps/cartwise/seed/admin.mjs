// Zero-dependency LumoAuth Admin API client for Cartwise's seed script.
// Requires Node.js 20 or later. Automatically loads ../.env without
// overwriting variables already set in the shell.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Load key=value pairs from .env into process.env if not already present. */
export function loadDotEnv(filePath = resolve(ROOT_DIR, '.env')) {
  if (!existsSync(filePath)) return false;
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || (process.env[key] !== undefined && process.env[key] !== '')) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
  return true;
}

loadDotEnv();

export const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
export const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
export const customDomain = (process.env.LUMOAUTH_CUSTOM_DOMAIN || '')
  .trim()
  .replace(/^https?:\/\//i, '')
  .replace(/\/+$/, '');
const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();

export function portalUrl(path = '') {
  const clean = path.replace(/^\/+/, '');
  const org = orgId || '<org>';
  return customDomain
    ? `https://${customDomain}/portal/${clean}`
    : `${baseUrl}/orgs/${org}/portal/${clean}`;
}

export function requireAdminConfig() {
  const missing = [];
  if (!customDomain && !orgId) {
    missing.push(`  - LUMOAUTH_ORG_ID (find your slug at ${baseUrl}/orgs/<org>/portal/)`);
  }
  if (!apiKey) {
    missing.push(`  - LUMOAUTH_API_KEY (create one at ${portalUrl('settings/api-keys')})`);
  }
  if (missing.length > 0) {
    console.error('Missing required settings in .env:\n' + missing.join('\n'));
    console.error('\nCopy .env.example to .env, add those values, and run `npm run seed` again.');
    process.exit(1);
  }
}

/** Base URL of the organization's Admin and OAuth API. */
export const apiBase = customDomain
  ? `https://${customDomain}/api/v1`
  : `${baseUrl}/orgs/${orgId}/api/v1`;

export class ApiError extends Error {
  constructor(method, path, status, body) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${method} ${path} answered HTTP ${status}: ${body?.message ?? detail}`);
    this.status = status;
    this.body = body;
  }
}

// Show a refused call as one readable message instead of a stack trace.
process.on('uncaughtException', (error) => {
  console.error(`\nSeed failed: ${error.message}`);
  const needed = error.body?.details?.required_scopes;
  if (needed) {
    console.error(`The API key needs the scope ${needed.join(', ')}. Create a key at ${portalUrl('settings/api-keys')}`);
  }
  process.exit(1);
});

/** Send one authenticated request to the organization's Admin API. */
export async function call(method, path, body) {
  requireAdminConfig();
  const response = await fetch(`${apiBase}${path}`, {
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
    // Keep plain text for error reporting.
  }
  if (!response.ok) {
    throw new ApiError(method, path, response.status, parsed);
  }
  return parsed;
}

/** Read every item of a paginated Admin API collection. */
export async function list(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const answer = await call('GET', `${path}${sep}page=${page}&limit=100`);
    items.push(...(answer.data ?? []));
    if (!answer.pagination?.hasNextPage) return items;
  }
}

/**
 * Idempotently find or create a resource in an Admin API collection.
 * Returns { item, created } so callers know whether a one-time secret was emitted.
 */
export async function ensure(path, matches, createBody) {
  const existing = (await list(path)).find(matches);
  if (existing) return { item: existing, created: false };
  const response = await call('POST', path, createBody);
  return { item: response.data ?? response, created: true };
}

/** Print .env lines that the developer can paste into .env. */
export function printEnv(values) {
  console.log('\n# Add or confirm these values in .env:');
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      console.log(`${name}=${value}`);
    }
  }
}
