#!/usr/bin/env node
// Sends an inbound OpenID CAEP 1.0 `session-revoked` Security Event Token (SET, RFC 8417)
// to LumoAuth's SSF push receiver endpoint (RFC 8935):
//
//   POST {LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/hooks/ssf/{SSF_INBOUND_STREAM_ID}
//
// Zero external dependencies: signs with ES256 using Node.js 20+ built-in node:crypto,
// sharing the exact same PEM private key and JWK thumbprint `kid` that Watchfloor's
// Express receiver publishes at GET /ssf/jwks.json.
//
// Usage:
//   npm run signal:in
//   node scripts/send-caep-signal.mjs --email maya.chen@northwind-labs.example
//   node scripts/send-caep-signal.mjs --agent agt_123456
//   node scripts/send-caep-signal.mjs --dry-run
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, isConfigured, loadEnv, org, portalUrl, url } from '../seed/admin.mjs';

loadEnv();

const CAEP_SESSION_REVOKED = 'https://schemas.openid.net/secevent/caep/event-type/session-revoked';
const DOCS_SSF_INBOUND = 'https://docs.lumoauth.dev/agents/shared-signals#receiving-signals';

function getArg(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1].trim();
  }
  return fallback;
}

const DRY_RUN = process.argv.includes('--dry-run');
const domain = (process.env.SPRAY_TARGET_DOMAIN || 'northwind-labs.example').trim();
const agentId = getArg('--agent', '');
const subjectEmail = agentId ? '' : getArg('--email', `maya.chen@${domain}`);
const reason = getArg('--reason', 'Identity provider reported a compromised session during Watchfloor drill');

/**
 * Computes an RFC 7638 SHA-256 JWK thumbprint for an EC P-256 public JWK.
 * Used as the `kid` in both GET /ssf/jwks.json and outbound/inbound SET headers.
 */
export function ecJwkThumbprint(publicJwk) {
  const canonical = JSON.stringify({
    crv: publicJwk.crv,
    kty: publicJwk.kty,
    x: publicJwk.x,
    y: publicJwk.y,
  });
  return crypto.createHash('sha256').update(canonical).digest('base64url');
}

/**
 * Loads or generates the ES256 transmitter signing keypair stored on disk.
 */
export function loadOrCreateTransmitterKey(keyPath) {
  const resolved = path.isAbsolute(keyPath) ? keyPath : path.resolve(APP_ROOT, keyPath);
  let privateKey;
  if (fs.existsSync(resolved)) {
    privateKey = crypto.createPrivateKey(fs.readFileSync(resolved, 'utf8'));
  } else {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    privateKey = pair.privateKey;
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(
      resolved,
      privateKey.export({ type: 'pkcs8', format: 'pem' }),
      { mode: 0o600 },
    );
  }
  const publicKey = crypto.createPublicKey(privateKey);
  const exported = publicKey.export({ format: 'jwk' });
  const publicJwk = { kty: exported.kty, crv: exported.crv, x: exported.x, y: exported.y };
  const kid = ecJwkThumbprint(publicJwk);
  return {
    privateKey,
    publicJwk: { ...publicJwk, use: 'sig', alg: 'ES256', kid },
    kid,
    resolvedPath: resolved,
  };
}

/**
 * Signs an RFC 8417 Security Event Token (SET) carrying CAEP `session-revoked`.
 */
export function signCaepSessionRevokedSet({ privateKey, kid, issuer, audience, subjectEmail: email, agentId: agtId, reason: text }) {
  const now = Math.floor(Date.now() / 1000);
  const jti = `wf_set_${crypto.randomBytes(16).toString('hex')}`;
  const subId = agtId
    ? {
        format: 'iss_sub',
        iss: issuer,
        sub: agtId.startsWith('agent_') ? agtId : `agent_${agtId}`,
      }
    : {
        format: 'email',
        email,
      };

  const header = {
    alg: 'ES256',
    typ: 'secevent+jwt',
    kid,
  };
  const payload = {
    iss: issuer,
    aud: audience,
    iat: now,
    jti,
    sub_id: subId,
    events: {
      [CAEP_SESSION_REVOKED]: {
        event_timestamp: now,
        initiating_entity: 'policy',
        reason_admin: { en: text },
      },
    },
  };

  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto
    .sign('sha256', Buffer.from(signingInput, 'ascii'), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    })
    .toString('base64url');

  return {
    jwt: `${signingInput}.${signature}`,
    header,
    payload,
  };
}

function logStep(num, { title, state, method, endpoint, status, note, decoded, docsHref }) {
  const icon = state === 'done' ? '[ok]' : state === 'failed' ? '[!!]' : '[..]';
  console.log(`\n${icon} Step ${num}: ${title}`);
  if (method && endpoint) {
    console.log(`    Request : ${method} ${endpoint}${status !== undefined ? ` -> HTTP ${status}` : ''}`);
  }
  if (note) console.log(`    Note    : ${note}`);
  if (decoded) {
    console.log(`    Header  : ${JSON.stringify(decoded.header)}`);
    console.log(`    Payload : ${JSON.stringify(decoded.payload, null, 2).replace(/\n/g, '\n              ')}`);
  }
  if (docsHref) console.log(`    Docs    : ${docsHref}`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectRun) {
  const streamId = (process.env.SSF_INBOUND_STREAM_ID || '').trim();
  const bearer = (process.env.SSF_INBOUND_BEARER || '').trim();
  const publicReceiver = (process.env.RECEIVER_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const issuer = (process.env.SSF_INBOUND_ISSUER || publicReceiver || 'https://watchfloor.northwind-labs.example').replace(/\/+$/, '');
  const audience = (
    process.env.SSF_INBOUND_AUDIENCE ||
    `${url}/orgs/${isConfigured(org) ? encodeURIComponent(org) : '<org>'}`
  ).replace(/\/+$/, '');
  const keyPath = process.env.SSF_SIGNING_PRIVATE_KEY_PATH || './receiver/.keys/ssf-transmitter.pem';

  const { privateKey, kid, resolvedPath } = loadOrCreateTransmitterKey(keyPath);
  const { jwt, header, payload } = signCaepSessionRevokedSet({
    privateKey,
    kid,
    issuer,
    audience,
    subjectEmail,
    agentId,
    reason,
  });

  console.log('Watchfloor — Inbound CAEP `session-revoked` Signal ("How this works" trace)');
  logStep(1, {
    title: 'Signed RFC 8417 Security Event Token (ES256, typ=secevent+jwt)',
    state: 'done',
    note: `Signed with key ${kid} (${resolvedPath}). Raw JWS signature and bearer secret are never printed.`,
    decoded: { header, payload },
    docsHref: DOCS_SSF_INBOUND,
  });

  if (DRY_RUN) {
    logStep(2, {
      title: 'Dry-run complete (SET not transmitted)',
      state: 'done',
      note: 'Configure SSF_INBOUND_STREAM_ID and SSF_INBOUND_BEARER from the portal Receivers (inbound) tab, then re-run without --dry-run.',
      docsHref: DOCS_SSF_INBOUND,
    });
    process.exit(0);
  }

  const missing = [];
  if (!isConfigured(org)) missing.push('LUMOAUTH_ORG_ID');
  if (!isConfigured(streamId)) missing.push('SSF_INBOUND_STREAM_ID');
  if (!isConfigured(bearer)) missing.push('SSF_INBOUND_BEARER');
  if (missing.length > 0) {
    logStep(2, {
      title: 'Missing inbound SSF receiver settings',
      state: 'failed',
      note:
        `Set ${missing.join(', ')} in .env. Create an inbound receiver in the portal at ` +
        `${portalUrl('agent-guard/security-signals?tab=receivers')} with JWKS URL ` +
        `${publicReceiver || 'https://<your-public-host>'}/ssf/jwks.json.`,
      docsHref: DOCS_SSF_INBOUND,
    });
    process.exit(1);
  }

  const endpoint = `${url}/orgs/${encodeURIComponent(org)}/hooks/ssf/${encodeURIComponent(streamId)}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/secevent+jwt',
      Authorization: `Bearer ${bearer}`,
      Accept: 'application/json',
    },
    body: jwt,
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text ? { raw: text } : null;
  }

  if (response.status === 202) {
    logStep(2, {
      title: 'LumoAuth accepted the inbound CAEP session-revoked SET',
      state: 'done',
      method: 'POST',
      endpoint,
      status: response.status,
      note:
        'HTTP 202 Accepted: LumoAuth verified the signature against GET /ssf/jwks.json, revoked matching sessions and tokens, ' +
        'suspended any agents owned by the user, and re-emitted session-revoked on outbound streams.',
      docsHref: DOCS_SSF_INBOUND,
    });
  } else {
    logStep(2, {
      title: 'LumoAuth rejected the inbound CAEP SET',
      state: 'failed',
      method: 'POST',
      endpoint,
      status: response.status,
      note: parsed?.description || parsed?.err || text || `HTTP ${response.status}`,
      docsHref: DOCS_SSF_INBOUND,
    });
    process.exit(1);
  }
}
