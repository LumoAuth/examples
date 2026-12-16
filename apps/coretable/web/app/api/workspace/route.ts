// Server-side BFF route connecting the Next.js workspace to Coretable's Express
// API using the signed-in user's sealed httpOnly session access token.
//
// Returns both the B2B workspace data and structured `FlowStep[]` entries for
// the "How this works" panel (including decoded JWT claims, never raw tokens).

import { auth } from '@lumoauth/nextjs/server';
import { getPublicConfig } from '@/lib/config';
import { decodeJwt } from '@/lib/jwt';
import { refuseCrossOrigin } from '@/lib/same-origin';
import type { FlowStep, WorkspacePayload } from '@/lib/types';

const DOCS = {
  b2b: 'https://docs.lumoauth.dev/tracks/b2b',
  orgs: 'https://docs.lumoauth.dev/user-guide/user-management/organizations',
  rbac: 'https://docs.lumoauth.dev/user-guide/access-control/roles-permissions',
  sessions: 'https://docs.lumoauth.dev/user-guide/user-management/sessions',
  webhooks: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
};

async function callCoretableApi(
  apiUrl: string,
  method: string,
  reqPath: string,
  accessToken: string,
  body?: unknown,
) {
  const url = `${apiUrl}${reqPath}`;
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { raw: text };
  }
  return { ok: response.ok, status: response.status, url, data };
}

export async function GET(): Promise<Response> {
  const cfg = getPublicConfig();
  if (!cfg.configured) {
    return Response.json({ error: 'not_configured' }, { status: 503 });
  }

  const session = await auth();
  const accessToken = session.getToken();
  if (!session.isSignedIn || !accessToken) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const decoded = decodeJwt(accessToken);
  const steps: FlowStep[] = [
    {
      id: 'session-jwt',
      title: 'Read sealed session and decode customer organization claims',
      state: decoded ? 'done' : 'failed',
      note: decoded
        ? `Access token carries org_slug=${String(decoded.payload.org_slug ?? '(none)')} and org_role=${String(decoded.payload.org_role ?? '(none)')}.`
        : 'Access token is opaque — set accessTokenFormat="jwt" on Coretable Web via `npm run seed`.',
      decodedToken: decoded,
      tokenTitle: 'Access Token (at+jwt)',
      tokenVerified: true,
      docsHref: DOCS.orgs,
    },
  ];

  // 1. Fetch caller's customer organizations + live session verification.
  const orgsRes = await callCoretableApi(cfg.apiUrl, 'GET', '/api/me/organizations', accessToken);

  if (orgsRes.status === 401) {
    const errCode = String(orgsRes.data.error ?? 'session_ended');
    const errDesc = String(orgsRes.data.error_description ?? 'Your session is no longer active.');
    steps.push({
      id: 'verify-orgs',
      title: 'Coretable API verified token and detected ended session',
      state: 'failed',
      request: { method: 'GET', url: orgsRes.url },
      status: orgsRes.status,
      error: `${errCode}: ${errDesc}`,
      docsHref: DOCS.sessions,
    });
    const endedPayload: WorkspacePayload = {
      sessionEnded: true,
      sessionError: `${errCode}: ${errDesc}`,
      user: null,
      activeOrganization: null,
      organizations: [],
      pendingInvitations: 0,
      permissions: { canRead: false, canEdit: false, canDelete: false, canManageOrg: false },
      portalUrl: null,
      portalBaseUrl: null,
      projects: [],
      members: [],
      invitations: [],
      webhookEvents: [],
      revokedUsers: [],
      steps,
    };
    return Response.json(endedPayload, { status: 200 });
  }

  steps.push({
    id: 'verify-orgs',
    title: 'Load customer organizations from Coretable Express API',
    state: orgsRes.ok ? 'done' : 'failed',
    request: { method: 'GET', url: orgsRes.url },
    status: orgsRes.status,
    note: orgsRes.ok
      ? 'Express verified the JWT signature against LumoAuth JWKS and checked live active status.'
      : undefined,
    error: !orgsRes.ok ? String(orgsRes.data.error_description ?? orgsRes.data.error ?? 'Failed to load organizations') : undefined,
    docsHref: DOCS.b2b,
  });

  if (!orgsRes.ok) {
    return Response.json({ error: orgsRes.data.error ?? 'api_error', steps }, { status: orgsRes.status });
  }

  const activeOrg = (orgsRes.data.activeOrganization ?? null) as WorkspacePayload['activeOrganization'];
  const permissions = (orgsRes.data.permissions ?? {
    canRead: false,
    canEdit: false,
    canDelete: false,
    canManageOrg: false,
  }) as WorkspacePayload['permissions'];

  let projects: WorkspacePayload['projects'] = [];
  let members: WorkspacePayload['members'] = [];
  let invitations: WorkspacePayload['invitations'] = [];
  let webhookEvents: WorkspacePayload['webhookEvents'] = [];
  let revokedUsers: WorkspacePayload['revokedUsers'] = [];

  if (activeOrg?.slug) {
    const slug = encodeURIComponent(activeOrg.slug);
    const [projRes, membersRes, webhooksRes] = await Promise.all([
      callCoretableApi(cfg.apiUrl, 'GET', `/api/orgs/${slug}/projects`, accessToken),
      callCoretableApi(cfg.apiUrl, 'GET', `/api/orgs/${slug}/members`, accessToken),
      permissions.canManageOrg
        ? callCoretableApi(cfg.apiUrl, 'GET', `/api/orgs/${slug}/webhooks`, accessToken)
        : Promise.resolve(null),
    ]);

    projects = Array.isArray(projRes.data.projects) ? (projRes.data.projects as WorkspacePayload['projects']) : [];
    members = Array.isArray(membersRes.data.members) ? (membersRes.data.members as WorkspacePayload['members']) : [];
    invitations = Array.isArray(membersRes.data.invitations) ? (membersRes.data.invitations as WorkspacePayload['invitations']) : [];

    steps.push({
      id: 'load-projects',
      title: `Fetch projects scoped to customer "${activeOrg.slug}"`,
      state: projRes.ok ? 'done' : 'failed',
      request: { method: 'GET', url: projRes.url },
      status: projRes.status,
      note: projRes.ok
        ? `Allowed for org_role="${activeOrg.role}". Returned ${projects.length} project(s) isolated to ${activeOrg.name}.`
        : undefined,
      error: !projRes.ok ? String(projRes.data.error_description ?? projRes.data.error) : undefined,
      docsHref: DOCS.rbac,
    });

    if (webhooksRes) {
      webhookEvents = Array.isArray(webhooksRes.data.webhookEvents)
        ? (webhooksRes.data.webhookEvents as WorkspacePayload['webhookEvents'])
        : [];
      revokedUsers = Array.isArray(webhooksRes.data.revokedUsers)
        ? (webhooksRes.data.revokedUsers as WorkspacePayload['revokedUsers'])
        : [];
      steps.push({
        id: 'load-webhooks',
        title: 'Read the webhook log of this customer and its offboarded members',
        state: webhooksRes.ok ? 'done' : 'failed',
        request: { method: 'GET', url: webhooksRes.url },
        status: webhooksRes.status,
        note: `${webhookEvents.length} webhook delivery(ies) for ${activeOrg.name}, ${revokedUsers.length} member(s) with ended access.`,
        docsHref: DOCS.webhooks,
      });
    }
  }

  const payload: WorkspacePayload = {
    user: (orgsRes.data.user ?? null) as WorkspacePayload['user'],
    activeOrganization: activeOrg,
    organizations: (orgsRes.data.organizations ?? []) as WorkspacePayload['organizations'],
    pendingInvitations: Number(orgsRes.data.pendingInvitations ?? 0),
    permissions,
    portalUrl: typeof orgsRes.data.portalUrl === 'string' ? orgsRes.data.portalUrl : null,
    portalBaseUrl: typeof orgsRes.data.portalBaseUrl === 'string' ? orgsRes.data.portalBaseUrl : null,
    projects,
    members,
    invitations,
    webhookEvents,
    revokedUsers,
    steps,
  };

  return Response.json(payload);
}

export async function POST(request: Request): Promise<Response> {
  const refused = refuseCrossOrigin(request);
  if (refused) return refused;

  const cfg = getPublicConfig();
  const session = await auth();
  const accessToken = session.getToken();

  if (!session.isSignedIn || !accessToken) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    orgSlug?: string;
    targetOrgSlug?: string;
    projectId?: string;
    title?: string;
    status?: string;
  };

  const slug = encodeURIComponent(body.orgSlug || '');

  if (body.action === 'create_project') {
    const res = await callCoretableApi(cfg.apiUrl, 'POST', `/api/orgs/${slug}/projects`, accessToken, {
      title: body.title,
      status: body.status || 'planned',
    });
    const step: FlowStep = {
      id: `create-${Date.now()}`,
      title: `Create project in "${body.orgSlug}"`,
      state: res.ok ? 'done' : 'failed',
      request: { method: 'POST', url: res.url },
      status: res.status,
      note: res.ok ? `Created project for org_role="${String(res.data.role ?? '')}".` : undefined,
      error: !res.ok ? `${String(res.data.error ?? 'refused')}: ${String(res.data.error_description ?? '')}` : undefined,
      docsHref: DOCS.rbac,
    };
    return Response.json({ ok: res.ok, status: res.status, data: res.data, step }, { status: res.status });
  }

  if (body.action === 'update_project' && body.projectId) {
    const res = await callCoretableApi(
      cfg.apiUrl,
      'PATCH',
      `/api/orgs/${slug}/projects/${encodeURIComponent(body.projectId)}`,
      accessToken,
      { status: body.status, title: body.title },
    );
    const step: FlowStep = {
      id: `update-${Date.now()}`,
      title: `Update project status in "${body.orgSlug}"`,
      state: res.ok ? 'done' : 'failed',
      request: { method: 'PATCH', url: res.url },
      status: res.status,
      note: res.ok ? `Updated project status to "${body.status}".` : undefined,
      error: !res.ok ? `${String(res.data.error ?? 'refused')}: ${String(res.data.error_description ?? '')}` : undefined,
      docsHref: DOCS.rbac,
    };
    return Response.json({ ok: res.ok, status: res.status, data: res.data, step }, { status: res.status });
  }

  if (body.action === 'delete_project' && body.projectId) {
    const res = await callCoretableApi(
      cfg.apiUrl,
      'DELETE',
      `/api/orgs/${slug}/projects/${encodeURIComponent(body.projectId)}`,
      accessToken,
    );
    const step: FlowStep = {
      id: `delete-${Date.now()}`,
      title: `Delete project in "${body.orgSlug}" (admin only)`,
      state: res.ok ? 'done' : 'failed',
      request: { method: 'DELETE', url: res.url },
      status: res.status,
      note: res.ok ? 'Allowed for owner/admin role.' : undefined,
      error: !res.ok ? `${String(res.data.error ?? 'refused')}: ${String(res.data.error_description ?? '')}` : undefined,
      docsHref: DOCS.rbac,
    };
    return Response.json({ ok: res.ok, status: res.status, data: res.data, step }, { status: res.status });
  }

  if (body.action === 'probe_cross_org') {
    const other = encodeURIComponent(body.targetOrgSlug || 'globex');
    const res = await callCoretableApi(cfg.apiUrl, 'GET', `/api/orgs/${other}/projects`, accessToken);
    const step: FlowStep = {
      id: `probe-org-${Date.now()}`,
      title: `Isolation check: request another customer's projects ("${body.targetOrgSlug || 'globex'}")`,
      state: res.status === 403 ? 'done' : 'failed',
      request: { method: 'GET', url: res.url },
      status: res.status,
      note:
        res.status === 403
          ? 'Expected refusal: Express compared the JWT org_slug claim against the URL slug and blocked cross-customer access.'
          : 'Unexpected answer from cross-organization isolation check.',
      error: res.status === 403 ? `${String(res.data.error)}: ${String(res.data.error_description)}` : undefined,
      docsHref: DOCS.orgs,
    };
    return Response.json({ ok: res.status === 403, status: res.status, data: res.data, step });
  }

  return Response.json({ error: 'unknown_action' }, { status: 400 });
}
