// Forgeline deploy-service (Node.js, Express 5).
//
// POST /v1/deployments releases an image. It needs a token with the audience
// DEPLOY_SERVICE_RESOURCE and the scope deployments:write. Then it asks
// LumoAuth whether the developer holds the permission for the environment:
// deploy.staging or deploy.production.

import crypto from 'node:crypto';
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

export function createApp(envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  const baseUrl = (env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (env.LUMOAUTH_ORG_ID || '').trim();
  const apiKey = (env.DEPLOY_SERVICE_API_KEY || '').trim();
  const deployResource = (env.DEPLOY_SERVICE_RESOURCE || 'https://deploy.forgeline.example.com').trim();
  const port = Number(env.PORT || 4103);

  const portalUrl = (sub = '') => `${baseUrl}/orgs/${orgId || '<org>'}/portal${sub}`;
  const missingSettings = () => {
    const missing = [];
    if (!orgId) missing.push({ name: 'LUMOAUTH_ORG_ID', hint: 'Organization slug', portalUrl: portalUrl('') });
    if (!apiKey) {
      missing.push({
        name: 'DEPLOY_SERVICE_API_KEY',
        hint: 'API key with the scope authz:check',
        portalUrl: portalUrl('/settings/api-keys'),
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
        // The SDK keeps permission answers in memory by default. A release asks every
        // time, so a role change applies to the next deploy.
        cache: false,
      })
    : null;

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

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

  // Verifies the token with the public keys of the organization.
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

  app.post('/v1/deployments', requireDeployToken, async (req, res, next) => {
    try {
      const environment = req.body?.environment;
      const permission = Object.hasOwn(ENV_PERMISSIONS, environment) ? ENV_PERMISSIONS[environment] : null;
      if (!permission) {
        return res.status(400).json({
          ok: false,
          error: 'invalid_environment',
          message: 'Use "staging" or "production".',
        });
      }

      const trace = [];
      const scopes = accessTokenScopes(req.auth);
      trace.push({
        hop: 'gateway -> deploy-service',
        service: 'deploy-service',
        action: 'Verified the token',
        method: req.method,
        url: `${req.protocol}://${req.get('host')}${req.originalUrl}`,
        status: 200,
        verify_mode: 'local JWKS',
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
        hop: 'deploy-service -> lumoauth',
        service: 'deploy-service',
        action: `Checked the permission ${permission} of the developer`,
        method: 'POST',
        url: `${baseUrl}/orgs/${orgId}/api/v1/authz/check`,
        status: 200,
        note: allowed
          ? `Allowed: the developer holds ${permission}.`
          : `Denied: the developer does not hold ${permission}.`,
        docs_href: 'https://docs.lumoauth.dev/api-reference/permissions',
      });

      if (!allowed) {
        return res.status(403).json({
          ok: false,
          error: 'forbidden',
          permission,
          message: `The developer does not hold the permission ${permission}.`,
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
          service: req.body.service ?? null,
          ref: req.body.ref ?? null,
          build_id: req.body.build_id ?? null,
          image_ref: req.body.image_ref ?? null,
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
    if (err?.type?.startsWith?.('entity.')) {
      return res.status(400).json({ ok: false, error: 'invalid_request', message: 'Send a JSON body.' });
    }
    console.error('[deploy-service]', err?.message ?? err);
    res.status(502).json({ ok: false, error: 'deploy_service_error', message: 'The permission check did not work. See the log of deploy-service.' });
  });

  return { app, port, configured, missingSettings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { app, port } = createApp();
  app.listen(port, () => {
    console.log(`Forgeline deploy-service listening on http://localhost:${port}`);
  });
}
