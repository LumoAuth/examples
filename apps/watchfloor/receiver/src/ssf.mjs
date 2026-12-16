// The signing side of the shared signals: Watchfloor sends LumoAuth a signed
// "session revoked" event. LumoAuth fetches the public key from /ssf/jwks.json.
// The console and scripts/send-caep-signal.mjs use the same key file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SESSION_REVOKED = 'https://schemas.openid.net/secevent/caep/event-type/session-revoked';

/** Reads the ES256 key, or creates it at the first start. */
export function loadSigningKey(keyPath) {
  if (!fs.existsSync(keyPath)) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    fs.mkdirSync(path.dirname(keyPath), { recursive: true });
    fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
  const { kty, crv, x, y } = crypto.createPublicKey(privateKey).export({ format: 'jwk' });
  // The key ID is the RFC 7638 thumbprint of the public key.
  const kid = crypto.createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');
  return { privateKey, kid, jwks: { keys: [{ kty, crv, x, y, use: 'sig', alg: 'ES256', kid }] } };
}

/** Signs a security event token (RFC 8417) with the CAEP event `session-revoked`. */
export function signSessionRevoked(key, { issuer, audience, email, reason }) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'ES256', typ: 'secevent+jwt', kid: key.kid };
  const payload = {
    iss: issuer,
    aud: audience,
    iat: now,
    jti: crypto.randomUUID(),
    sub_id: { format: 'email', email },
    events: {
      [SESSION_REVOKED]: {
        event_timestamp: now,
        initiating_entity: 'policy',
        reason_admin: { en: reason },
      },
    },
  };
  const input = [header, payload].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
  const signature = crypto.sign('sha256', Buffer.from(input), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return { jwt: `${input}.${signature.toString('base64url')}`, header, payload };
}

/** Pushes a signed event to the receiver stream of the organization (RFC 8935). */
export async function pushSignal({ baseUrl, orgId, streamId, bearer }, jwt) {
  const url = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/hooks/ssf/${encodeURIComponent(streamId)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/secevent+jwt',
      Authorization: `Bearer ${bearer}`,
      Accept: 'application/json',
    },
    body: jwt,
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // An error page is not JSON. The status says enough.
  }
  return { url, status: response.status, error: response.status === 202 ? null : (body?.description ?? body?.err ?? `HTTP ${response.status}`) };
}
