#!/usr/bin/env node
// Cartwise Test Personal Agent — Personal Agent Protocol 1.0 + CIMD + PKCE /
// Device Sign-In + DPoP (RFC 9449) + structured "How this works" flow tracer.
//
// Zero runtime dependencies (Node.js 20+ standard library only).
// Keys are stored locally in files for testing; never add a test agent's
// client_id to a production allow-list.

import { lookup } from 'node:dns/promises';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROTOCOL_VERSION,
  clientAssertion,
  decodeJwtSafe,
  delegation,
  dpopProof,
  exportPrivateJwk,
  generateEs256Key,
  generatePs384Key,
  importPrivateJwk,
  jwkThumbprint,
  nowSeconds,
  peekPayload,
  pkcePair,
  randomId,
  sessionJwt,
  verifyJwt,
} from './jose.mjs';

// ---------------------------------------------------------------------------
// Load ../.env automatically without overriding variables already in the shell.
// ---------------------------------------------------------------------------
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE_ROOT = resolve(AGENT_ROOT, '..');

function loadDotEnv() {
  for (const filePath of [resolve(WORKSPACE_ROOT, '.env'), resolve(process.cwd(), '.env')]) {
    if (!existsSync(filePath)) continue;
    for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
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
    break;
  }
}

loadDotEnv();

const DIR = resolve(AGENT_ROOT, process.env.AGENT_STATE_DIR || '.cartwise-agent');
const PUBLIC_DIR = join(DIR, 'public');
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

const DOCS = {
  protocol: 'https://docs.lumoauth.dev/agents/personal-agent-protocol',
  discovery: 'https://docs.lumoauth.dev/agents/personal-agent-protocol#quick-start',
  verify: 'https://docs.lumoauth.dev/agents/personal-agent-protocol-verify',
  cimd: 'https://docs.lumoauth.dev/mcp/client-id-metadata-documents',
  pkce: 'https://docs.lumoauth.dev/oauth/authorize',
  device: 'https://docs.lumoauth.dev/user-guide/authentication/device-flow',
  dpop: 'https://docs.lumoauth.dev/oauth/security',
  tasks: 'https://docs.lumoauth.dev/agents/personal-agent-protocol#tasks-and-feedback',
  browserJoin: 'https://docs.lumoauth.dev/agents/personal-agent-protocol-sample#browser-join',
  accountSelfService: 'https://docs.lumoauth.dev/user-guide/user-management/account-self-service',
};

// ---------------------------------------------------------------------------
// CLI argument parser
// ---------------------------------------------------------------------------
const [command, ...rest] = process.argv.slice(2);
const flags = {};
const positional = [];
const SWITCHES = new Set(['signed-out', 'device', 'ps384', 'force', 'no-dpop', 'hosted', 'quiet']);

for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) {
    positional.push(rest[i]);
    continue;
  }
  const name = rest[i].slice(2);
  const next = rest[i + 1];
  const takesValue = name === 'insecure-local' ? command === 'discover' : !SWITCHES.has(name);
  if (!takesValue || next === undefined || next.startsWith('--')) flags[name] = true;
  else flags[name] = rest[++i];
}

class Problem extends Error {}
const fail = (message) => {
  throw new Problem(message);
};

// ---------------------------------------------------------------------------
// Structured "How this works" CLI flow tracer (never logs raw tokens/secrets)
// ---------------------------------------------------------------------------
let traceCount = 0;

function traceStep({ title, method, url, status, note, claims, docs }) {
  if (flags.quiet) return;
  traceCount += 1;
  const statusText = status !== undefined ? ` -> HTTP ${status}` : '';
  console.log(`\n[How this works #${traceCount}] ${title}`);
  if (method && url) console.log(`  Request: ${method} ${url}${statusText}`);
  if (note) console.log(`  Detail:  ${note}`);
  if (claims) {
    console.log('  Claims (decoded, no raw secrets):');
    for (const line of JSON.stringify(claims, null, 2).split('\n')) {
      console.log(`    ${line}`);
    }
  }
  if (docs) console.log(`  Docs:    ${docs}`);
}

// ---------------------------------------------------------------------------
// Local state & key storage (public CIMD files isolated in `<DIR>/public/`)
// ---------------------------------------------------------------------------
const file = (name) => join(DIR, name);
const publicFile = (name) => join(PUBLIC_DIR, name);

const readJson = (path, fallback = null) =>
  existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;

function writeJson(path, value, secret = false) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, secret ? { mode: 0o600 } : {});
  if (secret) chmodSync(path, 0o600);
}

function identity() {
  const agent = readJson(publicFile('agent.json'));
  const keys = readJson(file('private-keys.json'));
  if (!agent || !keys) {
    fail(
      `No test agent identity in ${DIR}.\n` +
        'Run: npm run agent -- keygen --client-id https://<your-public-host>/agent.json',
    );
  }
  // Ensure a P-256 DPoP key exists even for identities generated earlier.
  let dpopJwk = keys.dpop;
  if (!dpopJwk) {
    dpopJwk = exportPrivateJwk(generateEs256Key());
    writeJson(file('private-keys.json'), { ...keys, dpop: dpopJwk }, true);
  }
  return {
    clientId: agent.client_id,
    agent,
    es256: importPrivateJwk(keys.es256),
    ps384: importPrivateJwk(keys.ps384),
    dpop: importPrivateJwk(dpopJwk),
  };
}

const rootKey = (id) => (flags.ps384 ? id.ps384 : id.es256);
const state = () => readJson(file('state.json'), { current: null, companies: {} });
const saveState = (value) => writeJson(file('state.json'), value, true);
const tokens = () => readJson(file('tokens.json'), {});
const saveTokens = (value) => writeJson(file('tokens.json'), value, true);

function company(st) {
  const domain = (flags.company || st.current || '').toLowerCase();
  const record = domain ? st.companies[domain] : null;
  if (!record) {
    fail(
      'No discovered Company yet.\n' +
        'Run: npm run agent -- discover shop.example.com --insecure-local http://localhost:8787',
    );
  }
  return record;
}

function shopOriginOf(record) {
  return record.localOrigin || `https://${record.domain}`;
}

// ---------------------------------------------------------------------------
// HTTP with Personal Agent Protocol URL & redirect rules (section 3)
// ---------------------------------------------------------------------------
const INSECURE_LOCAL = flags['insecure-local'] !== undefined;

function isPrivateAddress(address) {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const lower = address.toLowerCase();
  return (
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80') ||
    lower.startsWith('::ffff:')
  );
}

const isLocalHost = (hostname) =>
  hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

async function assertAllowedUrl(url, allowLocal = INSECURE_LOCAL) {
  const target = new URL(url);
  if (allowLocal && isLocalHost(target.hostname)) return;
  if (target.protocol !== 'https:') {
    fail(`Refused ${target.origin}: Personal Agent Protocol requires HTTPS (pass --insecure-local for localhost testing).`);
  }
  if (allowLocal) return;
  const addresses = isIP(target.hostname)
    ? [{ address: target.hostname }]
    : await lookup(target.hostname, { all: true });
  if (addresses.some(({ address }) => isPrivateAddress(address))) {
    fail(`Refused ${target.host}: resolves to a loopback, private, or link-local address.`);
  }
}

async function request(method, url, { headers = {}, body, form, allowLocal = INSECURE_LOCAL } = {}) {
  await assertAllowedUrl(url, allowLocal);
  const init = { method, headers: { Accept: 'application/json', ...headers }, redirect: 'manual' };
  if (form) {
    init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = new URLSearchParams(form).toString();
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const response = await fetch(url, init);
  const text = await response.text();
  let json = null;
  try {
    json = text === '' ? null : JSON.parse(text);
  } catch {
    // Plain text or HTML body.
  }
  return { status: response.status, headers: response.headers, text, json };
}

async function fetchDocument(url, allowLocal = INSECURE_LOCAL) {
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const answer = await request('GET', current, { allowLocal });
    if (answer.status >= 300 && answer.status < 400 && answer.headers.get('location')) {
      current = new URL(answer.headers.get('location'), current).toString();
      continue;
    }
    return { ...answer, finalUrl: current };
  }
  return fail(`Too many redirects from ${url}`);
}

// ---------------------------------------------------------------------------
// Sessions, Delegations, and DPoP-bound tokens
// ---------------------------------------------------------------------------
function delegatedKey(id, record) {
  const stored = record.delegated;
  if (stored && stored.expiresAt > nowSeconds() + 60) {
    return { key: importPrivateJwk(stored.key), delegationJwt: stored.delegation };
  }
  const key = generateEs256Key();
  const lifetime = 6 * 3600;
  const delegationJwt = delegation({
    clientId: id.clientId,
    rootKey: rootKey(id),
    delegatedKey: key,
    lifetime,
  });
  record.delegated = {
    key: exportPrivateJwk(key),
    delegation: delegationJwt,
    expiresAt: nowSeconds() + lifetime,
  };
  return { key, delegationJwt };
}

function buildRequestHeaders(id, record, method, url, tokenEntry) {
  const { key, delegationJwt } = delegatedKey(id, record);
  record.sid ??= randomId();
  const accessToken = tokenEntry?.token ?? null;
  const tokenType = tokenEntry?.token_type || 'Bearer';
  const sessionToken = sessionJwt({
    clientId: id.clientId,
    audience: record.identifier,
    sid: record.sid,
    userId: record.userId,
    method,
    url,
    accessToken,
    delegatedKey: key,
    delegationJwt,
  });

  const headers = {
    'Poppy-Session': sessionToken,
    'Poppy-Version': PROTOCOL_VERSION,
  };
  const decodedClaims = {
    poppy_session: decodeJwtSafe(sessionToken),
  };

  if (accessToken) {
    const isDpop = tokenType.toLowerCase() === 'dpop';
    headers.Authorization = `${isDpop ? 'DPoP' : 'Bearer'} ${accessToken}`;
    if (isDpop) {
      const proof = dpopProof({ key: id.dpop, method, url, accessToken });
      headers.DPoP = proof;
      decodedClaims.dpop_proof = decodeJwtSafe(proof);
    }
  }
  return { headers, decodedClaims };
}

function assertSessionDestination(record, url, allowLocal = INSECURE_LOCAL) {
  if (allowLocal && isLocalHost(new URL(url).hostname)) return;
  const allowed = new Set([`https://${record.domain}`]);
  const add = (value) => {
    try {
      allowed.add(new URL(value).origin);
    } catch {
      // Ignore malformed entry.
    }
  };
  for (const api of record.poppy.apis ?? []) add(api.url);
  for (const protocol of record.poppy.agent?.protocols ?? []) add(protocol.endpoint);
  if (record.poppy.tasks?.endpoint) add(record.poppy.tasks.endpoint);
  if (record.poppy.web?.browser_session_endpoint) add(record.poppy.web.browser_session_endpoint);
  if (!allowed.has(new URL(url).origin)) {
    fail(
      `Refused: ${new URL(url).origin} is not listed in ${record.domain}'s poppy.json. A Session JWT is never sent to an unlisted origin.`,
    );
  }
}

function clientAuth(id, record) {
  return {
    client_id: id.clientId,
    client_assertion_type: ASSERTION_TYPE,
    client_assertion: clientAssertion({
      clientId: id.clientId,
      issuer: record.identifier,
      rootKey: rootKey(id),
    }),
  };
}

/**
 * Call the OAuth token endpoint with optional DPoP proof (RFC 9449), retrying
 * once if the authorization server challenges with `use_dpop_nonce`.
 */
async function postTokenEndpoint(id, record, form, { useDpop = !flags['no-dpop'] } = {}) {
  const endpoint = record.metadata.token_endpoint;
  let nonce = record.dpopNonce || undefined;
  let lastProof = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = {};
    if (useDpop) {
      lastProof = dpopProof({ key: id.dpop, method: 'POST', url: endpoint, nonce });
      headers.DPoP = lastProof;
    }
    const answer = await request('POST', endpoint, {
      headers,
      form: { ...form, ...clientAuth(id, record) },
    });
    const nextNonce = answer.headers.get('dpop-nonce');
    if (nextNonce) record.dpopNonce = nextNonce;

    if (
      useDpop &&
      attempt === 0 &&
      answer.status === 400 &&
      answer.json?.error === 'use_dpop_nonce' &&
      nextNonce
    ) {
      nonce = nextNonce;
      continue;
    }
    return { answer, dpopProofJwt: lastProof };
  }
  return fail('Token endpoint failed after DPoP nonce retry.');
}

function storeTokenResponse(record, response, resource = '') {
  const all = tokens();
  const entry = (all[record.domain] ??= { access: {} });
  if (response.refresh_token) entry.refresh_token = response.refresh_token;
  entry.access[resource] = {
    token: response.access_token,
    token_type: response.token_type || 'Bearer',
    scope: response.scope ?? '',
    expires_at: nowSeconds() + (response.expires_in ?? 3600),
  };
  saveTokens(all);
}

function clearCompanyTokens(domain) {
  const all = tokens();
  delete all[domain];
  saveTokens(all);
}

async function accessTokenFor(id, record, resource = '') {
  const entry = tokens()[record.domain];
  if (!entry?.refresh_token) return null;
  const cached = entry.access[resource];
  if (cached && cached.expires_at > nowSeconds() + 30) return cached;
  const refreshed = await refresh(id, record, { resource });
  if (!refreshed) return null;
  return tokens()[record.domain]?.access[resource] ?? null;
}

async function refresh(id, record, { resource = '', scope = '' } = {}) {
  const entry = tokens()[record.domain];
  if (!entry?.refresh_token) fail('Signed out: there is no refresh token. Run sign-in first.');

  const { answer, dpopProofJwt } = await postTokenEndpoint(id, record, {
    grant_type: 'refresh_token',
    refresh_token: entry.refresh_token,
    ...(resource ? { resource } : {}),
    ...(scope ? { scope } : {}),
  });

  traceStep({
    title: 'Refresh access token at LumoAuth token endpoint',
    method: 'POST',
    url: record.metadata.token_endpoint,
    status: answer.status,
    note:
      answer.status === 200
        ? `Issued a fresh ${answer.json.token_type} access token for scopes "${answer.json.scope}".`
        : `Refresh rejected (${answer.json?.error ?? answer.status}). If the customer disconnected this agent under Authorized apps, local tokens are cleared.`,
    claims: dpopProofJwt ? { dpop_proof: decodeJwtSafe(dpopProofJwt) } : undefined,
    docs: answer.status === 200 ? DOCS.dpop : DOCS.accountSelfService,
  });

  if (answer.status !== 200) {
    if (answer.json?.error === 'invalid_grant') {
      clearCompanyTokens(record.domain);
      console.log('Refresh token is no longer valid (the customer revoked access or the token expired). Continuing signed out.');
      return null;
    }
    fail(`Refresh refused: HTTP ${answer.status} ${answer.json?.error ?? ''} ${answer.json?.error_description ?? ''}`.trim());
  }

  storeTokenResponse(record, answer.json, resource);
  return answer.json;
}

/**
 * Call a Cartwise Shop API endpoint with Poppy-Session + optional DPoP/Bearer
 * access token, handling `400 session_ended` and `401 invalid_token` cleanly.
 */
async function callCompanyApi({ method, url, body, resource = '', extraHeaders = {} }) {
  const id = identity();
  const st = state();
  const record = company(st);
  const allowLocal = INSECURE_LOCAL || Boolean(record.localOrigin);
  assertSessionDestination(record, url, allowLocal);

  for (let attempt = 0; attempt < 2; attempt++) {
    const tokenEntry = flags['signed-out'] ? null : await accessTokenFor(id, record, resource);
    const { headers, decodedClaims } = buildRequestHeaders(
      id,
      record,
      method.toUpperCase(),
      url,
      tokenEntry,
    );
    const answer = await request(method.toUpperCase(), url, {
      headers: { ...headers, ...extraHeaders },
      body,
      allowLocal,
    });
    saveState(st);

    const challenge = answer.headers.get('www-authenticate') ?? '';
    const neededScope = challenge.match(/scope="([^"]*)"/)?.[1];

    traceStep({
      title: `${method.toUpperCase()} ${new URL(url).pathname} (${tokenEntry ? `signed in, ${tokenEntry.token_type}` : 'signed out'})`,
      method: method.toUpperCase(),
      url,
      status: answer.status,
      note:
        answer.status >= 200 && answer.status < 300
          ? 'Cartwise forwarded the Poppy headers to LumoAuth, verified the Session and token, and returned shop data.'
          : answer.status === 401 && !challenge.includes('error=')
            ? `Operation needs customer sign-in for scope "${neededScope ?? '(unspecified)'}".`
            : answer.status === 401
              ? 'Access token was rejected (401 invalid_token). The customer may have revoked this agent on the account page.'
              : answer.status === 403
                ? `Access token lacks required scope "${neededScope ?? ''}".`
                : `Shop relayed LumoAuth error "${answer.json?.error ?? answer.status}".`,
      claims: decodedClaims,
      docs:
        answer.status === 401 && challenge.includes('invalid_token')
          ? DOCS.accountSelfService
          : tokenEntry?.token_type?.toLowerCase() === 'dpop'
            ? DOCS.dpop
            : DOCS.verify,
    });

    // Spec 5.3: on `400 session_ended`, rotate `sid` and retry once.
    if (answer.status === 400 && answer.json?.error === 'session_ended' && attempt === 0) {
      record.sid = randomId();
      saveState(st);
      console.log('The Poppy Session ended. Starting a new Session and retrying once...');
      continue;
    }

    // On `401 invalid_token` while holding tokens, attempt one refresh to detect revocation.
    if (
      answer.status === 401 &&
      challenge.includes('invalid_token') &&
      tokenEntry &&
      attempt === 0
    ) {
      console.log('Received 401 invalid_token. Checking with LumoAuth whether the customer ended access...');
      const refreshed = await refresh(id, record, { resource });
      if (refreshed) {
        continue;
      }
      console.log('Access was revoked by the customer. Re-run `sign-in` to request customer consent again.');
      return { answer, tokenEntry: null, revoked: true };
    }

    return { answer, tokenEntry, revoked: false };
  }
  return fail('Request did not complete after retry.');
}

function printApiResult({ answer, tokenEntry, revoked }) {
  const challenge = answer.headers.get('www-authenticate') ?? '';
  const scope = challenge.match(/scope="([^"]*)"/)?.[1];
  console.log(`\nHTTP ${answer.status}${tokenEntry ? ` (signed in · ${tokenEntry.token_type})` : ' (signed out)'}`);
  if (revoked) {
    console.log('The shop refused the request with HTTP 401 because this agent no longer holds active access.');
    return;
  }
  if (answer.status === 401 && !challenge.includes('error=')) {
    console.log(`Customer account required. Run:\n  npm run agent -- sign-in --scope "${scope ?? 'orders:read orders:write'}"`);
  } else if (answer.status === 401) {
    console.log(`Access token refused (${challenge}). Run \`sign-in\` to authenticate again.`);
  } else if (answer.status === 403 && challenge.includes('insufficient_scope')) {
    console.log(`Access token lacks scope "${scope}". Run \`sign-in\` with all needed scopes.`);
  } else if (answer.status === 400 && answer.json?.error === 'invalid_session') {
    console.log(`invalid_session: ${answer.json.error_description ?? ''}`);
  } else if (answer.status === 429) {
    console.log(`Rate limited. Retry after ${answer.headers.get('retry-after') ?? '?'} seconds.`);
  } else {
    console.log(answer.json ? JSON.stringify(answer.json, null, 2) : answer.text);
  }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
const commands = {
  help() {
    console.log(`Cartwise Test Personal Agent (Personal Agent Protocol ${PROTOCOL_VERSION})

Setup and cryptography:
  self-test
      Offline verification of ES256, PS384, delegations, Session JWTs, DPoP proofs, and PKCE.
  keygen --client-id <https URL of agent.json> [--name "Cartwise Test Agent"] [--redirect-port 8976] [--force]
      Generates private keys in ${DIR}/private-keys.json and public CIMD files in ${PUBLIC_DIR}/.

Discovery and tasks:
  discover [<domain>] [--insecure-local <http://localhost:8787>]
      Fetches poppy.json, protected resource metadata, and issuer RFC 8414 metadata.
  tasks [--hosted] [--insecure-local]
      Lists supported and excluded tasks from LumoAuth's hosted tasks endpoint or Cartwise /api/tasks.
  feedback --task "<phrase>" --description "<text>"
      Reports an unsupported task to LumoAuth's hosted feedback endpoint.

Shopping and customer sign-in:
  catalog [--signed-out] [--insecure-local]
      Browses the Cartwise coffee catalog and inspects the Session cart.
  cart-add <sku> [--qty <n>] [--signed-out] [--insecure-local]
      Adds a coffee SKU to the current Poppy Session cart.
  sign-in [--scope "orders:read orders:write"] [--device] [--no-dpop]
      Signs the customer in using Direct Sign-In (PKCE) or Device Sign-In (--device), with DPoP by default.
  orders [--signed-out] [--insecure-local]
      Lists the customer's coffee orders (requires orders:read).
  order [<sku>] [--qty <n>] [--insecure-local]
      Places a coffee order from <sku> or the current Session cart (requires orders:write).
  cancel <orderId> [--insecure-local]
      Cancels an order (requires orders:write).
  call <METHOD> <url> [--data '<json>'] [--signed-out] [--resource <url>] [--insecure-local]
      Calls any endpoint listed in the Company's poppy.json.

Session lifecycle:
  refresh [--scope "<scopes>"] [--resource "<url>"] [--no-dpop]
      Refreshes the access token (or detects revocation if the customer ended access).
  sign-out
      Revokes the refresh token at LumoAuth's revocation endpoint.
  browse [<path>] [--endpoint <url>] [--signed-out] [--insecure-local]
      Runs the 3-step browser-session join (Personal Agent Protocol section 6).
  new-session
      Rotates the Session ID (sid) so the next request starts a fresh Session.

Global options:
  --company <domain>   Target a specific discovered Company
  --ps384              Sign client assertions and delegations with the RSA PS384 key
  --insecure-local     TEST ONLY: allow http://localhost targets
  --quiet              Suppress structured "How this works" trace blocks`);
  },

  keygen() {
    const clientId = flags['client-id'] || process.env.LUMOAUTH_AGENT_CLIENT_ID;
    if (typeof clientId !== 'string' || !clientId.startsWith('https://') || new URL(clientId).pathname === '/') {
      fail('Give --client-id (or set LUMOAUTH_AGENT_CLIENT_ID): the public https:// URL where you will host agent.json, with a path.');
    }
    if (existsSync(file('private-keys.json')) && !flags.force) {
      fail(`${DIR} already holds an identity. Pass --force to replace it.`);
    }

    const port = Number(flags['redirect-port'] ?? 8976);
    const es256 = generateEs256Key();
    const ps384 = generatePs384Key();
    const dpop = generateEs256Key();
    const jwksUri = new URL('jwks.json', clientId).toString();
    const agent = {
      client_id: clientId,
      client_name: typeof flags.name === 'string' ? flags.name : 'Cartwise Test Agent',
      jwks_uri: jwksUri,
      redirect_uris: [`http://127.0.0.1:${port}/callback`],
      token_endpoint_auth_method: 'private_key_jwt',
    };

    writeJson(
      file('private-keys.json'),
      {
        es256: exportPrivateJwk(es256),
        ps384: exportPrivateJwk(ps384),
        dpop: exportPrivateJwk(dpop),
      },
      true,
    );
    writeJson(publicFile('agent.json'), agent);
    writeJson(publicFile('jwks.json'), { keys: [es256.publicJwk, ps384.publicJwk] });

    console.log(`Created test personal agent identity in ${DIR}.`);
    console.log('\nHost ONLY these two public files over HTTPS with Content-Type: application/json and no redirects:');
    console.log(`  ${publicFile('agent.json')} -> ${clientId}`);
    console.log(`  ${publicFile('jwks.json')}  -> ${jwksUri}`);
    console.log(`\nNever host or commit ${file('private-keys.json')}.`);
    console.log(`Docs: ${DOCS.cimd}`);
  },

  'self-test'() {
    const root = generateEs256Key();
    const rsa = generatePs384Key(2048);
    const delegated = generateEs256Key();
    const dpopKey = generateEs256Key();
    const clientId = 'https://agent.example.com/cartwise/agent.json';
    const issuer = 'https://app.lumoauth.dev/orgs/acme-corp/api/v1';

    const check = (name, ok) => {
      console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
      if (!ok) process.exitCode = 1;
    };

    for (const [label, key] of [
      ['ES256', root],
      ['PS384', rsa],
    ]) {
      const assertion = verifyJwt(clientAssertion({ clientId, issuer, rootKey: key }), key.publicJwk);
      check(
        `client_assertion (${label}): aud is issuer string and sub is client_id`,
        assertion?.payload.aud === issuer && assertion?.payload.sub === clientId,
      );
      const dlg = delegation({ clientId, rootKey: key, delegatedKey: delegated });
      const verifiedDlg = verifyJwt(dlg, key.publicJwk);
      check(
        `poppy-delegation+jwt (${label}): typ, cnf.jwk, no sub/aud`,
        verifiedDlg?.header.typ === 'poppy-delegation+jwt' &&
          verifiedDlg?.payload.cnf?.jwk?.x === delegated.publicJwk.x &&
          !('sub' in verifiedDlg.payload) &&
          !('aud' in verifiedDlg.payload),
      );
    }

    const dlg = delegation({ clientId, rootKey: root, delegatedKey: delegated });
    const jwt = sessionJwt({
      clientId,
      audience: issuer,
      sid: randomId(),
      userId: 'usr_cartwise_test',
      method: 'post',
      url: 'https://shop.example.com/api/orders?dry_run=1#top',
      accessToken: 'token',
      delegatedKey: delegated,
      delegationJwt: dlg,
    });
    const session = verifyJwt(jwt, delegated.publicJwk);
    check('Poppy-Session JWT: signed by delegated P-256 key (ES256)', session !== null && session.header.alg === 'ES256');
    check('Poppy-Session JWT: kid equals RFC 7638 thumbprint of delegated key', session?.header.kid === jwkThumbprint(delegated.publicJwk));
    check('Poppy-Session JWT: carries poppy_dlg and typ poppy-session+jwt', session?.header.poppy_dlg === dlg && session?.header.typ === 'poppy-session+jwt');
    check('Poppy-Session JWT: htm and htu exclude query and fragment', session?.payload.htm === 'POST' && session?.payload.htu === 'https://shop.example.com/api/orders');
    check('Poppy-Session JWT: ath equals SHA-256 base64url of access token', session?.payload.ath === 'PEaenWxYddN6Q_NT1PiOYfz4EsZu7jRXRlpAsNpBU-A');
    check('Poppy-Session JWT: does not verify under root JWKS key', verifyJwt(jwt, root.publicJwk) === null);

    const proof = dpopProof({
      key: dpopKey,
      method: 'POST',
      url: 'https://shop.example.com/api/orders?foo=bar',
      accessToken: 'token',
      nonce: 'server-nonce-1',
    });
    const verifiedProof = verifyJwt(proof, dpopKey.publicJwk);
    check(
      'DPoP proof (RFC 9449): typ dpop+jwt, embedded jwk, htm, htu, ath, nonce',
      verifiedProof?.header.typ === 'dpop+jwt' &&
        verifiedProof?.header.jwk?.x === dpopKey.publicJwk.x &&
        verifiedProof?.payload.htm === 'POST' &&
        verifiedProof?.payload.htu === 'https://shop.example.com/api/orders' &&
        verifiedProof?.payload.ath === 'PEaenWxYddN6Q_NT1PiOYfz4EsZu7jRXRlpAsNpBU-A' &&
        verifiedProof?.payload.nonce === 'server-nonce-1',
    );

    const pkce = pkcePair();
    check('PKCE S256 pair generated', pkce.verifier.length >= 43 && pkce.challenge.length === 43);

    console.log(process.exitCode ? 'Self-test FAILED.' : 'Self-test passed.');
  },

  async discover() {
    const domain = (positional[0] || process.env.COMPANY_DOMAIN || '').trim().toLowerCase();
    if (!domain) fail('Give the Company domain, for example: discover shop.example.com');
    const localOrigin =
      typeof flags['insecure-local'] === 'string'
        ? flags['insecure-local'].replace(/\/+$/, '')
        : flags['insecure-local'] === true
          ? (process.env.PUBLIC_ORIGIN || 'http://localhost:8787').replace(/\/+$/, '')
          : null;
    const origin = localOrigin ?? `https://${domain}`;
    const allowLocal = Boolean(localOrigin);

    const docUrl = `${origin}/.well-known/poppy.json`;
    const doc = await fetchDocument(docUrl, allowLocal);
    traceStep({
      title: 'Discover Company document (poppy.json)',
      method: 'GET',
      url: docUrl,
      status: doc.status,
      note:
        doc.status === 200
          ? `Read organization "${doc.json?.organization?.name}" and scopes: ${Object.keys(doc.json?.auth?.scopes ?? {}).join(', ') || 'none'}.`
          : 'Could not read poppy.json from the Company origin.',
      docs: DOCS.discovery,
    });
    if (doc.status !== 200 || !doc.json) fail(`No poppy.json at ${origin} (HTTP ${doc.status}).`);

    const finalUrl = new URL(doc.finalUrl);
    if (finalUrl.pathname !== '/.well-known/poppy.json' || finalUrl.search !== '') {
      fail('The document was not served at /.well-known/poppy.json.');
    }
    const poppy = doc.json;
    if (String(poppy.protocol_version ?? '').split('.')[0] !== PROTOCOL_VERSION.split('.')[0]) {
      fail(`Protocol version ${poppy.protocol_version} is not compatible with ${PROTOCOL_VERSION}.`);
    }
    const servedBy = localOrigin ? domain : finalUrl.host;
    if (String(poppy.organization?.domain ?? '').toLowerCase() !== servedBy.toLowerCase()) {
      fail(`organization.domain is "${poppy.organization?.domain}", expected "${servedBy}".`);
    }
    if (!poppy.agent && !poppy.apis && !poppy.web) {
      fail('poppy.json lists no interface (agent, apis, or web).');
    }

    const prmUrl = `${origin}/.well-known/oauth-protected-resource`;
    const prm = await request('GET', prmUrl, { allowLocal });
    traceStep({
      title: 'Read OAuth Protected Resource Metadata (RFC 9728)',
      method: 'GET',
      url: prmUrl,
      status: prm.status,
      note:
        prm.status === 200
          ? `Resource "${prm.json?.resource}" names authorization server ${(prm.json?.authorization_servers ?? []).join(', ')}.`
          : 'Protected resource metadata was not returned.',
      docs: DOCS.discovery,
    });

    let identifier = `https://${servedBy.toLowerCase()}`;
    let metadata = null;
    if (prm.status === 200 && prm.json) {
      if (prm.json.resource !== `https://${servedBy}`) {
        fail(`Protected resource metadata is for "${prm.json.resource}", not https://${servedBy}.`);
      }
      const servers = prm.json.authorization_servers ?? [];
      if (servers.length > 1 && !servers.includes(poppy.auth?.issuer)) {
        fail('Multiple authorization servers listed, and auth.issuer names none of them.');
      }
      const issuer = servers.length > 1 ? poppy.auth.issuer : servers[0];
      if (issuer) {
        if (poppy.auth?.issuer && poppy.auth.issuer !== issuer) {
          fail('auth.issuer does not match authorization_servers.');
        }
        const at = new URL(issuer);
        const metadataUrl = `${at.origin}/.well-known/oauth-authorization-server${at.pathname === '/' ? '' : at.pathname}`;
        const answer = await request('GET', metadataUrl);
        traceStep({
          title: 'Confirm bidirectional domain link in issuer metadata (RFC 8414)',
          method: 'GET',
          url: metadataUrl,
          status: answer.status,
          note:
            answer.status === 200
              ? `Issuer confirms https://${servedBy} in protected_resources so another site cannot spoof this issuer.`
              : 'Could not read issuer RFC 8414 metadata.',
          docs: DOCS.discovery,
        });
        if (answer.status !== 200 || !answer.json) {
          fail(`No authorization server metadata at ${metadataUrl} (HTTP ${answer.status}).`);
        }
        metadata = answer.json;
        if (metadata.issuer !== issuer) fail(`Metadata issuer "${metadata.issuer}" does not match "${issuer}".`);
        if (!(metadata.protected_resources ?? []).includes(`https://${servedBy.toLowerCase()}`)) {
          fail(`Issuer does not list https://${servedBy} in protected_resources.`);
        }
        if (!(metadata.grant_types_supported ?? []).includes('refresh_token')) {
          fail('grant_types_supported lacks refresh_token.');
        }
        if (!metadata.token_endpoint || !metadata.revocation_endpoint) {
          fail('Metadata lacks token_endpoint or revocation_endpoint.');
        }
        identifier = issuer;
      }
    } else if (prm.status !== 404) {
      fail(`Protected resource metadata answered HTTP ${prm.status}.`);
    }

    const st = state();
    const known = st.companies[domain];
    const keep = known && known.identifier === identifier;
    st.companies[domain] = {
      domain,
      localOrigin,
      identifier,
      poppy,
      metadata,
      userId: keep ? known.userId : `usr_${randomId(12)}`,
      sid: keep ? known.sid : undefined,
      delegated: keep ? known.delegated : undefined,
      dpopNonce: keep ? known.dpopNonce : undefined,
    };
    st.current = domain;
    saveState(st);

    const signInModes = [];
    if (metadata && poppy.auth?.disabled !== true) {
      if (metadata.grant_types_supported.includes('authorization_code')) signInModes.push('Direct Sign-In (PKCE)');
      if (metadata.grant_types_supported.includes(DEVICE_GRANT)) signInModes.push('Device Sign-In (RFC 8628)');
    }
    console.log(`\nCompany      ${poppy.organization.name} (${domain})`);
    console.log(`Identifier   ${identifier}`);
    console.log(`Sign-in      ${signInModes.length ? signInModes.join(', ') : 'not offered'}`);
    for (const [scope, description] of Object.entries(poppy.auth?.scopes ?? {})) {
      const hint = poppy.auth.scope_hints?.[scope];
      console.log(
        `  scope ${scope}: ${description}${hint ? ` [changes: ${hint.changes}, personal_data: ${hint.personal_data}]` : ''}`,
      );
    }
    for (const api of poppy.apis ?? []) console.log(`API          ${api.type} ${api.url}: ${api.description}`);
    if (poppy.web) {
      console.log(`Website      ${poppy.web.disabled ? 'disabled' : poppy.web.browser_session_endpoint ?? 'signed-out browsing'}`);
    }
    if (poppy.tasks) console.log(`Tasks        ${poppy.tasks.endpoint}`);
  },

  async catalog() {
    const record = company(state());
    const url = `${shopOriginOf(record)}/api/catalog`;
    const result = await callCompanyApi({ method: 'GET', url });
    printApiResult(result);
  },

  async 'cart-add'() {
    const sku = positional[0] || 'ethiopia-yirgacheffe-340g';
    const quantity = Number(flags.qty ?? 1);
    const record = company(state());
    const url = `${shopOriginOf(record)}/api/cart`;
    const result = await callCompanyApi({ method: 'POST', url, body: { sku, quantity } });
    printApiResult(result);
  },

  async orders() {
    const record = company(state());
    const url = `${shopOriginOf(record)}/api/orders`;
    const result = await callCompanyApi({ method: 'GET', url });
    printApiResult(result);
  },

  async order() {
    const sku = positional[0];
    const quantity = Number(flags.qty ?? 1);
    const record = company(state());
    const url = `${shopOriginOf(record)}/api/orders`;
    const body = sku ? { sku, quantity } : {};
    const result = await callCompanyApi({
      method: 'POST',
      url,
      body,
      extraHeaders: { 'Idempotency-Key': `cw_${randomId(12)}` },
    });
    printApiResult(result);
  },

  async cancel() {
    const orderId = positional[0];
    if (!orderId) fail('Give the order ID to cancel, for example: cancel ord_cw_1089');
    const record = company(state());
    const url = `${shopOriginOf(record)}/api/orders/${encodeURIComponent(orderId)}/cancel`;
    const result = await callCompanyApi({ method: 'POST', url });
    printApiResult(result);
  },

  async tasks() {
    const id = identity();
    const st = state();
    const record = company(st);
    const useHosted = flags.hosted || Boolean(record.poppy.tasks?.endpoint && !record.localOrigin);
    const endpoint = useHosted ? record.poppy.tasks?.endpoint : `${shopOriginOf(record)}/api/tasks`;
    if (!endpoint) fail('This Company lists no tasks endpoint.');

    const allowLocal = !useHosted && (INSECURE_LOCAL || Boolean(record.localOrigin));
    assertSessionDestination(record, endpoint, allowLocal);
    // Tasks endpoints carry a Poppy-Session header and no access token.
    const { headers, decodedClaims } = buildRequestHeaders(id, record, 'GET', endpoint, null);
    const answer = await request('GET', endpoint, { headers, allowLocal });
    saveState(st);

    traceStep({
      title: 'Fetch available and excluded tasks',
      method: 'GET',
      url: endpoint,
      status: answer.status,
      note: 'Tasks endpoints verify Poppy-Session without requiring a customer access token.',
      claims: decodedClaims,
      docs: DOCS.tasks,
    });
    if (answer.status !== 200) fail(`Tasks endpoint answered HTTP ${answer.status}: ${answer.text}`);
    console.log(JSON.stringify(answer.json, null, 2));
  },

  async call() {
    const [method, url] = positional;
    if (!method || !url) fail('Usage: call <METHOD> <url> [--data <json>]');
    const result = await callCompanyApi({
      method,
      url,
      body: typeof flags.data === 'string' ? flags.data : undefined,
      resource: typeof flags.resource === 'string' ? flags.resource : '',
    });
    printApiResult(result);
  },

  async 'sign-in'() {
    const id = identity();
    const st = state();
    const record = company(st);
    const scope = typeof flags.scope === 'string' ? flags.scope : 'orders:read orders:write';
    if (!record.metadata) fail('This Company has no issuer: it offers signed-out Sessions only.');
    if (record.poppy.auth?.disabled === true) fail('This Company has sign-in disabled.');
    const metadata = record.metadata;
    const useDpop = !flags['no-dpop'];

    if (flags.device) {
      if (!metadata.device_authorization_endpoint) fail('This Company does not offer Device Sign-In.');
      const start = await request('POST', metadata.device_authorization_endpoint, {
        form: { scope, ...clientAuth(id, record) },
      });
      traceStep({
        title: 'Start Device Sign-In (RFC 8628)',
        method: 'POST',
        url: metadata.device_authorization_endpoint,
        status: start.status,
        note: `Authenticated via private_key_jwt CIMD identity (${id.clientId}) for scopes "${scope}".`,
        docs: DOCS.device,
      });
      if (start.status !== 200) {
        fail(`Device Sign-In refused: ${start.json?.error ?? start.status} ${start.json?.error_description ?? ''}`);
      }
      const linkHost = new URL(start.json.verification_uri).hostname;
      const trusted = [new URL(record.identifier).hostname, record.domain.split(':')[0]];
      if (!trusted.some((host) => linkHost === host || linkHost.endsWith(`.${host}`))) {
        fail(`Refused verification_uri on untrusted host ${linkHost}.`);
      }

      console.log(`\nSign in to ${record.poppy.organization.name} (${record.domain}):`);
      console.log(`  Open: ${start.json.verification_uri}`);
      console.log(`  Code: ${start.json.user_code}`);

      let interval = start.json.interval ?? 5;
      const deadline = Date.now() + (start.json.expires_in ?? 600) * 1000;
      while (Date.now() < deadline) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, interval * 1000));
        const { answer: poll, dpopProofJwt } = await postTokenEndpoint(
          id,
          record,
          { grant_type: DEVICE_GRANT, device_code: start.json.device_code },
          { useDpop },
        );
        saveState(st);
        if (poll.status === 200) {
          storeTokenResponse(record, poll.json);
          traceStep({
            title: `Device Sign-In approved (${poll.json.token_type} token issued)`,
            method: 'POST',
            url: metadata.token_endpoint,
            status: poll.status,
            note: `Granted scopes: "${poll.json.scope}". Token is ${useDpop ? 'DPoP-bound to the agent P-256 key' : 'Bearer'}.`,
            claims: dpopProofJwt ? { dpop_proof: decodeJwtSafe(dpopProofJwt) } : undefined,
            docs: useDpop ? DOCS.dpop : DOCS.device,
          });
          console.log(`\nSigned in (${poll.json.token_type}). Granted scopes: ${poll.json.scope}`);
          return;
        }
        if (poll.json?.error === 'slow_down') interval += 5;
        else if (poll.json?.error !== 'authorization_pending') {
          fail(`Device Sign-In ended: ${poll.json?.error ?? poll.status}`);
        }
      }
      fail('Device Sign-In request expired.');
    }

    if (!metadata.authorization_endpoint) fail('This Company does not offer Direct Sign-In.');
    const redirectUri =
      id.agent.redirect_uris.find((uri) => uri.startsWith('http://127.0.0.1')) ??
      fail('agent.json has no loopback redirect URI.');
    const port = Number(new URL(redirectUri).port);
    const pkce = pkcePair();
    const oauthState = randomId();
    const authorize = new URL(metadata.authorization_endpoint);
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id: id.clientId,
      redirect_uri: redirectUri,
      scope,
      state: oauthState,
      code_challenge: pkce.challenge,
      code_challenge_method: 'S256',
      prompt: 'consent',
    }).toString();

    const callback = await new Promise((resolvePromise, reject) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, redirectUri);
        if (url.pathname !== new URL(redirectUri).pathname) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Signed in to Cartwise. You can close this tab and return to the terminal.');
        server.close();
        resolvePromise(Object.fromEntries(url.searchParams));
      });
      server.on('error', (error) =>
        reject(
          error.code === 'EADDRINUSE'
            ? new Problem(`Port ${port} is in use. Stop the other sign-in command first.`)
            : error,
        ),
      );
      server.listen(port, '127.0.0.1', () => {
        console.log(`\nOpen this link in the customer's browser on this computer:\n\n  ${authorize}\n`);
        console.log('Waiting for the redirect...');
      });
    });

    if (callback.state !== oauthState) fail('Redirect state mismatch.');
    if (callback.iss !== record.identifier) {
      fail(`RFC 9207 issuer mismatch: redirect named "${callback.iss}", expected "${record.identifier}".`);
    }
    if (callback.error) {
      console.log(
        callback.error === 'access_denied'
          ? 'The customer declined consent.'
          : `Sign-in refused: ${callback.error} ${callback.error_description ?? ''}`,
      );
      return;
    }

    const { answer: exchange, dpopProofJwt } = await postTokenEndpoint(
      id,
      record,
      {
        grant_type: 'authorization_code',
        code: callback.code,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      },
      { useDpop },
    );
    saveState(st);
    if (exchange.status !== 200) {
      fail(`Code exchange refused: ${exchange.json?.error ?? exchange.status} ${exchange.json?.error_description ?? ''}`);
    }
    storeTokenResponse(record, exchange.json);

    traceStep({
      title: `Exchanged authorization code with PKCE + ${useDpop ? 'DPoP' : 'Bearer'}`,
      method: 'POST',
      url: metadata.token_endpoint,
      status: exchange.status,
      note: `Granted scopes: "${exchange.json.scope}". Token type: ${exchange.json.token_type}.`,
      claims: dpopProofJwt ? { dpop_proof: decodeJwtSafe(dpopProofJwt) } : undefined,
      docs: useDpop ? DOCS.dpop : DOCS.pkce,
    });
    console.log(`\nSigned in (${exchange.json.token_type}). Granted scopes: ${exchange.json.scope}`);
  },

  async refresh() {
    const id = identity();
    const st = state();
    const record = company(st);
    const resource = typeof flags.resource === 'string' ? flags.resource : '';
    const answer = await refresh(id, record, {
      resource,
      scope: typeof flags.scope === 'string' ? flags.scope : '',
    });
    saveState(st);
    if (!answer) return;
    const claims = peekPayload(answer.access_token);
    console.log(`Refreshed access token for ${resource || 'default Cartwise services'}`);
    console.log(`  scope       ${answer.scope}`);
    console.log(`  token_type  ${answer.token_type}`);
    console.log(`  expires_in  ${answer.expires_in}`);
    if (claims?.aud) console.log(`  aud         ${JSON.stringify(claims.aud)}`);
  },

  async 'sign-out'() {
    const id = identity();
    const record = company(state());
    const entry = tokens()[record.domain];
    if (!entry?.refresh_token) {
      console.log('Already signed out.');
      return;
    }
    const answer = await request('POST', record.metadata.revocation_endpoint, {
      form: { token: entry.refresh_token, token_type_hint: 'refresh_token', ...clientAuth(id, record) },
    });
    traceStep({
      title: 'Revoke refresh token at LumoAuth',
      method: 'POST',
      url: record.metadata.revocation_endpoint,
      status: answer.status,
      note: 'Revoked the agent refresh token. The Poppy Session continues signed out.',
      docs: DOCS.protocol,
    });
    if (answer.status !== 200) fail(`Revocation refused: HTTP ${answer.status}`);
    clearCompanyTokens(record.domain);
    console.log('Signed out. The Poppy Session continues signed out.');
  },

  async feedback() {
    const { task, description } = flags;
    if (typeof task !== 'string' || typeof description !== 'string') {
      fail('Give --task and --description.');
    }
    const id = identity();
    const st = state();
    const record = company(st);
    const tasksEndpoint = record.poppy.tasks?.endpoint ?? fail('This Company lists no hosted tasks endpoint.');
    assertSessionDestination(record, tasksEndpoint);
    const { headers: listHeaders } = buildRequestHeaders(id, record, 'GET', tasksEndpoint, null);
    const listing = await request('GET', tasksEndpoint, { headers: listHeaders });
    const endpoint = listing.json?.feedback?.endpoint ?? fail('This Company does not accept feedback.');
    if (new URL(endpoint).origin !== new URL(tasksEndpoint).origin) {
      assertSessionDestination(record, endpoint);
    }
    const { headers: postHeaders, decodedClaims } = buildRequestHeaders(id, record, 'POST', endpoint, null);
    const answer = await request('POST', endpoint, {
      headers: postHeaders,
      body: { task, description },
    });
    saveState(st);
    traceStep({
      title: 'Submit task feedback to LumoAuth',
      method: 'POST',
      url: endpoint,
      status: answer.status,
      note: 'Report is stored in LumoAuth under AI Agents -> Personal agents -> Feedback.',
      claims: decodedClaims,
      docs: DOCS.tasks,
    });
    if (answer.status === 202) console.log('Feedback report accepted.');
    else if (answer.status === 200) console.log(`Alternative returned:\n${JSON.stringify(answer.json, null, 2)}`);
    else fail(`Feedback refused: HTTP ${answer.status} ${answer.text}`);
  },

  async browse() {
    const id = identity();
    const st = state();
    const record = company(st);
    const allowLocal = INSECURE_LOCAL || Boolean(record.localOrigin);
    const endpoint =
      typeof flags.endpoint === 'string'
        ? flags.endpoint
        : record.localOrigin
          ? `${record.localOrigin}/poppy/browser-session`
          : record.poppy.web?.browser_session_endpoint;
    if (!endpoint) fail('No browser-session endpoint available. Pass --endpoint to specify one.');
    assertSessionDestination(record, endpoint, allowLocal);

    const jar = new Map();
    const keep = (response) => {
      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(';');
        const [name, ...value] = pair.split('=');
        if (/max-age=0/i.test(cookie)) jar.delete(name.trim());
        else jar.set(name.trim(), value.join('='));
      }
    };
    const cookies = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');

    await assertAllowedUrl(endpoint, allowLocal);
    const page = await fetch(endpoint, { redirect: 'manual' });
    keep(page);
    const code = (await page.text()).match(/name="code"\s+value="([^"]+)"/)?.[1] ?? fail('Browser-session page held no code.');

    const authorizeUrl = `${endpoint}/authorize`;
    let tokenEntry = flags['signed-out'] ? null : await accessTokenFor(id, record);
    let reqPack = buildRequestHeaders(id, record, 'POST', authorizeUrl, tokenEntry);
    let authorized = await request('POST', authorizeUrl, {
      headers: reqPack.headers,
      body: { code },
      allowLocal,
    });
    if (authorized.status === 403 && tokenEntry) {
      console.log('Access token lacks poppy:browser-sign-in. Joining signed out.');
      tokenEntry = null;
      reqPack = buildRequestHeaders(id, record, 'POST', authorizeUrl, null);
      authorized = await request('POST', authorizeUrl, {
        headers: reqPack.headers,
        body: { code },
        allowLocal,
      });
    }
    saveState(st);
    traceStep({
      title: 'Authorize one-time browser-session join code',
      method: 'POST',
      url: authorizeUrl,
      status: authorized.status,
      note: tokenEntry
        ? 'Joined browser shares the signed-in Session (requires poppy:browser-sign-in).'
        : 'Joined browser shares the signed-out Session.',
      claims: reqPack.decodedClaims,
      docs: DOCS.browserJoin,
    });
    if (authorized.status !== 204) fail(`Browser join authorization failed: HTTP ${authorized.status}`);

    const submitted = await fetch(endpoint, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookies() },
      body: new URLSearchParams({ code }).toString(),
    });
    keep(submitted);
    if (submitted.status !== 303 && submitted.status !== 302) {
      fail(`Browser did not receive Session cookie: HTTP ${submitted.status}`);
    }

    const target = new URL(positional[0] ?? submitted.headers.get('location') ?? '/orders', endpoint).toString();
    const view = await fetch(target, { headers: { Cookie: cookies() }, redirect: 'manual' });
    const text = (await view.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    console.log(`\nJoined browser (${tokenEntry ? 'signed in' : 'signed out'}).`);
    console.log(`GET ${new URL(target).pathname} -> HTTP ${view.status}\n${text}`);
  },

  'new-session'() {
    const st = state();
    const record = company(st);
    record.sid = randomId();
    saveState(st);
    console.log(`Rotated Poppy Session ID (next sid: ${record.sid}).`);
  },
};

try {
  const run = commands[command ?? 'help'] ?? fail(`Unknown command "${command}". Run: npm run agent -- help`);
  await run();
} catch (error) {
  if (error instanceof Problem) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
