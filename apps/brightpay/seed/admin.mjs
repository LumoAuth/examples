// Zero-dependency LumoAuth Admin API helper for Brightpay.
// Requires Node.js 20+. Loads ../.env automatically without overriding
// environment variables that are already set.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

export const url = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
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
    console.error('Copy .env.example to .env and create an Admin API key in the portal:');
    console.error(`  ${portalUrl('api-keys')}`);
    process.exit(1);
  }
}

export const api = `${url}/orgs/${org}/api/v1`;

export class ApiError extends Error {
  constructor(method, reqPath, status, body) {
    super(
      `${method} ${reqPath} answered ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`,
    );
    this.status = status;
    this.body = body;
  }
}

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
    // Keep raw response body when the server returns plain text.
  }
  if (!response.ok) throw new ApiError(method, reqPath, response.status, parsed);
  return parsed;
}

export async function list(reqPath) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = reqPath.includes('?') ? '&' : '?';
    const answer = await call('GET', `${reqPath}${sep}page=${page}&limit=100`);
    const pageItems = Array.isArray(answer?.data) ? answer.data : Array.isArray(answer) ? answer : [];
    items.push(...pageItems);
    if (!answer?.pagination?.hasNextPage) return items;
  }
}

/**
 * Returns the existing item that satisfies `matches`, or creates it with POST.
 * Running the seed script more than once creates no duplicates.
 */
export async function ensure(reqPath, matches, createBody) {
  const found = (await list(reqPath)).find(matches);
  if (found) return { item: found, created: false };
  const created = await call('POST', reqPath, createBody);
  return { item: created?.data ?? created, created: true };
}

export function printEnv(values) {
  console.log('\n# Add these values to your .env file:');
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      console.log(`${name}=${value}`);
    }
  }
}
