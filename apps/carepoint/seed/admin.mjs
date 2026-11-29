// Zero-dependency LumoAuth Admin API helper for the Carepoint seed script.
// Requires Node.js 20+. Loads ../.env automatically without overriding
// variables that are already set in the environment.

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
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

export const url = (process.env.LUMOAUTH_URL || 'https://eu.app.lumoauth.dev').replace(/\/+$/, '');
export const org = process.env.LUMOAUTH_ORG_ID || '';
const apiKey = process.env.LUMOAUTH_API_KEY || '';

export function portalUrl(subpath = '') {
  const slug = org || '<org>';
  const suffix = subpath ? `/${subpath.replace(/^\/+/, '')}` : '';
  return `${url}/orgs/${slug}/portal${suffix}`;
}

export function requireAdminConfig() {
  const missing = [];
  if (!org) missing.push('LUMOAUTH_ORG_ID');
  if (!apiKey) missing.push('LUMOAUTH_API_KEY');
  if (missing.length > 0) {
    console.error(`Missing required setting(s): ${missing.join(', ')}`);
    console.error('Copy .env.example to .env and create an API key in the portal:');
    console.error(`  ${portalUrl('settings/api-keys')}`);
    process.exit(1);
  }
}

export const api = `${url}/orgs/${org}/api/v1`;

export class ApiError extends Error {
  constructor(method, reqPath, status, body) {
    super(
      `${method} ${reqPath} answered ${status}: ${
        typeof body === 'string' ? body : JSON.stringify(body)
      }`,
    );
    this.status = status;
    this.body = body;
  }
}

/** Sends one Admin API call authenticated with X-API-Key. */
export async function call(method, reqPath, body) {
  const response = await fetch(api + reqPath, {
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
    // Keep raw text when response is not JSON.
  }
  if (!response.ok) throw new ApiError(method, reqPath, response.status, parsed);
  return parsed;
}

/** Sends one user-token API call authenticated with Authorization: Bearer. */
export async function callWithBearer(method, reqPath, bearerToken, body) {
  const response = await fetch(api + reqPath, {
    method,
    headers: {
      Authorization: `Bearer ${bearerToken}`,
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
    // Keep raw text when response is not JSON.
  }
  if (!response.ok) throw new ApiError(method, reqPath, response.status, parsed);
  return parsed;
}

/** Reads every page of a paginated Admin API list endpoint. */
export async function list(reqPath) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = reqPath.includes('?') ? '&' : '?';
    const answer = await call('GET', `${reqPath}${sep}page=${page}&limit=100`);
    items.push(...(answer.data ?? []));
    if (!answer.pagination?.hasNextPage) return items;
  }
}

/**
 * Returns the existing item that satisfies `matches`, or creates it with POST.
 * Running the seed script twice therefore creates no duplicates.
 */
export async function ensure(reqPath, matches, createBody) {
  const found = (await list(reqPath)).find(matches);
  if (found) return { item: found, created: false };
  const created = await call('POST', reqPath, createBody);
  return { item: created.data ?? created, created: true };
}

export function isPublicHttpsUrl(candidate) {
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function printEnv(values) {
  console.log('\n# Add or update these values in your .env file:');
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      console.log(`${name}=${value}`);
    }
  }
}
