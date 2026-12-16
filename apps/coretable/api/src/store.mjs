// In-memory B2B project workspace store for Coretable.
//
// Each customer organization has its own isolated list of projects. Signed
// LumoAuth webhooks (`organization.*`, `user.*`, `session.revoked`) keep this
// store synchronized with LumoAuth and revoke access for offboarded users.

import { randomUUID } from 'node:crypto';

export const store = {
  workspaces: new Map([
    [
      'acme',
      {
        slug: 'acme',
        name: 'Acme',
        ssoMode: 'SAML 2.0 (acme.test) + SCIM 2.0',
        active: true,
        updatedAt: '2026-11-29T09:00:00.000Z',
      },
    ],
    [
      'globex',
      {
        slug: 'globex',
        name: 'Globex',
        ssoMode: 'OpenID Connect (globex.test)',
        active: true,
        updatedAt: '2026-11-29T09:00:00.000Z',
      },
    ],
    [
      'northwind-studio',
      {
        slug: 'northwind-studio',
        name: 'Northwind Studio',
        ssoMode: 'Email and password',
        active: true,
        updatedAt: '2026-11-29T09:00:00.000Z',
      },
    ],
  ]),

  projects: new Map([
    [
      'acme',
      [
        {
          id: 'prj-acme-1',
          key: 'ACME-101',
          title: 'Roll out SAML 2.0 across European subsidiaries',
          status: 'in_progress',
          owner: 'Claire Wong',
          updatedAt: '2026-11-28T16:20:00.000Z',
        },
        {
          id: 'prj-acme-2',
          key: 'ACME-102',
          title: 'Connect SCIM group sync for engineering teams',
          status: 'planned',
          owner: 'Jordan Lee',
          updatedAt: '2026-11-28T11:10:00.000Z',
        },
        {
          id: 'prj-acme-3',
          key: 'ACME-103',
          title: 'Quarterly supplier security questionnaire',
          status: 'done',
          owner: 'Claire Wong',
          updatedAt: '2026-11-26T09:45:00.000Z',
        },
      ],
    ],
    [
      'globex',
      [
        {
          id: 'prj-globex-1',
          key: 'GLX-201',
          title: 'Link corporate OIDC directory to Coretable',
          status: 'in_progress',
          owner: 'Diego Santos',
          updatedAt: '2026-11-28T14:00:00.000Z',
        },
        {
          id: 'prj-globex-2',
          key: 'GLX-202',
          title: 'Regional logistics capacity model',
          status: 'planned',
          owner: 'Diego Santos',
          updatedAt: '2026-11-27T17:30:00.000Z',
        },
      ],
    ],
    [
      'northwind-studio',
      [
        {
          id: 'prj-nw-1',
          key: 'NWS-01',
          title: 'Redesign onboarding screens for spring release',
          status: 'in_progress',
          owner: 'Maya Chen',
          updatedAt: '2026-11-29T08:15:00.000Z',
        },
        {
          id: 'prj-nw-2',
          key: 'NWS-02',
          title: 'Publish accessible component guidelines',
          status: 'planned',
          owner: 'Sam Rivera',
          updatedAt: '2026-11-28T19:00:00.000Z',
        },
        {
          id: 'prj-nw-3',
          key: 'NWS-03',
          title: 'Finalize studio brand kit for client decks',
          status: 'done',
          owner: 'Liam Patel',
          updatedAt: '2026-11-25T15:00:00.000Z',
        },
      ],
    ],
  ]),

  /** Offboarded / blocked / revoked users (`userId -> { reason, at, blocksUser }`). See `revocationFor`. */
  revokedUsers: new Map(),

  /** Removed customer-org memberships (`${orgSlug}:${userId} -> { at }`). */
  removedMemberships: new Map(),

  /** Recent verified webhook deliveries for live inspection in the UI. */
  webhookEvents: [],
};

export function ensureWorkspace(slug, name, ssoMode = 'Email and password') {
  if (!store.workspaces.has(slug)) {
    store.workspaces.set(slug, {
      slug,
      name: name || slug,
      ssoMode,
      active: true,
      updatedAt: new Date().toISOString(),
    });
  }
  if (!store.projects.has(slug)) {
    const prefix = slug.replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase() || 'ORG';
    store.projects.set(slug, [
      {
        id: `prj-${randomUUID().slice(0, 8)}`,
        key: `${prefix}-01`,
        title: `Set up ${name || slug} workspace and invite colleagues`,
        status: 'planned',
        owner: 'Workspace owner',
        updatedAt: new Date().toISOString(),
      },
    ]);
  }
  return store.workspaces.get(slug);
}

export function listProjects(slug) {
  ensureWorkspace(slug, slug);
  return store.projects.get(slug) ?? [];
}

export function createProject(slug, { title, status = 'planned', owner = 'Member' }) {
  ensureWorkspace(slug, slug);
  const existing = store.projects.get(slug);
  const prefix = slug.replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase() || 'ORG';
  const project = {
    id: `prj-${randomUUID().slice(0, 8)}`,
    key: `${prefix}-${String(existing.length + 1).padStart(2, '0')}`,
    title: String(title).trim(),
    status: ['planned', 'in_progress', 'done'].includes(status) ? status : 'planned',
    owner,
    updatedAt: new Date().toISOString(),
  };
  existing.unshift(project);
  return project;
}

export function updateProject(slug, projectId, patch) {
  const list = store.projects.get(slug) ?? [];
  const project = list.find((p) => p.id === projectId);
  if (!project) return null;
  if (typeof patch.title === 'string' && patch.title.trim()) {
    project.title = patch.title.trim();
  }
  if (typeof patch.status === 'string' && ['planned', 'in_progress', 'done'].includes(patch.status)) {
    project.status = patch.status;
  }
  project.updatedAt = new Date().toISOString();
  return project;
}

export function deleteProject(slug, projectId) {
  const list = store.projects.get(slug) ?? [];
  const index = list.findIndex((p) => p.id === projectId);
  if (index === -1) return false;
  list.splice(index, 1);
  return true;
}

/**
 * Returns the revocation that applies to a token, or null.
 *
 * `user.blocked` and `user.deleted` refuse every token until `user.unblocked`.
 * `session.revoked` and `token.revoked` end what existed at that moment: a person
 * who signs in again gets a newer token, and that token is accepted.
 */
export function revocationFor(userId, issuedAtSeconds) {
  const revoked = store.revokedUsers.get(userId);
  if (!revoked) return null;
  if (revoked.blocksUser) return revoked;
  return issuedAtSeconds * 1000 <= Date.parse(revoked.at) ? revoked : null;
}

export function recordWebhookEvent(entry) {
  store.webhookEvents.unshift(entry);
  if (store.webhookEvents.length > 50) {
    store.webhookEvents.length = 50;
  }
}
