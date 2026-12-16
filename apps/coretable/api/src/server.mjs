// Coretable Express B2B API & webhook receiver.
//
// Demonstrates:
//   - Local JWT access token verification (`verifyAccessToken` from `@lumoauth/agent`)
//   - Route authentication (`requireAuth` from `@lumoauth/express`)
//   - Live session/offboarding check (`LumoAuthBackend.auth.introspectToken` from `@lumoauth/backend`)
//   - Strict customer-organization isolation (`org_slug`) and role checks (`org_role`)
//   - Self-service company sign-up creating a customer organization & inviting its first admin
//   - Signed webhook ingestion (`POST /webhooks`) keeping local workspaces & revocations synced

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { verifyAccessToken } from '@lumoauth/agent';
import { LumoAuthBackend, LumoAuthError } from '@lumoauth/backend';
import { requireAuth } from '@lumoauth/express';
import {
  createProject,
  deleteProject,
  ensureWorkspace,
  listProjects,
  revocationFor,
  store,
  updateProject,
} from './store.mjs';
import { createWebhookHandler } from './webhooks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '..', '..', '.env');

function loadRootEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = val;
    }
  }
}

loadRootEnv(rootEnvPath);

const PORT = Number(process.env.PORT ?? process.env.API_PORT ?? 4000);
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = (process.env.LUMOAUTH_ORG_ID || process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || '').trim();
const LUMOAUTH_API_KEY = (process.env.LUMOAUTH_API_KEY || '').trim();
const LUMOAUTH_CLIENT_ID = (process.env.LUMOAUTH_CLIENT_ID || process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '').trim();
const LUMOAUTH_CLIENT_SECRET = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
const WEBHOOK_SECRET = (process.env.LUMOAUTH_WEBHOOK_SECRET || '').trim();
const LIVE_INTROSPECTION = process.env.LIVE_INTROSPECTION !== '0';

const ISSUER = LUMOAUTH_ORG_ID ? `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1` : '';
const ADMIN_API_BASE = ISSUER;

const lumo =
  LUMOAUTH_ORG_ID && LUMOAUTH_API_KEY
    ? new LumoAuthBackend({
        baseUrl: LUMOAUTH_URL,
        orgId: LUMOAUTH_ORG_ID,
        secretKey: LUMOAUTH_API_KEY,
        clientId: LUMOAUTH_CLIENT_ID || undefined,
        clientSecret: LUMOAUTH_CLIENT_SECRET || undefined,
      })
    : null;

/** Calls LumoAuth Admin REST API with the server's organization API key. */
async function adminApi(method, reqPath, body) {
  if (!ADMIN_API_BASE || !LUMOAUTH_API_KEY) {
    throw new Error('LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY must be configured on the API server.');
  }
  const url = `${ADMIN_API_BASE}${reqPath}`;
  const response = await fetch(url, {
    method,
    headers: {
      'X-API-Key': LUMOAUTH_API_KEY,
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
    // Keep text fallback.
  }
  return { ok: response.ok, status: response.status, url, data: parsed };
}

/**
 * Verifies the Bearer JWT access token locally against LumoAuth's JWKS, checks
 * webhook-recorded revocations, and (when enabled) verifies live active status
 * via RFC 7662 token introspection so SCIM deactivation ends access at once.
 */
async function authenticateBearer(req, res, next) {
  if (!ISSUER || !LUMOAUTH_CLIENT_ID) {
    return res.status(503).json({
      error: 'not_configured',
      error_description: 'Set LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID in .env (run `npm run seed`).',
    });
  }

  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'missing_token',
      error_description: 'Send an access token in Authorization: Bearer <token>.',
    });
  }

  const token = header.slice('Bearer '.length).trim();

  let claims;
  try {
    claims = await verifyAccessToken(token, {
      issuer: ISSUER,
      resource: LUMOAUTH_CLIENT_ID,
    });
  } catch (err) {
    return res.status(401).json({
      error: 'invalid_token',
      error_description: err instanceof Error ? err.message : 'Access token signature or audience check failed.',
    });
  }

  // 1. Immediate webhook-driven offboarding check (`user.blocked`, `user.deleted`, `session.revoked`).
  const revoked = revocationFor(String(claims.sub), Number(claims.iat));
  if (revoked) {
    return res.status(401).json({
      error: 'session_ended',
      error_description: `Access ended by LumoAuth event "${revoked.reason}" at ${revoked.at}.`,
    });
  }

  // 2. Immediate membership removal check (`organization.member.removed`).
  if (claims.org_slug && store.removedMemberships.has(`${claims.org_slug}:${claims.sub}`)) {
    return res.status(403).json({
      error: 'membership_revoked',
      error_description: `Your membership in "${claims.org_slug}" was removed.`,
    });
  }

  // 3. Optional live introspection via `@lumoauth/backend` so SCIM deactivation ends
  //    the session immediately even on localhost without a public webhook URL.
  //    When LumoAuth gives no answer the request is refused: an API that lets the
  //    call pass here would also let a deactivated person pass.
  if (LIVE_INTROSPECTION && lumo && LUMOAUTH_CLIENT_ID && LUMOAUTH_CLIENT_SECRET) {
    try {
      const introspection = await lumo.auth.introspectToken(token, { tokenTypeHint: 'access_token' });
      if (!introspection.active) {
        return res.status(401).json({
          error: 'session_ended',
          error_description: 'Token is no longer active in LumoAuth (the user was signed out or deactivated by SCIM).',
        });
      }
    } catch (err) {
      console.warn('[auth] live introspection check failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({
        error: 'session_check_unavailable',
        error_description: 'Coretable could not ask LumoAuth whether this session is still active. Try again.',
      });
    }
  }

  // Populate `req.user` for `@lumoauth/express`'s `requireAuth()` middleware.
  req.user = {
    sub: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : undefined,
    name: typeof claims.name === 'string' ? claims.name : undefined,
    org_id: typeof claims.org_id === 'string' ? claims.org_id : undefined,
    org_slug: typeof claims.org_slug === 'string' ? claims.org_slug : undefined,
    org_name: typeof claims.org_name === 'string' ? claims.org_name : undefined,
    org_role: typeof claims.org_role === 'string' ? claims.org_role : undefined,
  };
  req.tokenClaims = claims;
  next();
}

/**
 * Enforces that the verified access token belongs to `:slug` and carries an allowed role.
 */
function requireCustomerOrg(allowedRoles) {
  return function customerOrgGuard(req, res, next) {
    const requestedSlug = req.params.slug;
    const tokenSlug = req.user?.org_slug;
    const tokenRole = req.user?.org_role;

    if (!tokenSlug) {
      return res.status(403).json({
        error: 'no_organization_claim',
        error_description:
          'This access token carries no org_slug claim. Sign in for a customer organization and ensure JWT access tokens are enabled on Coretable Web.',
      });
    }

    if (tokenSlug !== requestedSlug) {
      return res.status(403).json({
        error: 'not_your_organization',
        error_description: `Your active session is scoped to "${tokenSlug}", not "${requestedSlug}". Switch organizations to access it.`,
        activeOrganization: tokenSlug,
        requestedOrganization: requestedSlug,
      });
    }

    if (allowedRoles && !allowedRoles.includes(tokenRole)) {
      return res.status(403).json({
        error: 'role_not_allowed',
        error_description: `Role "${tokenRole ?? 'none'}" cannot perform this action in "${requestedSlug}". Required: ${allowedRoles.join(', ')}.`,
        role: tokenRole ?? null,
        requiredRoles: allowedRoles,
      });
    }

    next();
  };
}

function rolePermissions(role) {
  const normalized = String(role || '').toLowerCase();
  const isAdmin = ['owner', 'admin'].includes(normalized);
  const canEdit = ['owner', 'admin', 'editor'].includes(normalized);
  return {
    canRead: Boolean(normalized),
    canEdit,
    canDelete: isAdmin,
    canManageOrg: isAdmin,
  };
}

const app = express();

// Mount raw body webhook handler BEFORE `express.json()` so HMAC verifies exact bytes.
app.post(
  '/webhooks',
  express.raw({ type: 'application/json' }),
  createWebhookHandler({ secret: WEBHOOK_SECRET }),
);

app.use(express.json());

// ── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'coretable-api',
    configured: Boolean(ISSUER && LUMOAUTH_CLIENT_ID),
    issuer: ISSUER || null,
    liveIntrospection: Boolean(LIVE_INTROSPECTION && lumo && LUMOAUTH_CLIENT_SECRET),
    webhookSecretConfigured: Boolean(WEBHOOK_SECRET),
    workspaceCount: store.workspaces.size,
    webhookEventsReceived: store.webhookEvents.length,
    revokedUsersCount: store.revokedUsers.size,
  });
});

// ── Signed-in user's customer organizations (drives OrganizationSwitcher) ────
app.get('/api/me/organizations', authenticateBearer, requireAuth(), async (req, res) => {
  const activeSlug = req.user.org_slug ?? null;
  const activeRole = req.user.org_role ?? null;
  const userId = req.user.sub;
  const userEmail = req.user.email?.toLowerCase() ?? null;

  const organizations = [];
  let pendingInvitations = 0;

  if (LUMOAUTH_API_KEY) {
    try {
      const orgsRes = await adminApi('GET', '/admin/organizations?limit=100');
      const allOrgs = Array.isArray(orgsRes.data?.data) ? orgsRes.data.data : [];

      for (const org of allOrgs) {
        ensureWorkspace(org.slug, org.name);
        const membersRes = await adminApi('GET', `/admin/organizations/${encodeURIComponent(org.slug)}/members?limit=100`);
        const members = Array.isArray(membersRes.data?.data) ? membersRes.data.data : [];
        const membership = members.find(
          (m) =>
            m.status === 'active' &&
            (m.user?.id === userId || (userEmail && m.user?.email?.toLowerCase() === userEmail)),
        );
        if (membership) {
          organizations.push({
            id: org.id,
            slug: org.slug,
            name: org.name,
            role: membership.role?.slug ?? 'member',
            logoUrl: org.logoUrl ?? undefined,
            ssoMode: org.metadata?.sso ?? store.workspaces.get(org.slug)?.ssoMode ?? 'password',
          });
        }

        if (userEmail) {
          const invRes = await adminApi('GET', `/admin/organizations/${encodeURIComponent(org.slug)}/invitations?status=pending&limit=100`);
          const invites = Array.isArray(invRes.data?.data) ? invRes.data.data : [];
          if (invites.some((inv) => inv.email?.toLowerCase() === userEmail)) {
            pendingInvitations += 1;
          }
        }
      }
    } catch (err) {
      console.warn('[orgs] Admin API membership lookup fell back to token claims:', err instanceof Error ? err.message : err);
    }
  }

  // Always include the active organization from the verified JWT even if Admin API was unavailable.
  if (activeSlug && !organizations.some((o) => o.slug === activeSlug)) {
    organizations.unshift({
      id: req.user.org_id ?? activeSlug,
      slug: activeSlug,
      name: req.user.org_name ?? activeSlug,
      role: activeRole ?? 'member',
      ssoMode: store.workspaces.get(activeSlug)?.ssoMode ?? 'password',
    });
  }

  const active = organizations.find((o) => o.slug === activeSlug) ?? null;
  const perms = rolePermissions(activeRole);

  res.json({
    user: {
      sub: req.user.sub,
      email: req.user.email ?? null,
      name: req.user.name ?? null,
    },
    activeOrganization: active,
    permissions: perms,
    organizations,
    pendingInvitations,
    portalBaseUrl: `${LUMOAUTH_URL}/b2b/${LUMOAUTH_ORG_ID}`,
    portalUrl: activeSlug && perms.canManageOrg ? `${LUMOAUTH_URL}/b2b/${LUMOAUTH_ORG_ID}/${activeSlug}/` : null,
  });
});

// ── Org-scoped projects board ────────────────────────────────────────────────
app.get(
  '/api/orgs/:slug/projects',
  authenticateBearer,
  requireAuth(),
  requireCustomerOrg(['owner', 'admin', 'editor', 'viewer', 'member']),
  (req, res) => {
    const slug = req.params.slug;
    const workspace = ensureWorkspace(slug, req.user.org_name || slug);
    res.json({
      organization: {
        id: req.user.org_id,
        slug: req.user.org_slug,
        name: req.user.org_name || workspace.name,
        role: req.user.org_role,
        ssoMode: workspace.ssoMode,
      },
      permissions: rolePermissions(req.user.org_role),
      projects: listProjects(slug),
    });
  },
);

app.post(
  '/api/orgs/:slug/projects',
  authenticateBearer,
  requireAuth(),
  requireCustomerOrg(['owner', 'admin', 'editor']),
  (req, res) => {
    const { title, status } = req.body ?? {};
    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Project title is required.' });
    }
    const project = createProject(req.params.slug, {
      title,
      status,
      owner: req.user.name || req.user.email || req.user.sub,
    });
    res.status(201).json({
      organization: req.user.org_slug,
      role: req.user.org_role,
      project,
    });
  },
);

app.patch(
  '/api/orgs/:slug/projects/:projectId',
  authenticateBearer,
  requireAuth(),
  requireCustomerOrg(['owner', 'admin', 'editor']),
  (req, res) => {
    const updated = updateProject(req.params.slug, req.params.projectId, req.body ?? {});
    if (!updated) {
      return res.status(404).json({ error: 'not_found', error_description: 'Project not found in this organization.' });
    }
    res.json({ organization: req.user.org_slug, role: req.user.org_role, project: updated });
  },
);

app.delete(
  '/api/orgs/:slug/projects/:projectId',
  authenticateBearer,
  requireAuth(),
  requireCustomerOrg(['owner', 'admin']),
  (req, res) => {
    const removed = deleteProject(req.params.slug, req.params.projectId);
    if (!removed) {
      return res.status(404).json({ error: 'not_found', error_description: 'Project not found in this organization.' });
    }
    res.json({ deleted: true, id: req.params.projectId });
  },
);

// ── Customer organization members & pending invitations ──────────────────────
app.get(
  '/api/orgs/:slug/members',
  authenticateBearer,
  requireAuth(),
  requireCustomerOrg(['owner', 'admin', 'editor', 'viewer', 'member']),
  async (req, res) => {
    const slug = req.params.slug;
    if (!LUMOAUTH_API_KEY) {
      return res.json({ members: [], invitations: [], portalUrl: `${LUMOAUTH_URL}/b2b/${LUMOAUTH_ORG_ID}/${slug}/` });
    }
    const [membersRes, invitationsRes] = await Promise.all([
      adminApi('GET', `/admin/organizations/${encodeURIComponent(slug)}/members?limit=100`),
      adminApi('GET', `/admin/organizations/${encodeURIComponent(slug)}/invitations?status=pending&limit=100`),
    ]);
    res.json({
      members: Array.isArray(membersRes.data?.data) ? membersRes.data.data : [],
      invitations: Array.isArray(invitationsRes.data?.data) ? invitationsRes.data.data : [],
      portalUrl: `${LUMOAUTH_URL}/b2b/${LUMOAUTH_ORG_ID}/${slug}/`,
    });
  },
);

// ── Live webhook deliveries & offboarded users (customer admins only) ────────
// The webhook receives the events of every customer. An administrator sees only
// the events of their own organization and of its members.
app.get(
  '/api/orgs/:slug/webhooks',
  authenticateBearer,
  requireAuth(),
  requireCustomerOrg(['owner', 'admin']),
  async (req, res) => {
    const slug = req.params.slug;
    const membersRes = await adminApi('GET', `/admin/organizations/${encodeURIComponent(slug)}/members?limit=100`);
    const members = Array.isArray(membersRes.data?.data) ? membersRes.data.data : [];
    const memberIds = new Set(members.map((m) => String(m.user?.id)));
    res.json({
      webhookEvents: store.webhookEvents.filter((event) =>
        event.summary.organization
          ? event.summary.organization === slug
          : event.summary.userId !== null && memberIds.has(event.summary.userId),
      ),
      revokedUsers: Array.from(store.revokedUsers.entries())
        .filter(([userId]) => memberIds.has(userId))
        .map(([userId, meta]) => ({ userId, reason: meta.reason, at: meta.at })),
    });
  },
);

// ── Company self-service sign-up (creates customer org + invites first admin) ─
app.post('/api/signup', async (req, res) => {
  const { companyName, slug: rawSlug, adminEmail } = req.body ?? {};
  const name = typeof companyName === 'string' ? companyName.trim() : '';
  const email = typeof adminEmail === 'string' ? adminEmail.trim().toLowerCase() : '';
  const slug = (typeof rawSlug === 'string' && rawSlug.trim() ? rawSlug : name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!name || !slug || !email || !email.includes('@')) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'Provide companyName, a valid slug, and adminEmail.',
    });
  }

  const steps = [];
  try {
    // 1. Create the customer organization in LumoAuth.
    const createOrg = await adminApi('POST', '/admin/organizations', {
      name,
      slug,
      displayName: name,
      description: `Customer workspace created via Coretable sign-up.`,
      metadata: { source: 'self-service-signup', sso: 'password' },
    });
    steps.push({
      id: 'signup-create-org',
      title: `Create customer organization "${name}"`,
      state: createOrg.ok ? 'done' : 'failed',
      request: { method: 'POST', url: createOrg.url },
      status: createOrg.status,
      note: createOrg.ok
        ? 'LumoAuth created the customer organization with its built-in owner, admin, and member roles.'
        : 'LumoAuth did not create the customer organization.',
      docsHref: 'https://docs.lumoauth.dev/user-guide/user-management/organizations',
    });
    // Never continue with an organization that exists already. This route needs no
    // sign-in, so an invitation here would let anybody become an administrator of
    // another customer by typing that customer's name.
    if (!createOrg.ok) {
      const taken = createOrg.status === 409;
      return res.status(taken ? 409 : 502).json({
        error: taken ? 'company_name_taken' : 'create_org_failed',
        error_description: taken
          ? `A workspace named "${slug}" exists already. Ask its administrator for an invitation, or choose another name.`
          : 'LumoAuth did not create the customer organization.',
        steps,
      });
    }

    // 2. Ensure `editor` and `viewer` roles exist inside the new customer org.
    for (const customRole of [
      { slug: 'editor', name: 'Editor', description: 'Creates and updates projects.' },
      { slug: 'viewer', name: 'Viewer', description: 'Reads projects.' },
    ]) {
      await adminApi('POST', `/admin/organizations/${encodeURIComponent(slug)}/roles`, customRole);
    }

    const rolesRes = await adminApi('GET', `/admin/organizations/${encodeURIComponent(slug)}/roles?limit=100`);
    const roles = Array.isArray(rolesRes.data?.data) ? rolesRes.data.data : [];
    const adminRole = roles.find((r) => r.slug === 'admin') ?? roles.find((r) => r.slug === 'owner');

    // 3. Invite the first administrator (valid for 7 days).
    const inviteRes = await adminApi('POST', `/admin/organizations/${encodeURIComponent(slug)}/invitations`, {
      email,
      roleId: adminRole?.id,
      message: `Welcome to ${name} on Coretable. Accept this invitation to manage your team and projects.`,
    });
    steps.push({
      id: 'signup-invite-admin',
      title: `Invite ${email} as ${adminRole?.slug ?? 'admin'}`,
      state: inviteRes.ok || inviteRes.status === 409 ? 'done' : 'failed',
      request: { method: 'POST', url: inviteRes.url },
      status: inviteRes.status,
      note:
        inviteRes.ok
          ? 'LumoAuth emailed an invitation link valid for 7 days and will assign the admin role on acceptance.'
          : 'Invitation could not be sent (an account or pending invitation may already exist).',
      docsHref: 'https://docs.lumoauth.dev/user-guide/user-management/invitations',
    });

    ensureWorkspace(slug, name, 'Email and password');

    res.status(201).json({
      organization: { slug, name },
      invitedEmail: email,
      role: adminRole?.slug ?? 'admin',
      portalUrl: `${LUMOAUTH_URL}/b2b/${LUMOAUTH_ORG_ID}/${slug}/`,
      steps,
    });
  } catch (err) {
    res.status(502).json({
      error: 'signup_failed',
      error_description: err instanceof Error ? err.message : String(err),
      steps,
    });
  }
});

// Shared LumoAuth SDK error handler.
app.use((err, _req, res, _next) => {
  if (err instanceof LumoAuthError) {
    return res.status(502).json({ error: 'lumoauth_error', error_description: err.message });
  }
  console.error('[api] unhandled error:', err);
  res.status(500).json({ error: 'internal_error', error_description: 'Unexpected API error.' });
});

app.listen(PORT, () => {
  console.log(`Coretable API listening on http://localhost:${PORT}`);
  console.log(`  Issuer:            ${ISSUER || '(not configured — run npm run seed)'}`);
  console.log(`  Webhook endpoint:  http://localhost:${PORT}/webhooks (${WEBHOOK_SECRET ? 'signed deliveries only' : 'refuses all: LUMOAUTH_WEBHOOK_SECRET is empty'})`);
});
