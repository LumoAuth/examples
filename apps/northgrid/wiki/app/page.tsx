import { createRemoteJWKSet, jwtVerify } from 'jose';
import { auth, currentUser } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { WikiApp } from '@/components/WikiApp';
import { getConfigStatus } from '@/lib/config';
import { decodeJwt } from '@/lib/jwt';
import { isSessionRevoked, listRecentBackchannelLogouts } from '@/lib/revoked-sessions';
import type { ErpSummary, FlowStep, JwksKeyInfo, WikiStatusPayload } from '@/lib/types';

export const dynamic = 'force-dynamic';

const DOCS = {
  oidc: 'https://docs.lumoauth.dev/oauth/authorize',
  logout: 'https://docs.lumoauth.dev/oauth/logout',
  keys: 'https://docs.lumoauth.dev/user-guide/applications/signing-keys',
  scim: 'https://docs.lumoauth.dev/integrations/scim-presets',
};

async function loadInitialStatus(): Promise<WikiStatusPayload> {
  const cfg = getConfigStatus();
  const issuer = `${cfg.domain}/orgs/${encodeURIComponent(cfg.orgId)}/api/v1`;
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
  const steps: FlowStep[] = [];

  let discovery: WikiStatusPayload['discovery'] = null;
  try {
    const discRes = await fetch(discoveryUrl, { cache: 'no-store' });
    if (discRes.ok) {
      const data = (await discRes.json()) as {
        issuer?: string;
        jwks_uri?: string;
        end_session_endpoint?: string;
      };
      discovery = {
        issuer: data.issuer || issuer,
        jwksUri: data.jwks_uri || `${issuer}/.well-known/jwks.json`,
        endSessionEndpoint: data.end_session_endpoint || `${issuer}/oauth/logout`,
      };
      steps.push({
        id: 'oidc-discovery',
        title: 'Loaded OpenID Connect discovery document',
        state: 'done',
        request: { method: 'GET', url: discoveryUrl },
        status: discRes.status,
        note: `Issuer ${discovery.issuer} · End-session ${discovery.endSessionEndpoint}`,
        docsHref: DOCS.oidc,
      });
    }
  } catch {
    // Allow rendering offline/first-run cleanly.
  }

  const session = await auth();
  const accessToken = session.getToken();
  const decodedAccessToken = decodeJwt(accessToken);
  const tokenKid = typeof decodedAccessToken?.header.kid === 'string' ? decodedAccessToken.header.kid : null;
  const tokenAlg = typeof decodedAccessToken?.header.alg === 'string' ? decodedAccessToken.header.alg : null;
  const revokedByBackchannel =
    session.isSignedIn && decodedAccessToken ? isSessionRevoked(decodedAccessToken.payload) : false;

  const jwksUri = discovery?.jwksUri || `${issuer}/.well-known/jwks.json`;
  let jwksKeys: JwksKeyInfo[] = [];
  let tokenVerifiedByJwks = false;

  try {
    const jwksRes = await fetch(jwksUri, { cache: 'no-store' });
    if (jwksRes.ok) {
      const jwks = (await jwksRes.json()) as {
        keys?: Array<{ kid?: string; kty?: string; alg?: string; use?: string }>;
      };
      jwksKeys = (jwks.keys ?? []).map((k) => ({
        kid: k.kid || 'unnamed',
        kty: k.kty || 'unknown',
        alg: k.alg || 'RS256',
        use: k.use || 'sig',
        matchesSessionToken: Boolean(tokenKid && k.kid === tokenKid),
      }));
      if (accessToken && !revokedByBackchannel) {
        try {
          await jwtVerify(accessToken, createRemoteJWKSet(new URL(jwksUri)), {
            issuer: discovery?.issuer || issuer,
          });
          tokenVerifiedByJwks = true;
        } catch {
          tokenVerifiedByJwks = false;
        }
      }
      steps.push({
        id: 'jwks-keys',
        title: `Loaded ${jwksKeys.length} active signing key${jwksKeys.length === 1 ? '' : 's'} from JWKS`,
        state: 'done',
        request: { method: 'GET', url: jwksUri },
        status: jwksRes.status,
        note: `Published key IDs: ${jwksKeys.map((k) => k.kid).join(', ') || 'none'}.`,
        docsHref: DOCS.keys,
      });
    }
  } catch {
    // Offline fallback handled below.
  }

  let user: WikiStatusPayload['user'] = null;
  if (session.isSignedIn && !revokedByBackchannel) {
    const profile = await currentUser();
    const sid = typeof decodedAccessToken?.payload.sid === 'string' ? decodedAccessToken.payload.sid : null;
    user = {
      sub: profile?.sub || session.userId || 'unknown',
      email:
        typeof profile?.email === 'string'
          ? profile.email
          : typeof decodedAccessToken?.payload.email === 'string'
            ? decodedAccessToken.payload.email
            : null,
      name:
        typeof profile?.name === 'string'
          ? profile.name
          : typeof decodedAccessToken?.payload.name === 'string'
            ? decodedAccessToken.payload.name
            : null,
      preferredUsername: typeof profile?.preferred_username === 'string' ? profile.preferred_username : null,
      sid,
    };
    steps.push({
      id: 'session-jwt',
      title: `Verified server session for ${user.email || user.sub}`,
      state: tokenVerifiedByJwks ? 'done' : 'active',
      request: { method: 'GET', url: `${issuer}/oauth/userinfo` },
      status: 200,
      note: tokenKid
        ? `Access token signed by key "${tokenKid}" (${tokenAlg || 'JWT'}).`
        : 'Session read from AES-256-GCM sealed httpOnly cookie.',
      decodedToken: decodedAccessToken,
      tokenTitle: 'Wiki OIDC Access Token (JWT)',
      tokenVerified: tokenVerifiedByJwks,
      docsHref: DOCS.oidc,
    });
  } else if (revokedByBackchannel) {
    steps.push({
      id: 'backchannel-revoked',
      title: 'Session ended by OIDC Back-Channel Logout',
      state: 'failed',
      request: { method: 'POST', url: '/api/auth/backchannel-logout' },
      status: 200,
      error: 'LumoAuth delivered a signed logout token for this session.',
      docsHref: DOCS.logout,
    });
  } else {
    steps.push({
      id: 'session-jwt',
      title: 'Waiting for employee sign-in via LumoAuth (LDAP + MFA)',
      state: 'pending',
      request: { method: 'GET', url: '/api/auth/login' },
      note: 'Click "Sign in with LumoAuth" to start PKCE sign-in, or sign in via Northgrid ERP first.',
      docsHref: DOCS.oidc,
    });
  }

  let erp: ErpSummary = {
    reachable: false,
    url: cfg.erpBrowserUrl,
    scimUsers: [],
    idpCertSha256: null,
  };
  try {
    const erpRes = await fetch(`${cfg.erpInternalUrl}/api/state`, { cache: 'no-store' });
    if (erpRes.ok) {
      const erpData = (await erpRes.json()) as {
        idp?: { certSha256?: string | null } | null;
        scim?: {
          users?: Array<{
            id: string;
            userName: string;
            displayName: string;
            active: boolean;
            meta?: { lastModified?: string };
          }>;
        };
      };
      erp = {
        reachable: true,
        url: cfg.erpBrowserUrl,
        idpCertSha256: erpData.idp?.certSha256 ?? null,
        scimUsers: (erpData.scim?.users ?? []).map((u) => ({
          id: u.id,
          userName: u.userName,
          displayName: u.displayName,
          active: u.active,
          lastModified: u.meta?.lastModified || '',
        })),
      };
      steps.push({
        id: 'erp-scim-bridge',
        title: `Checked sibling Northgrid ERP (SAML 2.0 + ${erp.scimUsers.length} SCIM users)`,
        state: 'done',
        request: { method: 'GET', url: `${cfg.erpInternalUrl}/api/state` },
        status: erpRes.status,
        note: 'Outbound SCIM user states sync live from Northgrid ERP.',
        docsHref: DOCS.scim,
      });
    }
  } catch {
    // ERP may not be started yet.
  }

  return {
    isSignedIn: session.isSignedIn && !revokedByBackchannel,
    revokedByBackchannel,
    user,
    tokenKid,
    tokenAlg,
    tokenVerifiedByJwks,
    decodedAccessToken,
    discovery,
    jwksKeys,
    rotationOverlapActive: jwksKeys.length >= 2,
    backchannelLogouts: listRecentBackchannelLogouts(),
    erp,
    steps,
    portalLinks: {
      signingKeys: cfg.signingKeysPortalUrl,
      applications: `${cfg.portalBase}/applications`,
      ldap: cfg.ldapPortalUrl,
      samlCreate: cfg.samlCreateUrl,
      integrations: cfg.integrationsPortalUrl,
      hris: cfg.hrisPortalUrl,
    },
  };
}

export default async function HomePage() {
  const config = getConfigStatus();
  if (!config.ready) {
    return <ConfigCheck config={config} />;
  }
  const initialStatus = await loadInitialStatus();
  return <WikiApp initialStatus={initialStatus} />;
}
