// Self-contained, zero-dependency Admin API helper for Coretable's seed script.
// Requires Node.js 20+ (native fetch). Loads `.env` automatically without
// overwriting variables already set in the shell environment.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Parses key=value lines from `.env` into `process.env` without overriding
 * values already exported in the caller's shell.
 */
export function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return false;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;
    const key = withoutExport.slice(0, eq).trim();
    let value = withoutExport.slice(eq + 1).trim();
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

export class ApiError extends Error {
  constructor(method, reqPath, status, body) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${method} ${reqPath} answered ${status}: ${detail}`);
    this.name = 'ApiError';
    this.method = method;
    this.path = reqPath;
    this.status = status;
    this.body = body;
  }
}

/**
 * Creates a LumoAuth Admin API client bound to one organization.
 */
export function createAdminClient({ baseUrl, orgId, apiKey }) {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const api = `${cleanUrl}/orgs/${encodeURIComponent(orgId)}/api/v1`;
  const portalUrl = `${cleanUrl}/orgs/${encodeURIComponent(orgId)}/portal`;

  async function call(method, reqPath, body) {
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
      // Keep raw response body for error diagnostics.
    }

    if (!response.ok) {
      throw new ApiError(method, reqPath, response.status, parsed);
    }
    return parsed;
  }

  /** Reads every page of a paginated Admin API list endpoint. */
  async function list(reqPath) {
    const items = [];
    for (let page = 1; ; page++) {
      const separator = reqPath.includes('?') ? '&' : '?';
      const answer = await call('GET', `${reqPath}${separator}page=${page}&limit=100`);
      const rows = Array.isArray(answer?.data) ? answer.data : Array.isArray(answer) ? answer : [];
      items.push(...rows);
      if (!answer?.pagination?.hasNextPage) return items;
    }
  }

  /**
   * Finds an existing resource matching `matches`, or creates it via POST.
   * Running the seed script twice therefore creates no duplicates.
   */
  async function ensure(reqPath, matches, createBody) {
    const existing = (await list(reqPath)).find(matches);
    if (existing) {
      return { item: existing, created: false };
    }
    const answer = await call('POST', reqPath, createBody);
    return { item: answer?.data ?? answer, created: true };
  }

  return {
    baseUrl: cleanUrl,
    orgId,
    api,
    portalUrl,
    call,
    list,
    ensure,
  };
}

/** Prints `.env` lines ready to paste into the root `.env` file. */
export function printEnvBlock(values) {
  console.log('\n# Paste or update these values in .env:');
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    console.log(`${key}=${value}`);
  }
}
