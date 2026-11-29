#!/usr/bin/env node
/**
 * Signing key inspection and zero-downtime rotation helper for Northgrid.
 *
 * Usage:
 *   node seed/rotate-key.mjs                 # Inspect published JWKS & optionally verify ACCESS_TOKEN
 *   node seed/rotate-key.mjs --token <jwt>   # Verify a specific JWT against live JWKS and print its `kid`
 *   node seed/rotate-key.mjs --watch         # Watch JWKS until a new `kid` appears after Portal rotation
 *
 * Signing key creation, KMS binding, and rotation live in the LumoAuth Portal
 * (there is no Admin API for key rotation):
 *   https://app.lumoauth.dev/orgs/<org>/portal/signing-keys
 */

import { createPublicKey, verify } from 'node:crypto';
import { decodeJwtParts, loadEnvFile, traceStep } from './admin.mjs';

loadEnvFile();

const DOCS_KEYS = 'https://docs.lumoauth.dev/user-guide/applications/signing-keys';
const DOCS_KMS = 'https://docs.lumoauth.dev/integrations/key-storage';

const argv = process.argv.slice(2);
const watchMode = argv.includes('--watch');
const tokenFlagIndex = argv.indexOf('--token');
const cliToken = tokenFlagIndex >= 0 ? argv[tokenFlagIndex + 1] : null;
const tokenToVerify = cliToken || process.env.ACCESS_TOKEN?.trim() || '';

const baseUrl = (process.env.LUMOAUTH_URL || process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = (process.env.LUMOAUTH_ORG_ID || process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || '').trim();

const issuer = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1`;
const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
const portalSigningKeysUrl = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/portal/signing-keys`;

const ALG_TO_NODE_DIGEST = {
  RS256: { digest: 'RSA-SHA256', padding: undefined },
  RS384: { digest: 'RSA-SHA384', padding: undefined },
  RS512: { digest: 'RSA-SHA512', padding: undefined },
  ES256: { digest: 'sha256', dsaEncoding: 'ieee-p1363' },
  ES384: { digest: 'sha384', dsaEncoding: 'ieee-p1363' },
  ES512: { digest: 'sha512', dsaEncoding: 'ieee-p1363' },
};

/**
 * Verifies a compact JWS against a public JWK using Node's built-in crypto module.
 */
export function verifyJwtWithJwk(token, jwk) {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Token is not a compact 3-part JWT.' };
  }
  const decoded = decodeJwtParts(token);
  if (!decoded) {
    return { valid: false, reason: 'Could not decode JWT header or payload.' };
  }

  const alg = decoded.header.alg;
  const spec = ALG_TO_NODE_DIGEST[alg];
  if (!spec) {
    return { valid: false, reason: `Unsupported verification algorithm "${alg}".` };
  }

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const signature = Buffer.from(parts[2], 'base64url');
  const publicKey = createPublicKey({ key: jwk, format: 'jwk' });

  const keyInput = spec.dsaEncoding
    ? { key: publicKey, dsaEncoding: spec.dsaEncoding }
    : publicKey;

  const ok = verify(spec.digest, signingInput, keyInput, signature);
  if (!ok) {
    return { valid: false, reason: 'Signature verification failed against the matching JWK.' };
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof decoded.payload.exp === 'number' && decoded.payload.exp <= now) {
    return { valid: false, reason: `Signature matches, but token expired at ${new Date(decoded.payload.exp * 1000).toISOString()}.`, decoded };
  }

  return { valid: true, decoded };
}

async function fetchDiscoveryAndJwks() {
  const discRes = await fetch(discoveryUrl);
  if (!discRes.ok) {
    throw new Error(`Discovery endpoint answered HTTP ${discRes.status}`);
  }
  const discovery = await discRes.json();
  const jwksRes = await fetch(discovery.jwks_uri);
  if (!jwksRes.ok) {
    throw new Error(`JWKS endpoint answered HTTP ${jwksRes.status}`);
  }
  const jwks = await jwksRes.json();
  return { discovery, jwks, discStatus: discRes.status, jwksStatus: jwksRes.status };
}

function summarizeKeys(keys) {
  return keys.map((k) => `${k.kid} (${k.alg || 'alg?'}, ${k.kty}${k.use ? `, use=${k.use}` : ''})`);
}

async function main() {
  if (!orgId) {
    console.error('Set LUMOAUTH_ORG_ID in .env before running seed/rotate-key.mjs.');
    process.exit(1);
  }
  const { discovery, jwks, discStatus, jwksStatus } = await fetchDiscoveryAndJwks();
  const keys = Array.isArray(jwks.keys) ? jwks.keys : [];

  traceStep({
    step: '1',
    title: 'Loaded organization OpenID Connect discovery document',
    method: 'GET',
    url: discoveryUrl,
    status: discStatus,
    note: `issuer=${discovery.issuer}, jwks_uri=${discovery.jwks_uri}`,
    docs: DOCS_KEYS,
  });

  traceStep({
    step: '2',
    title: `Fetched active signing key set (${keys.length} published key${keys.length === 1 ? '' : 's'})`,
    method: 'GET',
    url: discovery.jwks_uri,
    status: jwksStatus,
    note: keys.length > 0 ? summarizeKeys(keys).join(' | ') : 'No public keys returned.',
    docs: DOCS_KMS,
  });

  if (keys.length >= 2) {
    console.log('\nOverlap detected: multiple signing keys are currently published in JWKS.');
    console.log('During a rotation grace period (24 hours by default), both the old and new keys stay');
    console.log('published so existing tokens verify with no downtime while new tokens use the new primary key.');
  } else {
    console.log('\nTo rotate the signing key with zero downtime (or bind an AWS/GCP/Azure KMS key):');
    console.log(`  1. Open ${portalSigningKeysUrl}`);
    console.log('  2. Click Rotate on the primary key (or Generate new key -> AWS KMS / Google Cloud KMS / Azure Key Vault).');
    console.log('  3. Run `npm run keys:inspect` again, or run `npm run keys:watch` before clicking Rotate.');
  }

  if (tokenToVerify) {
    const decoded = decodeJwtParts(tokenToVerify);
    const tokenKid = decoded?.header?.kid;
    const matchingKey = keys.find((k) => k.kid === tokenKid);

    if (!matchingKey) {
      traceStep({
        step: '3',
        title: 'Token key lookup failed',
        claims: decoded,
        note: `No published key in JWKS matched kid="${tokenKid || 'missing'}".`,
        docs: DOCS_KEYS,
      });
      process.exit(1);
    }

    const result = verifyJwtWithJwk(tokenToVerify, matchingKey);
    traceStep({
      step: '3',
      title: result.valid
        ? `Verified JWT signature using published key "${matchingKey.kid}"`
        : 'JWT verification failed',
      claims: decoded,
      note: result.valid
        ? `Signature valid (${matchingKey.alg || matchingKey.kty}). Old tokens stay valid while "${matchingKey.kid}" remains in JWKS.`
        : result.reason,
      docs: DOCS_KEYS,
    });
    if (!result.valid) process.exit(1);
  }

  if (watchMode) {
    const initialKids = new Set(keys.map((k) => k.kid));
    console.log(`\nWatching ${discovery.jwks_uri} every 5 seconds for a new signing key...`);
    console.log(`Rotate the key now at: ${portalSigningKeysUrl}`);
    console.log('Press Ctrl+C to stop.\n');

    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const latest = await fetchDiscoveryAndJwks();
      const latestKeys = Array.isArray(latest.jwks.keys) ? latest.jwks.keys : [];
      const added = latestKeys.filter((k) => !initialKids.has(k.kid));

      if (added.length > 0) {
        traceStep({
          step: 'ROTATED',
          title: `Detected ${added.length} new signing key(s) in JWKS`,
          method: 'GET',
          url: latest.discovery.jwks_uri,
          status: latest.jwksStatus,
          note: `New: ${summarizeKeys(added).join(', ')} | Full set (${latestKeys.length}): ${summarizeKeys(latestKeys).join(', ')}`,
          docs: DOCS_KEYS,
        });
        console.log('\nZero-downtime overlap active: both previous and new keys are published in JWKS.');
        break;
      }
      process.stdout.write('.');
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('\nKey inspection failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
