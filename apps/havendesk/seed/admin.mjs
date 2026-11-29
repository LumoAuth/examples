// Zero-dependency Admin API helper for the Havendesk seed script (Node.js 20+).
// Loads ../.env automatically without overriding variables already set in the shell.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Parses a .env file and sets any keys that are not already present in process.env. */
export function loadDotEnv(filePath = resolve(APP_ROOT, '.env')) {
  if (!existsSync(filePath)) return {};
  const loaded = {};
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    loaded[key] = value;
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
    }
  }
  return loaded;
}

loadDotEnv();

export const url = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
export const org = process.env.LUMOAUTH_ORG_ID || '';
const apiKey = process.env.LUMOAUTH_API_KEY || '';

/** Returns the Admin API base URL after verifying required environment variables. */
export function requireAdminConfig() {
  if (!org || !apiKey) {
    const orgSegment = org || '<org>';
    console.error('Missing required settings in .env: LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.');
    console.error(`Create an API key at: ${url}/orgs/${orgSegment}/portal/settings/api-keys`);
    console.error('Copy .env.example to .env, set both values, and run `npm run seed` again.');
    process.exit(1);
  }
  return `${url}/orgs/${org}/api/v1`;
}

export const api = `${url}/orgs/${org}/api/v1`;
export const portalUrl = `${url}/orgs/${org || '<org>'}/portal`;

export class ApiError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path} answered ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
  }
}

/** Sends one authenticated request to the LumoAuth Admin API. */
export async function call(method, path, body) {
  const base = requireAdminConfig();
  const response = await fetch(base + path, {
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
  } catch {}
  if (!response.ok) throw new ApiError(method, path, response.status, parsed);
  return parsed;
}

/** Reads every page of a paginated Admin API list endpoint. */
export async function list(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const answer = await call('GET', `${path}${sep}page=${page}&limit=100`);
    const rows = Array.isArray(answer?.data) ? answer.data : Array.isArray(answer) ? answer : [];
    items.push(...rows);
    if (!answer?.pagination?.hasNextPage) return items;
  }
}

/**
 * Returns the first existing item matching `matches`, or creates it with `create`.
 * Returns `{ item, created }` so callers know whether a one-time secret was returned.
 */
export async function ensure(path, matches, create) {
  const existing = (await list(path)).find(matches);
  if (existing) return { item: existing, created: false };
  const answer = await call('POST', path, create);
  return { item: answer?.data ?? answer, created: true };
}

/** Prints `.env`-formatted lines that can be pasted directly into `.env`. */
export function printEnv(values) {
  console.log('\n# Paste these values into .env:');
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      console.log(`${name}=${value}`);
    }
  }
}
