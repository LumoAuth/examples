// Outbound SCIM 2.0 receiver (RFC 7643 & RFC 7644) hosted by Northgrid ERP.
//
// LumoAuth pushes employee creations, updates, group changes, and leaver
// deactivations (`active: false`) here so a terminated employee loses ERP
// access immediately and appears in the live provisioning audit log.

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import express from 'express';

const SCIM_USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const SCIM_LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const SCIM_ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error';

const DOCS_SCIM = 'https://docs.lumoauth.dev/integrations/scim-presets';

/** Compares two secrets in constant time. An empty secret never matches. */
export function safeTokenMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function scimError(res, status, detail, scimType) {
  return res.status(status).type('application/scim+json').json({
    schemas: [SCIM_ERROR_SCHEMA],
    status: String(status),
    ...(scimType ? { scimType } : {}),
    detail,
  });
}

function extractPrimaryEmail(body) {
  if (Array.isArray(body.emails) && body.emails.length > 0) {
    const primary = body.emails.find((e) => e.primary) ?? body.emails[0];
    if (typeof primary === 'string') return primary;
    if (primary?.value) return String(primary.value);
  }
  return typeof body.userName === 'string' ? body.userName : '';
}

function parseSimpleFilter(filterRaw) {
  if (!filterRaw || typeof filterRaw !== 'string') return null;
  const match = filterRaw.trim().match(/^([\w.]+)\s+eq\s+"([^"]*)"$/i);
  if (!match) return null;
  return { attr: match[1].toLowerCase(), value: match[2].toLowerCase() };
}

/** Some SCIM clients send the strings "True" and "False". */
function toBoolean(value) {
  return value === true || String(value).toLowerCase() === 'true';
}

function applyUserPatch(user, body) {
  const operations = Array.isArray(body?.Operations) ? body.Operations : [];
  for (const op of operations) {
    const verb = String(op.op || 'replace').toLowerCase();
    const path = String(op.path || '').toLowerCase();
    const val = op.value;

    if (!path && val && typeof val === 'object') {
      if (val.active !== undefined) user.active = toBoolean(val.active);
      if (typeof val.displayName === 'string') user.displayName = val.displayName;
      if (typeof val.userName === 'string') user.userName = val.userName;
      if (val.name && typeof val.name === 'object') user.name = { ...user.name, ...val.name };
      if (Array.isArray(val.emails)) user.emails = val.emails;
      continue;
    }

    if (verb === 'add' || verb === 'replace') {
      if (path === 'active') user.active = toBoolean(val);
      else if (path === 'displayname') user.displayName = String(val);
      else if (path === 'username') user.userName = String(val);
      else if (path === 'externalid') user.externalId = String(val);
      else if (path === 'name.givenname') user.name = { ...user.name, givenName: String(val) };
      else if (path === 'name.familyname') user.name = { ...user.name, familyName: String(val) };
      else if (path === 'emails' && Array.isArray(val)) user.emails = val;
    }
  }
  user.meta.lastModified = new Date().toISOString();
}

function applyGroupPatch(group, body) {
  const operations = Array.isArray(body?.Operations) ? body.Operations : [];
  for (const op of operations) {
    const verb = String(op.op || 'replace').toLowerCase();
    const path = String(op.path || '').toLowerCase();
    const val = op.value;

    if (path === 'displayname' && val !== undefined) {
      group.displayName = String(val);
    } else if (path === 'externalid' && val !== undefined) {
      group.externalId = String(val);
    } else if (path === 'members' || path.startsWith('members[')) {
      if (verb === 'replace' && Array.isArray(val)) {
        group.members = val;
      } else if (verb === 'add' && Array.isArray(val)) {
        const existing = new Set(group.members.map((m) => String(m.value)));
        for (const member of val) {
          if (!existing.has(String(member.value))) group.members.push(member);
        }
      } else if (verb === 'remove') {
        const idMatch = path.match(/value\s+eq\s+"([^"]+)"/i);
        if (idMatch) {
          group.members = group.members.filter((m) => String(m.value) !== idMatch[1]);
        } else if (Array.isArray(val)) {
          const removeIds = new Set(val.map((m) => String(m.value)));
          group.members = group.members.filter((m) => !removeIds.has(String(m.value)));
        }
      }
    }
  }
  group.meta.lastModified = new Date().toISOString();
}

/**
 * Creates an Express router for `/scim/v2/*` plus read-only inspection helpers.
 */
export function createScimReceiver({ getExpectedToken, onUserDeactivated, recordStep }) {
  const users = new Map();
  const groups = new Map();
  const events = [];

  const logEvent = (method, reqPath, status, summary) => {
    events.unshift({
      id: `scim_${randomUUID().slice(0, 8)}`,
      at: new Date().toISOString(),
      method,
      path: `/scim/v2${reqPath}`,
      status,
      summary,
    });
    if (events.length > 50) events.length = 50;
  };

  const router = express.Router();
  router.use(express.json({ type: ['application/scim+json', 'application/json', 'application/*+json'] }));

  // Verify Bearer token against SCIM_OUTBOUND_TOKEN.
  router.use((req, res, next) => {
    const expected = getExpectedToken();
    if (!expected) {
      return scimError(res, 503, 'SCIM_OUTBOUND_TOKEN is not configured on Northgrid ERP.');
    }
    const auth = req.get('authorization') || '';
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (!match || !safeTokenMatch(match[1].trim(), expected)) {
      logEvent(req.method, req.path, 401, 'Rejected SCIM request with invalid bearer token');
      return scimError(res, 401, 'Invalid or missing SCIM bearer token.');
    }
    return next();
  });

  router.get('/ServiceProviderConfig', (req, res) => {
    logEvent('GET', '/ServiceProviderConfig', 200, 'Returned SCIM 2.0 ServiceProviderConfig');
    res.type('application/scim+json').json({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [
        {
          type: 'oauthbearertoken',
          name: 'OAuth Bearer Token',
          description: 'Bearer token configured in LumoAuth Outbound SCIM settings',
          primary: true,
        },
      ],
    });
  });

  router.get('/ResourceTypes', (_req, res) => {
    res.type('application/scim+json').json({
      schemas: [SCIM_LIST_SCHEMA],
      totalResults: 2,
      Resources: [
        { id: 'User', name: 'User', endpoint: '/Users', schema: SCIM_USER_SCHEMA },
        { id: 'Group', name: 'Group', endpoint: '/Groups', schema: SCIM_GROUP_SCHEMA },
      ],
    });
  });

  router.get('/Schemas', (_req, res) => {
    res.type('application/scim+json').json({
      schemas: [SCIM_LIST_SCHEMA],
      totalResults: 2,
      Resources: [{ id: SCIM_USER_SCHEMA }, { id: SCIM_GROUP_SCHEMA }],
    });
  });

  // ── Users ──────────────────────────────────────────────────────────────
  router.get('/Users', (req, res) => {
    let list = Array.from(users.values());
    const parsed = parseSimpleFilter(req.query.filter);
    if (parsed) {
      list = list.filter((u) => {
        if (parsed.attr === 'username') return (u.userName || '').toLowerCase() === parsed.value;
        if (parsed.attr === 'externalid') return (u.externalId || '').toLowerCase() === parsed.value;
        if (parsed.attr === 'emails.value') {
          return (u.emails ?? []).some((e) => String(e.value || '').toLowerCase() === parsed.value);
        }
        return true;
      });
    }
    res.type('application/scim+json').json({
      schemas: [SCIM_LIST_SCHEMA],
      totalResults: list.length,
      startIndex: 1,
      itemsPerPage: list.length,
      Resources: list,
    });
  });

  router.get('/Users/:id', (req, res) => {
    const user = users.get(req.params.id);
    if (!user) return scimError(res, 404, `User ${req.params.id} not found.`);
    return res.type('application/scim+json').json(user);
  });

  router.post('/Users', (req, res) => {
    const body = req.body ?? {};
    const userName = String(body.userName || extractPrimaryEmail(body) || '').trim();
    if (!userName) return scimError(res, 400, 'userName is required.', 'invalidValue');

    const duplicate = Array.from(users.values()).find(
      (u) => u.userName.toLowerCase() === userName.toLowerCase(),
    );
    if (duplicate) {
      logEvent('POST', '/Users', 409, `Duplicate userName "${userName}" (existing id=${duplicate.id})`);
      return scimError(res, 409, `User "${userName}" already exists.`, 'uniqueness');
    }

    const now = new Date().toISOString();
    const id = `erp_usr_${randomUUID().slice(0, 8)}`;
    const record = {
      schemas: [SCIM_USER_SCHEMA],
      id,
      externalId: body.externalId ? String(body.externalId) : null,
      userName,
      displayName: body.displayName || body.name?.formatted || userName,
      name: body.name ?? {},
      emails: Array.isArray(body.emails) && body.emails.length > 0
        ? body.emails
        : [{ value: userName, primary: true }],
      active: body.active !== false,
      meta: { resourceType: 'User', created: now, lastModified: now },
    };
    users.set(id, record);

    const summary = `Provisioned ${record.userName} (active=${record.active})`;
    logEvent('POST', '/Users', 201, summary);
    recordStep?.({
      id: `scim-create-${id}`,
      title: `Outbound SCIM created "${record.userName}" in Northgrid ERP`,
      state: 'done',
      request: { method: 'POST', url: '/scim/v2/Users' },
      status: 201,
      note: `${summary}. Local ERP record ID: ${id}.`,
      docsHref: DOCS_SCIM,
    });

    if (!record.active) onUserDeactivated?.(record.userName, 'SCIM POST active=false');
    return res.status(201).type('application/scim+json').json(record);
  });

  router.put('/Users/:id', (req, res) => {
    const existing = users.get(req.params.id);
    if (!existing) return scimError(res, 404, `User ${req.params.id} not found.`);
    const body = req.body ?? {};
    const wasActive = existing.active;
    existing.externalId = body.externalId !== undefined ? String(body.externalId) : existing.externalId;
    existing.userName = body.userName ? String(body.userName) : existing.userName;
    existing.displayName = body.displayName || existing.displayName;
    if (body.name) existing.name = body.name;
    if (Array.isArray(body.emails)) existing.emails = body.emails;
    existing.active = body.active !== false;
    existing.meta.lastModified = new Date().toISOString();

    const summary = `Replaced ${existing.userName} (active=${existing.active})`;
    logEvent('PUT', `/Users/${existing.id}`, 200, summary);
    recordStep?.({
      id: `scim-put-${existing.id}-${Date.now()}`,
      title: existing.active
        ? `Outbound SCIM updated "${existing.userName}"`
        : `Outbound SCIM deactivated leaver "${existing.userName}"`,
      state: 'done',
      request: { method: 'PUT', url: `/scim/v2/Users/${existing.id}` },
      status: 200,
      note: existing.active ? summary : `${summary}. Active ERP sessions were revoked immediately.`,
      docsHref: DOCS_SCIM,
    });

    if (wasActive && !existing.active) {
      onUserDeactivated?.(existing.userName, 'SCIM PUT active=false');
    }
    return res.type('application/scim+json').json(existing);
  });

  router.patch('/Users/:id', (req, res) => {
    const existing = users.get(req.params.id);
    if (!existing) return scimError(res, 404, `User ${req.params.id} not found.`);
    const wasActive = existing.active;
    applyUserPatch(existing, req.body);

    const summary = `Patched ${existing.userName} (active=${existing.active})`;
    logEvent('PATCH', `/Users/${existing.id}`, 200, summary);
    recordStep?.({
      id: `scim-patch-${existing.id}-${Date.now()}`,
      title: existing.active
        ? `Outbound SCIM patched "${existing.userName}"`
        : `Outbound SCIM deactivated leaver "${existing.userName}"`,
      state: 'done',
      request: { method: 'PATCH', url: `/scim/v2/Users/${existing.id}` },
      status: 200,
      note: existing.active ? summary : `${summary}. Active ERP sessions were revoked immediately.`,
      docsHref: DOCS_SCIM,
    });

    if (wasActive && !existing.active) {
      onUserDeactivated?.(existing.userName, 'SCIM PATCH active=false');
    }
    return res.type('application/scim+json').json(existing);
  });

  router.delete('/Users/:id', (req, res) => {
    const existing = users.get(req.params.id);
    if (!existing) return scimError(res, 404, `User ${req.params.id} not found.`);
    existing.active = false;
    existing.meta.lastModified = new Date().toISOString();
    existing.deleted = true;

    const summary = `Deprovisioned ${existing.userName} via DELETE`;
    logEvent('DELETE', `/Users/${existing.id}`, 204, summary);
    recordStep?.({
      id: `scim-delete-${existing.id}-${Date.now()}`,
      title: `Outbound SCIM removed "${existing.userName}" from ERP`,
      state: 'done',
      request: { method: 'DELETE', url: `/scim/v2/Users/${existing.id}` },
      status: 204,
      note: `${summary}. ERP access revoked immediately.`,
      docsHref: DOCS_SCIM,
    });

    onUserDeactivated?.(existing.userName, 'SCIM DELETE');
    return res.sendStatus(204);
  });

  // ── Groups ─────────────────────────────────────────────────────────────
  router.get('/Groups', (req, res) => {
    let list = Array.from(groups.values());
    const parsed = parseSimpleFilter(req.query.filter);
    if (parsed && parsed.attr === 'displayname') {
      list = list.filter((g) => g.displayName.toLowerCase() === parsed.value);
    }
    res.type('application/scim+json').json({
      schemas: [SCIM_LIST_SCHEMA],
      totalResults: list.length,
      startIndex: 1,
      itemsPerPage: list.length,
      Resources: list,
    });
  });

  router.get('/Groups/:id', (req, res) => {
    const group = groups.get(req.params.id);
    if (!group) return scimError(res, 404, `Group ${req.params.id} not found.`);
    return res.type('application/scim+json').json(group);
  });

  router.post('/Groups', (req, res) => {
    const body = req.body ?? {};
    const displayName = String(body.displayName || '').trim();
    if (!displayName) return scimError(res, 400, 'displayName is required.', 'invalidValue');

    const now = new Date().toISOString();
    const id = `erp_grp_${randomUUID().slice(0, 8)}`;
    const record = {
      schemas: [SCIM_GROUP_SCHEMA],
      id,
      externalId: body.externalId ? String(body.externalId) : null,
      displayName,
      members: Array.isArray(body.members) ? body.members : [],
      meta: { resourceType: 'Group', created: now, lastModified: now },
    };
    groups.set(id, record);

    const summary = `Created group "${displayName}" (${record.members.length} members)`;
    logEvent('POST', '/Groups', 201, summary);
    recordStep?.({
      id: `scim-group-${id}`,
      title: `Outbound SCIM created group "${displayName}"`,
      state: 'done',
      request: { method: 'POST', url: '/scim/v2/Groups' },
      status: 201,
      note: summary,
      docsHref: DOCS_SCIM,
    });
    return res.status(201).type('application/scim+json').json(record);
  });

  router.put('/Groups/:id', (req, res) => {
    const existing = groups.get(req.params.id);
    if (!existing) return scimError(res, 404, `Group ${req.params.id} not found.`);
    const body = req.body ?? {};
    if (body.displayName) existing.displayName = String(body.displayName);
    if (body.externalId !== undefined) existing.externalId = String(body.externalId);
    if (Array.isArray(body.members)) existing.members = body.members;
    existing.meta.lastModified = new Date().toISOString();
    logEvent('PUT', `/Groups/${existing.id}`, 200, `Updated group "${existing.displayName}" (${existing.members.length} members)`);
    return res.type('application/scim+json').json(existing);
  });

  router.patch('/Groups/:id', (req, res) => {
    const existing = groups.get(req.params.id);
    if (!existing) return scimError(res, 404, `Group ${req.params.id} not found.`);
    applyGroupPatch(existing, req.body);
    logEvent('PATCH', `/Groups/${existing.id}`, 200, `Patched group "${existing.displayName}" (${existing.members.length} members)`);
    return res.type('application/scim+json').json(existing);
  });

  router.delete('/Groups/:id', (req, res) => {
    const existing = groups.get(req.params.id);
    if (!existing) return scimError(res, 404, `Group ${req.params.id} not found.`);
    groups.delete(existing.id);
    logEvent('DELETE', `/Groups/${existing.id}`, 204, `Deleted group "${existing.displayName}"`);
    return res.sendStatus(204);
  });

  function isDeactivatedEmail(email) {
    if (!email) return false;
    const normalized = email.toLowerCase();
    for (const user of users.values()) {
      const matchesName = user.userName.toLowerCase() === normalized;
      const matchesEmail = (user.emails ?? []).some((e) => String(e.value || '').toLowerCase() === normalized);
      if ((matchesName || matchesEmail) && user.active === false) return true;
    }
    return false;
  }

  function snapshot() {
    return {
      users: Array.from(users.values()),
      groups: Array.from(groups.values()),
      events: events.slice(0, 20),
    };
  }

  return { router, isDeactivatedEmail, snapshot };
}
