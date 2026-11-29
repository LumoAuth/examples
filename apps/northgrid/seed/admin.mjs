// Self-contained, zero-dependency Admin API & tracer helper for Northgrid.
// Requires Node.js 20+ (native fetch). Loads `.env` automatically without
// overwriting variables already set in the caller's shell.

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
 * Returns true when `rawUrl` is a public `https://` URL that LumoAuth can call
 * from its hosted servers (SAML ACS/SLO, Back-Channel Logout, Outbound SCIM).
 */
export function isPublicHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.localhost') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Decodes JWT header and payload without verifying the signature.
 * Never returns or logs the raw token string.
 */
export function decodeJwtParts(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const parse = (segment) => {
      const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    };
    return { header: parse(parts[0]), payload: parse(parts[1]) };
  } catch {
    return null;
  }
}

/**
 * Structured "How this works" CLI tracer.
 * Prints each HTTP step, decoded JWT claims (never raw tokens or secrets),
 * and the matching docs.lumoauth.dev link.
 */
export function traceStep({ step, title, method, url, status, claims, note, docs }) {
  console.log(`\n[${step}] ${title}`);
  if (method && url) {
    console.log(`    Request: ${method} ${url}${status !== undefined ? ` -> HTTP ${status}` : ''}`);
  }
  if (note) console.log(`    Detail:  ${note}`);
  if (claims) {
    const summary = {
      alg: claims.header?.alg,
      kid: claims.header?.kid,
      typ: claims.header?.typ,
      iss: claims.payload?.iss,
      sub: claims.payload?.sub,
      aud: claims.payload?.aud,
      sid: claims.payload?.sid,
      email: claims.payload?.email,
      exp: claims.payload?.exp,
    };
    const compact = Object.fromEntries(Object.entries(summary).filter(([, v]) => v !== undefined));
    console.log(`    Claims:  ${JSON.stringify(compact)}`);
  }
  if (docs) console.log(`    Docs:    ${docs}`);
}

/**
 * Creates a LumoAuth Admin API client bound to one organization.
 */
export function createAdminClient({ baseUrl, orgId, apiKey }) {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const encodedOrg = encodeURIComponent(orgId);
  const api = `${cleanUrl}/orgs/${encodedOrg}/api/v1`;
  const portalUrl = `${cleanUrl}/orgs/${encodedOrg}/portal`;
  const samlIdpMetadataUrl = `${cleanUrl}/orgs/${encodedOrg}/saml/idp/metadata`;
  const oidcDiscoveryUrl = `${api}/.well-known/openid-configuration`;
  const jwksUrl = `${api}/.well-known/jwks.json`;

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
      // Keep raw body text for diagnostics.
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
   * Returns an existing item matching `matches`, or creates it via POST.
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
    samlIdpMetadataUrl,
    oidcDiscoveryUrl,
    jwksUrl,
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
