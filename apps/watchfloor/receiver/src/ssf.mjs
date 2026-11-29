// Bidirectional OpenID SSF 1.0 / CAEP 1.0 helper for Watchfloor.
//
// Manages the ES256 transmitter signing key used to:
//   1. Serve GET /ssf/jwks.json so LumoAuth's Inbound SSF Receiver can verify signatures.
//   2. Sign RFC 8417 Security Event Tokens (SETs) carrying CAEP `session-revoked`.
//   3. Push signed SETs to LumoAuth's RFC 8935 receiver endpoint:
//        POST {LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/hooks/ssf/{SSF_INBOUND_STREAM_ID}
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CAEP_EVENTS = {
  SESSION_REVOKED: 'https://schemas.openid.net/secevent/caep/event-type/session-revoked',
  TOKEN_CLAIMS_CHANGE: 'https://schemas.openid.net/secevent/caep/event-type/token-claims-change',
  ASSURANCE_LEVEL_CHANGE: 'https://schemas.openid.net/secevent/caep/event-type/assurance-level-change',
  CREDENTIAL_CHANGE: 'https://schemas.openid.net/secevent/caep/event-type/credential-change',
  DEVICE_COMPLIANCE_CHANGE: 'https://schemas.openid.net/secevent/caep/event-type/device-compliance-change',
  VERIFICATION: 'https://schemas.openid.net/secevent/ssf/event-type/verification',
};

/** RFC 7638 SHA-256 JWK thumbprint for an EC P-256 public key. */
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
 * Loads an ES256 signing key from disk, or generates and saves a new P-256 keypair.
 * Falls back to an ephemeral in-memory key when `keyPath` is null or not writable.
 */
export function createTransmitterKeyStore(keyPath) {
  let privateKey;
  let storage = 'memory';

  if (keyPath) {
    const resolved = path.resolve(keyPath);
    try {
      if (fs.existsSync(resolved)) {
        privateKey = crypto.createPrivateKey(fs.readFileSync(resolved, 'utf8'));
        storage = resolved;
      } else {
        const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
        privateKey = pair.privateKey;
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(
          resolved,
          privateKey.export({ type: 'pkcs8', format: 'pem' }),
          { mode: 0o600 },
        );
        storage = resolved;
      }
    } catch {
      const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      privateKey = pair.privateKey;
      storage = 'memory (fallback)';
    }
  } else {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    privateKey = pair.privateKey;
  }

  const publicKey = crypto.createPublicKey(privateKey);
  const rawJwk = publicKey.export({ format: 'jwk' });
  const thumbprint = ecJwkThumbprint(rawJwk);
  const publicJwk = {
    kty: rawJwk.kty,
    crv: rawJwk.crv,
    x: rawJwk.x,
    y: rawJwk.y,
    use: 'sig',
    alg: 'ES256',
    kid: thumbprint,
  };

  function getPublicJwks() {
    return { keys: [publicJwk] };
  }

  function getKeyInfo() {
    return { alg: 'ES256', kid: thumbprint, storage };
  }

  /**
   * Builds and signs an RFC 8417 SET carrying CAEP `session-revoked`.
   * Targets either a user email (`sub_id.format = "email"`) or an agent (`sub_id.format = "iss_sub"`).
   */
  function buildSessionRevokedSet({ issuer, audience, subjectEmail, agentId, reason }) {
    const now = Math.floor(Date.now() / 1000);
    const jti = `wf_set_${crypto.randomBytes(16).toString('hex')}`;
    const subId = agentId
      ? {
          format: 'iss_sub',
          iss: issuer,
          sub: agentId.startsWith('agent_') ? agentId : `agent_${agentId}`,
        }
      : {
          format: 'email',
          email: subjectEmail,
        };

    const header = {
      alg: 'ES256',
      typ: 'secevent+jwt',
      kid: thumbprint,
    };
    const payload = {
      iss: issuer,
      aud: audience,
      iat: now,
      jti,
      sub_id: subId,
      events: {
        [CAEP_EVENTS.SESSION_REVOKED]: {
          event_timestamp: now,
          initiating_entity: 'policy',
          reason_admin: {
            en: reason || 'Upstream IdP or EDR reported a revoked session via Watchfloor',
          },
        },
      },
    };

    const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const sig = crypto
      .sign('sha256', Buffer.from(signingInput, 'ascii'), {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      })
      .toString('base64url');

    return {
      jwt: `${signingInput}.${sig}`,
      header,
      payload,
    };
  }

  /**
   * Pushes a signed CAEP `session-revoked` SET to LumoAuth's inbound SSF receiver endpoint.
   */
  async function sendInboundSignal({
    baseUrl,
    orgId,
    streamId,
    bearerToken,
    issuer,
    audience,
    subjectEmail,
    agentId,
    reason,
    fetchImpl = globalThis.fetch,
  }) {
    const signed = buildSessionRevokedSet({ issuer, audience, subjectEmail, agentId, reason });
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/orgs/${encodeURIComponent(orgId)}/hooks/ssf/${encodeURIComponent(streamId)}`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/secevent+jwt',
        Authorization: `Bearer ${bearerToken}`,
        Accept: 'application/json',
      },
      body: signed.jwt,
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text ? { raw: text } : null;
    }
    return {
      ok: response.status === 202,
      status: response.status,
      endpoint,
      decoded: { header: signed.header, payload: signed.payload },
      responseBody: parsed,
    };
  }

  return {
    getPublicJwks,
    getKeyInfo,
    buildSessionRevokedSet,
    sendInboundSignal,
  };
}
