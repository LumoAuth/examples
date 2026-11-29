// Cryptographic helpers for the Cartwise test personal agent using Node.js 20+
// standard library only:
//   - Client assertions (`private_key_jwt`, RFC 7523, Personal Agent Protocol 4.1)
//   - Delegations (`poppy-delegation+jwt`, section 5.2)
//   - Per-request Session JWTs (`poppy-session+jwt`, section 5.2)
//   - DPoP proofs (`dpop+jwt`, RFC 9449)
//   - PKCE pairs (RFC 7636 S256)
//   - Safe JWT claim decoding for "How this works" output (never prints raw tokens)

import {
  constants,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
} from 'node:crypto';

export const SESSION_TYP = 'poppy-session+jwt';
export const DELEGATION_TYP = 'poppy-delegation+jwt';
export const DPOP_TYP = 'dpop+jwt';
export const PROTOCOL_VERSION = '1.0';

export const b64u = (input) => Buffer.from(input).toString('base64url');
export const fromB64u = (text) => Buffer.from(text, 'base64url');
export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const randomId = (bytes = 16) => randomBytes(bytes).toString('base64url');

/** RFC 7638 thumbprint of an EC or RSA public JWK. */
export function jwkThumbprint(jwk) {
  const members =
    jwk.kty === 'EC'
      ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }
      : { e: jwk.e, kty: jwk.kty, n: jwk.n };
  return createHash('sha256').update(JSON.stringify(members)).digest('base64url');
}

function withPublicJwk(privateKey, alg) {
  const { kty, crv, x, y, n, e } = createPublicKey(privateKey).export({ format: 'jwk' });
  const jwk = kty === 'EC' ? { kty, crv, x, y } : { kty, n, e };
  const kid = jwkThumbprint(jwk);
  return { privateKey, alg, kid, publicJwk: { ...jwk, kid, alg, use: 'sig' } };
}

/** Generate an EC P-256 key pair for ES256 root keys, delegated keys, or DPoP keys. */
export function generateEs256Key() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return withPublicJwk(privateKey, 'ES256');
}

/** Generate an RSA key pair for PS384 client assertions and delegations. */
export function generatePs384Key(modulusLength = 3072) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength });
  return withPublicJwk(privateKey, 'PS384');
}

export function exportPrivateJwk(key) {
  return { ...key.privateKey.export({ format: 'jwk' }), kid: key.kid, alg: key.alg };
}

export function importPrivateJwk(jwk) {
  const { kid: _kid, alg, use: _use, ...material } = jwk;
  const privateKey = createPrivateKey({ key: material, format: 'jwk' });
  return withPublicJwk(privateKey, alg ?? (material.kty === 'EC' ? 'ES256' : 'PS384'));
}

/** Sign a compact JWS using ES256 or PS384. */
export function signJwt(header, payload, privateKey) {
  const signingInput = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  let signature;
  if (header.alg === 'ES256') {
    signature = cryptoSign('sha256', Buffer.from(signingInput), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });
  } else if (header.alg === 'PS384') {
    signature = cryptoSign('sha384', Buffer.from(signingInput), {
      key: privateKey,
      padding: constants.RSA_PKCS1_PSS_PADDING,
      saltLength: 48,
    });
  } else {
    throw new Error(`Unsupported alg ${header.alg}`);
  }
  return `${signingInput}.${b64u(signature)}`;
}

/** Verify a compact JWS against a public JWK. Returns { header, payload } or null. */
export function verifyJwt(jwt, publicJwk) {
  const parts = String(jwt).split('.');
  if (parts.length !== 3) return null;
  let header;
  let payload;
  try {
    header = JSON.parse(fromB64u(parts[0]).toString('utf8'));
    payload = JSON.parse(fromB64u(parts[1]).toString('utf8'));
  } catch {
    return null;
  }
  const { kty, crv, x, y, n, e } = publicJwk;
  const key = createPublicKey({
    key: kty === 'EC' ? { kty, crv, x, y } : { kty, n, e },
    format: 'jwk',
  });
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = fromB64u(parts[2]);
  let valid = false;
  if (header.alg === 'ES256') {
    valid = cryptoVerify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature);
  } else if (header.alg === 'PS384') {
    valid = cryptoVerify(
      'sha384',
      data,
      { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 },
      signature,
    );
  }
  return valid ? { header, payload } : null;
}

/** Decode a JWT header and payload for display only (never includes the signature). */
export function decodeJwtSafe(jwt) {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(fromB64u(parts[0]).toString('utf8'));
    const payload = JSON.parse(fromB64u(parts[1]).toString('utf8'));
    const safeHeader = { ...header };
    let delegationClaims = null;
    if (typeof safeHeader.poppy_dlg === 'string') {
      delegationClaims = decodeJwtSafe(safeHeader.poppy_dlg);
      safeHeader.poppy_dlg = '[embedded delegation]';
    }
    const safePayload = { ...payload };
    if (typeof safePayload.ath === 'string' && safePayload.ath.length > 16) {
      safePayload.ath = `${safePayload.ath.slice(0, 12)}...`;
    }
    return {
      header: safeHeader,
      payload: safePayload,
      ...(delegationClaims ? { delegation: delegationClaims } : {}),
    };
  } catch {
    return null;
  }
}

/** Read only a JWT payload without verifying it. */
export function peekPayload(jwt) {
  return decodeJwtSafe(jwt)?.payload ?? null;
}

/**
 * Client assertion (RFC 7523, Personal Agent Protocol 4.1).
 * `aud` is the Company's issuer as a single string, never the token endpoint.
 */
export function clientAssertion({ clientId, issuer, rootKey, lifetime = 60 }) {
  const iat = nowSeconds();
  return signJwt(
    { alg: rootKey.alg, typ: 'JWT', kid: rootKey.kid },
    { iss: clientId, sub: clientId, aud: issuer, iat, exp: iat + lifetime, jti: randomId() },
    rootKey.privateKey,
  );
}

/**
 * Delegation (Personal Agent Protocol 5.2): a root key from jwks_uri vouches
 * for a delegated P-256 key. Names no User and no Company, lasts at most 24h.
 */
export function delegation({ clientId, rootKey, delegatedKey, lifetime = 6 * 3600 }) {
  const iat = nowSeconds();
  const { kty, crv, x, y } = delegatedKey.publicJwk;
  return signJwt(
    { alg: rootKey.alg, typ: DELEGATION_TYP, kid: rootKey.kid },
    { iss: clientId, cnf: { jwk: { kty, crv, x, y } }, iat, exp: iat + lifetime, jti: randomId() },
    rootKey.privateKey,
  );
}

/**
 * Per-request Session JWT (Personal Agent Protocol 5.2).
 * Query and fragment are stripped from `htu`.
 */
export function sessionJwt({
  clientId,
  audience,
  sid,
  userId,
  agentId,
  method,
  url,
  accessToken,
  delegatedKey,
  delegationJwt,
}) {
  const target = new URL(url);
  target.search = '';
  target.hash = '';
  const payload = {
    iss: clientId,
    aud: audience,
    sid,
    sub: userId,
    ...(agentId ? { agent_id: agentId } : {}),
    htm: method.toUpperCase(),
    htu: target.toString(),
    iat: nowSeconds(),
    jti: randomId(),
    ...(accessToken ? { ath: createHash('sha256').update(accessToken).digest('base64url') } : {}),
  };
  return signJwt(
    { typ: SESSION_TYP, alg: 'ES256', kid: delegatedKey.kid, poppy_dlg: delegationJwt },
    payload,
    delegatedKey.privateKey,
  );
}

/** DPoP proof (RFC 9449). Adds `ath` when presenting an access token to a resource. */
export function dpopProof({ key, method, url, accessToken, nonce }) {
  const target = new URL(url);
  target.search = '';
  target.hash = '';
  const { kty, crv, x, y } = key.publicJwk;
  return signJwt(
    { typ: DPOP_TYP, alg: 'ES256', jwk: { kty, crv, x, y } },
    {
      htm: method.toUpperCase(),
      htu: target.toString(),
      iat: nowSeconds(),
      jti: randomId(),
      ...(accessToken ? { ath: createHash('sha256').update(accessToken).digest('base64url') } : {}),
      ...(nonce ? { nonce } : {}),
    },
    key.privateKey,
  );
}

/** PKCE verifier and S256 challenge (RFC 7636). */
export function pkcePair() {
  const verifier = randomId(48);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}
