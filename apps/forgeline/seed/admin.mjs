// Zero-dependency Node.js 20+ helper for Forgeline's seed and verification
// scripts. Loads ../.env automatically without overriding variables that are
// already set in the environment, and calls real LumoAuth Admin API routes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(__dirname, '..');

/**
 * Tiny built-in .env parser (no external packages). Existing environment
 * variables win so shell or CI overrides always take precedence.
 */
export function loadDotEnv(filePath = path.join(APP_ROOT, '.env')) {
  if (!fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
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

loadDotEnv();

export const url = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
export const org = process.env.LUMOAUTH_ORG_ID || '';
const apiKey = process.env.LUMOAUTH_API_KEY || '';
export const api = `${url}/orgs/${encodeURIComponent(org)}/api/v1`;

export function portalUrl(subpath = '') {
  const slug = org || '<org>';
  const suffix = subpath ? `/${subpath.replace(/^\/+/, '')}` : '';
  return `${url}/orgs/${slug}/portal${suffix}`;
}

export function requireAdminConfig() {
  const missing = [];
  if (!org) missing.push(['LUMOAUTH_ORG_ID', portalUrl('')]);
  if (!apiKey) missing.push(['LUMOAUTH_API_KEY', portalUrl('settings/api-keys')]);
  if (missing.length > 0) {
    console.error('Missing required Forgeline seed setting(s):');
    for (const [name, link] of missing) {
      console.error(`  - ${name}  ->  ${link}`);
    }
    console.error('\nCopy .env.example to .env, add those values, and re-run `npm run seed`.');
    process.exit(1);
  }
}

export class ApiError extends Error {
  constructor(method, reqPath, status, body, retryAfter = null) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${method} ${reqPath} answered ${status}: ${detail}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

function parseRetryAfter(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  return null;
}

/**
 * Calls a LumoAuth Admin API route with X-API-Key and retries HTTP 429
 * responses using Retry-After (or exponential backoff with jitter).
 */
export async function call(method, reqPath, body, { maxAttempts = 5 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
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
      // Keep plain-text error body when response is not JSON.
    }

    if (response.status === 429 && attempt < maxAttempts) {
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
      const waitSec = retryAfter ?? 2 ** (attempt - 1);
      const jitterMs = Math.floor(Math.random() * 400);
      await new Promise((resolve) => setTimeout(resolve, waitSec * 1000 + jitterMs));
      continue;
    }

    if (!response.ok) {
      throw new ApiError(method, reqPath, response.status, parsed, parseRetryAfter(response.headers.get('retry-after')));
    }
    return parsed;
  }
  throw new Error(`${method} ${reqPath} exceeded ${maxAttempts} rate-limit retries`);
}

/** Reads every page of an Admin API list endpoint. */
export async function list(reqPath) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = reqPath.includes('?') ? '&' : '?';
    const answer = await call('GET', `${reqPath}${sep}page=${page}&limit=100`);
    const pageData = Array.isArray(answer) ? answer : (answer?.data ?? []);
    items.push(...pageData);
    const paging = answer?.pagination ?? answer?.meta;
    if (!paging?.hasNextPage) return items;
  }
}

/**
 * Idempotent resource helper: returns an existing resource matching `matches`,
 * or creates it once with POST. Running the seed script twice creates no duplicates.
 */
export async function ensure(reqPath, matches, createBody) {
  const found = (await list(reqPath)).find(matches);
  if (found) return { item: found, created: false };
  const created = await call('POST', reqPath, createBody);
  return { item: created?.data ?? created, created: true };
}

/** Prints .env lines for copy-paste without echoing undefined entries. */
export function printEnv(values, heading = '# Add or update these values in .env:') {
  console.log(`\n${heading}`);
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      console.log(`${name}=${value}`);
    }
  }
}

/**
 * Structured "How this works" CLI flow tracer. Logs every HTTP step, safe
 * decoded JWT claims (never raw secrets or full bearer tokens), and docs link.
 */
export function createFlowTracer(title = 'How this works') {
  const steps = [];
  return {
    steps,
    record({ title: stepTitle, method, url: reqUrl, status, state = 'done', note, error, claims, docsHref }) {
      const entry = {
        index: steps.length + 1,
        title: stepTitle,
        state,
        request: method && reqUrl ? { method, url: reqUrl } : undefined,
        status,
        note,
        error,
        claims,
        docsHref,
      };
      steps.push(entry);
      const badge = state === 'done' ? 'OK' : state === 'failed' ? 'FAIL' : 'INFO';
      console.log(`\n[${entry.index}] ${badge}: ${stepTitle}`);
      if (entry.request) {
        console.log(`    ${entry.request.method} ${entry.request.url}${status !== undefined ? ` -> ${status}` : ''}`);
      }
      if (note) console.log(`    ${note}`);
      if (error) console.log(`    Error: ${error}`);
      if (claims) console.log(`    Decoded claims: ${JSON.stringify(claims)}`);
      if (docsHref) console.log(`    Docs: ${docsHref}`);
    },
    summary() {
      const failed = steps.filter((s) => s.state === 'failed').length;
      console.log(`\n--- ${title}: ${steps.length} step(s), ${failed} failed ---`);
      return { total: steps.length, failed, steps };
    },
  };
}
