// Zero-dependency Node.js 20+ helper for Runbook's preflight and verification
// scripts. Loads .env automatically and calls real LumoAuth Admin API routes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(__dirname, '..');

/**
 * Tiny built-in .env parser (no external packages). Existing environment
 * variables win so CI or shell overrides take precedence.
 */
export function loadEnv(files = [path.join(APP_ROOT, '.env'), path.join(APP_ROOT, 'sample-app', '.env')]) {
  const loadedFrom = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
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
    loadedFrom.push(path.relative(APP_ROOT, file));
  }
  return loadedFrom;
}

export class ApiError extends Error {
  constructor(method, reqPath, status, body) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${method} ${reqPath} answered ${status}: ${detail}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/**
 * Creates a small Admin API client bound to one LumoAuth organization.
 * Uses `X-API-Key` against `/orgs/{orgId}/api/v1/...`.
 */
export function createAdminClient({
  url = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
  orgId = process.env.LUMOAUTH_ORG_ID,
  apiKey = process.env.LUMOAUTH_API_KEY,
  onTrace,
} = {}) {
  const baseUrl = url.replace(/\/+$/, '');
  const api = orgId ? `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1` : null;

  async function call(method, reqPath, body, { docsHref, note } = {}) {
    if (!api || !apiKey) {
      throw new Error('LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY are required for Admin API calls.');
    }
    const targetUrl = `${api}${reqPath}`;
    const response = await fetch(targetUrl, {
      method,
      headers: {
        'X-API-Key': apiKey,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let parsed = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // Keep raw text when the server returns non-JSON.
    }
    if (onTrace) {
      onTrace({
        method,
        url: targetUrl,
        status: response.status,
        note: note ?? (response.ok ? 'Admin API call succeeded.' : 'Admin API call refused.'),
        docsHref: docsHref ?? 'https://docs.lumoauth.dev/api-reference/authentication',
      });
    }
    if (!response.ok) {
      throw new ApiError(method, reqPath, response.status, parsed);
    }
    return parsed;
  }

  /** Reads every page of an Admin API list endpoint. */
  async function list(reqPath, opts = {}) {
    const items = [];
    for (let page = 1; ; page++) {
      const sep = reqPath.includes('?') ? '&' : '?';
      const answer = await call('GET', `${reqPath}${sep}page=${page}&limit=100`, undefined, opts);
      items.push(...(answer?.data ?? []));
      const paging = answer?.pagination ?? answer?.meta;
      if (!paging?.hasNextPage) return items;
    }
  }

  /**
   * Idempotent resource helper: returns an existing resource matching `matches`,
   * or creates it once with `POST`. Running twice creates no duplicates.
   */
  async function ensure(reqPath, matches, createBody, opts = {}) {
    const found = (await list(reqPath, opts)).find(matches);
    if (found) return { item: found, created: false };
    const created = await call('POST', reqPath, createBody, opts);
    return { item: created?.data ?? created, created: true };
  }

  return { baseUrl, orgId, api, call, list, ensure };
}

/**
 * Formats non-secret .env additions for copy-paste or inspection.
 */
export function printEnv(values, heading = '# Add or confirm these settings in .env:') {
  console.log(`\n${heading}`);
  for (const [name, value] of Object.entries(values)) {
    console.log(`${name}=${value}`);
  }
}

/**
 * Structured "How this works" CLI flow tracer. Logs every HTTP step and docs
 * link without ever printing raw secrets, API keys or full bearer tokens.
 */
export function createFlowTracer(title = 'How this works') {
  const steps = [];
  return {
    steps,
    record({ title: stepTitle, method, url, status, state = 'done', note, error, claims, docsHref }) {
      const entry = {
        index: steps.length + 1,
        title: stepTitle,
        state,
        request: method && url ? { method, url } : undefined,
        status,
        note,
        error,
        claims,
        docsHref,
      };
      steps.push(entry);
      const badge = state === 'done' ? 'OK' : state === 'failed' ? 'FAIL' : 'INFO';
      console.log(`\n[${entry.index}] ${badge} — ${stepTitle}`);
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
