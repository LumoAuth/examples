// Minimal zero-dependency LumoAuth Admin API client for Node.js 20+.
// Automatically loads ../.env without overriding variables already in the shell.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Parse a .env file into process.env without overwriting existing shell values. */
export function loadEnv(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return false;
  const raw = fs.readFileSync(envPath, 'utf8');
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
  return true;
}

export class ApiError extends Error {
  constructor(method, reqPath, status, body) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${method} ${reqPath} answered ${status}: ${detail}`);
    this.status = status;
    this.body = body;
  }
}

export function getConfig({ requireApiKey = true } = {}) {
  loadEnv();
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();

  if (!orgId) {
    throw new Error(
      'LUMOAUTH_ORG_ID is missing. Copy .env.example to .env and set your organization slug from https://app.lumoauth.dev/orgs/<org>/portal',
    );
  }
  if (requireApiKey && !apiKey) {
    throw new Error(
      `LUMOAUTH_API_KEY is missing. Create an API key at ${baseUrl}/orgs/${encodeURIComponent(orgId)}/portal/settings/api-keys`,
    );
  }

  return {
    baseUrl,
    orgId,
    apiKey,
    portalUrl: `${baseUrl}/orgs/${encodeURIComponent(orgId)}/portal`,
    apiBase: `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1`,
  };
}

/** One call to the LumoAuth Admin API. Returns the parsed JSON payload. */
export async function call(method, reqPath, body) {
  const { apiBase, apiKey } = getConfig({ requireApiKey: true });
  const response = await fetch(apiBase + reqPath, {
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
  if (!response.ok) throw new ApiError(method, reqPath, response.status, parsed);
  return parsed;
}

/** Fetches every item of a paginated Admin API list endpoint. */
export async function list(reqPath) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = reqPath.includes('?') ? '&' : '?';
    const answer = await call('GET', `${reqPath}${sep}page=${page}&limit=100`);
    const rows = Array.isArray(answer?.data) ? answer.data : [];
    items.push(...rows);
    if (!answer?.pagination?.hasNextPage) return items;
  }
}

/**
 * Idempotent helper: returns the first item matching `matches`, or creates it
 * with POST `reqPath`. Running the seed script twice creates no duplicates.
 */
export async function ensure(reqPath, matches, createBody) {
  const existing = (await list(reqPath)).find(matches);
  if (existing) return { item: existing, created: false };
  const response = await call('POST', reqPath, createBody);
  return { item: response?.data ?? response, created: true };
}

/** Prints .env lines to add or verify after seeding. */
export function printEnv(values) {
  console.log('\n# Add or verify in .env:');
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    console.log(`${name}=${String(value)}`);
  }
}
