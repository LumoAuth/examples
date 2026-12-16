// Self-contained zero-dependency Admin API client for Research Crew's seed script.
// Loads ../.env automatically without overwriting variables already set in the shell.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Tiny .env file loader (no external dependency). Preserves existing process.env values.
 */
export function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return false;
  const raw = fs.readFileSync(envPath, 'utf8');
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
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
    }
  }
  return true;
}

loadEnvFile();

export const url = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
export const org = (process.env.LUMOAUTH_ORG_ID || '').trim();
const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();

export function requireAdminConfig() {
  const missing = [];
  if (!org) missing.push('LUMOAUTH_ORG_ID');
  if (!apiKey) missing.push('LUMOAUTH_API_KEY');
  if (missing.length > 0) {
    console.error(`Missing required environment variable(s): ${missing.join(', ')}`);
    console.error('Copy .env.example to .env and fill in LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.');
    console.error(
      `Create an API key at: ${url}/orgs/${org || '<your-org>'}/portal/settings/api-keys`,
    );
    process.exit(1);
  }
}

export function apiBase() {
  return `${url}/orgs/${org}/api/v1`;
}

export class ApiError extends Error {
  constructor(method, endpoint, status, body) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${method} ${endpoint} answered ${status}: ${detail}`);
    this.status = status;
    this.body = body;
  }
}

/** Sends one authenticated request to the LumoAuth Admin API. */
export async function call(method, endpoint, body) {
  requireAdminConfig();
  const response = await fetch(`${apiBase()}${endpoint}`, {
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
    // Leave raw text when response is not JSON.
  }
  if (!response.ok) {
    throw new ApiError(method, endpoint, response.status, parsed);
  }
  return parsed;
}

/** Reads every page of a paginated Admin API collection endpoint. */
export async function list(endpoint) {
  const items = [];
  for (let page = 1; ; page++) {
    const separator = endpoint.includes('?') ? '&' : '?';
    const answer = await call('GET', `${endpoint}${separator}page=${page}&limit=100`);
    const rows = Array.isArray(answer) ? answer : (answer?.data ?? []);
    items.push(...rows);
    if (!answer?.pagination?.hasNextPage) return items;
  }
}

/**
 * Finds an existing resource matching `predicate` or creates it via POST.
 * Running the seed script twice produces no duplicate records.
 */
export async function ensure(endpoint, predicate, createBody) {
  const existing = (await list(endpoint)).find(predicate);
  if (existing) return { item: existing, created: false };
  const created = await call('POST', endpoint, createBody);
  return { item: created?.data ?? created, created: true };
}

/** Prints `.env` lines ready to paste into `.env`. */
export function printEnv(values) {
  console.log('\n# Add or update these values in your .env file:');
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    console.log(`${name}=${value}`);
  }
}
