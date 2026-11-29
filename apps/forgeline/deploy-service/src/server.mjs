// Forgeline Deploy Service (Node.js, Express 5) — Hop 3 of the 3-service deploy chain.
//
// Responsibilities:
//   1. Verify the incoming JWT locally against the organization JWKS expecting
//      aud == DEPLOY_SERVICE_RESOURCE and scope `deployments:write`.
//   2. Check the developer's RBAC permission (`deploy.staging` or `deploy.production`)
//      via @lumoauth/backend (`lumo.permissions.check`) with 429 Retry-After backoff.
//   3. Return either a release receipt (200) or a structured refusal (403), always
//      including the complete 3-hop decoded "How this works" audit trail.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  AccessTokenError,
  accessTokenScopes,
  createAccessTokenVerifier,
  issuerFor,
  parseAuthorizationHeader,
} from '@lumoauth/agent';
import { LumoAuthBackend, LumoAuthRateLimitError } from '@lumoauth/backend';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadDotEnv() {
  for (const candidate of [path.resolve(process.cwd(), '.env'), path.resolve(__dirname, '..', '..', '.env')]) {
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
    return;
  }
}

const ENV_PERMISSIONS = {
  staging: 'deploy.staging',
  production: 'deploy.production',
};

const MAX_RATE_LIMIT_ATTEMPTS = 5;

async function checkPermissionWithRetry(lumo, permission, userId) {
  for (let attempt = 1; attempt <= MAX_RATE_LIMIT_ATTEMPTS; attempt++) {
    try {
      return await lumo.permissions.check(permission, undefined, { userId });
    } catch (error) {
      if (!(error instanceof LumoAuthRateLimitError) || attempt === MAX_RATE_LIMIT_ATTEMPTS) {
        throw error;
      }
      const waitSec = error.retryAfter && error.retryAfter > 0 ? error.retryAfter : 2 ** (attempt - 1);
      const jitterMs = Math.floor(Math.random() * 400);
      await new Promise((resolve) => setTimeout(resolve, waitSec * 1000 + jitterMs));
    }
  }
  return false;
}

function readTraceHeader(req) {
  const raw = req.get('x-forgeline-trace');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function createApp(envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  const baseUrl = (env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (env.LUMOAUTH_ORG_ID || '').trim();
  const apiKey = (env.LUMOAUTH_API_KEY || '').trim();
  const deployResource = (env.DEPLOY_SERVICE_RESOURCE || 'https://deploy.forgeline.example.com').trim();
  const port = Number(env.PORT || env.DEPLOY_SERVICE_PORT || 4103);

  const portalUrl = (sub = '') => `${baseUrl}/orgs/${orgId || '<org>'}/portal${sub}`;
  const missingSettings = () => {
    const missing = [];
    if (!orgId) missing.push({ name: 'LUMOAUTH_ORG_ID', hint: 'Sandbox organization slug', portalUrl: portalUrl('') });
    if (!apiKey) {
      missing.push({
        name: 'LUMOAUTH_API_KEY',
        hint: 'API key with authz:check scope for RBAC permission checks',
        portalUrl: portalUrl('/api-keys'),
      });
    }
    return missing;
  };

  const configured = missingSettings().length === 0;
  const issuer = orgId ? issuerFor(baseUrl, orgId) : null;
  const verifier = configured ? createAccessTokenVerifier({ issuer, resource: deployResource }) : null;
  const lumo = configured
    ? new LumoAuthBackend({
        baseUrl,
        orgId,
        secretKey: apiKey,
      })
    : null;

  const app = express();
  app.use(express.json());

  app.get(['/healthz', '/config-check'], (req, res) => {
    const missing = missingSettings();
    res.json({
      ok: true,
      service: 'deploy-service',
      configured: missing.length === 0,
      missing,
      audience: deployResource,
      permissions: ENV_PERMISSIONS,
    });
  });

  // Middleware 1: Verify the deploy-service JWT locally against JWKS and check scope.
  async function requireDeployToken(req, res, next) {
    const missing = missingSettings();
    if (missing.length > 0) {
      return res.status(503).json({
        ok: false,
        error: 'not_configured',
        message: 'deploy-service is missing required LumoAuth settings.',
        missing,
      });
    }

    const header = parseAuthorizationHeader(req.get('authorization'));
    if (!header) {
      return res
        .status(401)
        .set('WWW-Authenticate', `Bearer resource="${deployResource}"`)
        .json({ ok: false, error: 'invalid_token', message: 'Missing Bearer access token.' });
    }

    try {
      req.auth = await verifier.verify(header.token);
    } catch (error) {
      if (!(error instanceof AccessTokenError)) return next(error);
      return res
        .status(401)
        .set('WWW-Authenticate', 'Bearer error="invalid_token"')
        .json({ ok: false, error: error.code || 'invalid_token', message: error.message });
    }

    const scopes = accessTokenScopes(req.auth);
    if (!scopes.includes('deployments:write')) {
      return res.status(403).json({
        ok: false,
        error: 'insufficient_scope',
        message: 'deploy-service requires scope deployments:write',
      });
    }
    next();
  }

  // Final hop: verify RBAC permission for the target environment and return the 3-hop audit trail.
  app.post('/v1/deployments', requireDeployToken, async (req, res, next) => {
    try {
      const environment = String(req.body?.environment || 'staging').toLowerCase();
      const permission = ENV_PERMISSIONS[environment];
      if (!permission) {
        return res.status(400).json({
          ok: false,
          error: 'invalid_environment',
          message: `Unknown environment "${environment}". Use "staging" or "production".`,
        });
      }

      const trace = readTraceHeader(req);
      const scopes = accessTokenScopes(req.auth);
      trace.push({
        hop: 'hop-3 (artifact-service -> deploy-service)',
        service: 'deploy-service',
        action: 'Verified deploy-service audience token locally via JWKS (Express)',
        method: req.method,
        url: `${req.protocol}://${req.get('host')}${req.originalUrl}`,
        status: 200,
        verify_mode: 'local-jwks',
        claims: {
          sub: req.auth.sub,
          aud: req.auth.aud,
          client_id: req.auth.client_id,
          scope: scopes.join(' '),
          exp: req.auth.exp,
        },
        docs_href: 'https://docs.lumoauth.dev/oauth/resource-indicators',
      });

      const allowed = await checkPermissionWithRetry(lumo, permission, req.auth.sub);
      trace.push({
        hop: 'authz (deploy-service -> lumoauth)',
        service: 'deploy-service',
        action: `Checked RBAC permission ${permission} for developer subject ${req.auth.sub}`,
        method: 'POST',
        url: `${baseUrl}/orgs/${orgId}/api/v1/authz/check`,
        status: allowed ? 200 : 403,
        note: allowed
          ? `Allowed: subject ${req.auth.sub} holds ${permission}.`
          : `Denied: subject ${req.auth.sub} does not hold ${permission}.`,
        docs_href: 'https://docs.lumoauth.dev/tracks/backend',
      });

      if (!allowed) {
        return res.status(403).json({
          ok: false,
          error: 'forbidden',
          permission,
          message: `Developer ${req.auth.sub} does not hold the "${permission}" permission for ${environment}.`,
          portal_url: portalUrl('/roles'),
          how_this_works: trace,
        });
      }

      const releaseId = 'rel_' + crypto.randomBytes(6).toString('hex');
      res.status(200).json({
        ok: true,
        release: {
          release_id: releaseId,
          environment,
          service: req.body?.service || 'checkout-api',
          ref: req.body?.ref || 'main',
          build_id: req.body?.build_id || 'bld_unknown',
          artifact_digest: req.body?.artifact_digest || null,
          image_ref: req.body?.image_ref || null,
          deployed_by: req.auth.sub,
          deployed_at: new Date().toISOString(),
        },
        how_this_works: trace,
      });
    } catch (error) {
      next(error);
    }
  });

  app.use((err, _req, res, _next) => {
    console.error('[deploy-service] unhandled error:', err);
    res.status(502).json({
      ok: false,
      error: 'deploy_service_error',
      message: err instanceof Error ? err.message : String(err),
    });
  });

  return { app, port, configured, missingSettings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  loadDotEnv();
  const { app, port } = createApp();
  app.listen(port, () => {
    console.log(`Forgeline deploy-service listening on http://localhost:${port}`);
  });
}
