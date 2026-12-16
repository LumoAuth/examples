'use client';

import * as React from 'react';
import { HowThisWorks } from './HowThisWorks';
import { OrganizationSwitcher } from './OrganizationSwitcher';
import type { PublicConfigStatus } from '@/lib/config';
import type { FlowStep, ProjectItem, WorkspacePayload } from '@/lib/types';

interface WorkspaceAppProps {
  config: PublicConfigStatus;
  initialUserEmail?: string | null;
}

const STATUS_LABEL: Record<ProjectItem['status'], string> = {
  planned: 'Planned',
  in_progress: 'In progress',
  done: 'Done',
};

/** `metadata.sso` of a customer organization, as the seed script writes it. */
const SSO_LABEL: Record<string, string> = {
  saml: 'SAML 2.0',
  oidc: 'OpenID Connect',
  password: 'Email and password',
};

const NEXT_STATUS: Record<ProjectItem['status'], ProjectItem['status']> = {
  planned: 'in_progress',
  in_progress: 'done',
  done: 'planned',
};

export function WorkspaceApp({ config, initialUserEmail }: WorkspaceAppProps) {
  const [data, setData] = React.useState<WorkspacePayload | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<'projects' | 'team' | 'enterprise'>('projects');
  const [newTitle, setNewTitle] = React.useState('');
  const [busyAction, setBusyAction] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadWorkspace = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/workspace', { cache: 'no-store' });
      const payload = (await response.json()) as WorkspacePayload & { error?: string };
      if (Array.isArray(payload.steps)) {
        setSteps(payload.steps);
      }
      if (!response.ok) {
        setError(payload.error || `Workspace request failed (HTTP ${response.status}).`);
        return;
      }
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  function switchOrganization(slug: string) {
    window.location.assign(`/api/auth/login?organization=${encodeURIComponent(slug)}&return_to=/`);
  }

  function appendStep(step: FlowStep | undefined) {
    if (!step) return;
    setSteps((prev) => [...prev, step]);
  }

  async function handleCreateProject(event: React.FormEvent) {
    event.preventDefault();
    if (!data?.activeOrganization || !newTitle.trim()) return;
    setBusyAction(true);
    setNotice(null);
    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_project',
          orgSlug: data.activeOrganization.slug,
          title: newTitle.trim(),
        }),
      });
      const result = await response.json();
      appendStep(result.step);
      if (response.ok) {
        setNewTitle('');
        setNotice({ tone: 'ok', text: `Created project "${result.data?.project?.title ?? newTitle.trim()}".` });
        await loadWorkspace();
      } else {
        setNotice({
          tone: 'err',
          text: `${result.data?.error ?? 'refused'}: ${result.data?.error_description ?? 'Action refused.'}`,
        });
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCycleStatus(project: ProjectItem) {
    if (!data?.activeOrganization) return;
    setBusyAction(true);
    setNotice(null);
    const nextStatus = NEXT_STATUS[project.status];
    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_project',
          orgSlug: data.activeOrganization.slug,
          projectId: project.id,
          status: nextStatus,
        }),
      });
      const result = await response.json();
      appendStep(result.step);
      if (response.ok) {
        setNotice({ tone: 'ok', text: `Moved ${project.key} to ${STATUS_LABEL[nextStatus]}.` });
        await loadWorkspace();
      } else {
        setNotice({
          tone: 'err',
          text: `${result.data?.error ?? 'refused'}: ${result.data?.error_description ?? 'Action refused.'}`,
        });
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteProject(project: ProjectItem) {
    if (!data?.activeOrganization) return;
    setBusyAction(true);
    setNotice(null);
    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_project',
          orgSlug: data.activeOrganization.slug,
          projectId: project.id,
        }),
      });
      const result = await response.json();
      appendStep(result.step);
      if (response.ok) {
        setNotice({ tone: 'ok', text: `Deleted ${project.key}.` });
        await loadWorkspace();
      } else {
        setNotice({
          tone: 'err',
          text: `${result.data?.error ?? 'refused'}: ${result.data?.error_description ?? 'Only admins can delete projects.'}`,
        });
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleIsolationProbe() {
    if (!data?.activeOrganization) return;
    const otherSlug = data.activeOrganization.slug === 'acme' ? 'globex' : 'acme';
    setBusyAction(true);
    setNotice(null);
    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'probe_cross_org',
          orgSlug: data.activeOrganization.slug,
          targetOrgSlug: otherSlug,
        }),
      });
      const result = await response.json();
      appendStep(result.step);
      setNotice({
        tone: result.status === 403 ? 'ok' : 'err',
        text:
          result.status === 403
            ? `Isolation verified: GET /api/orgs/${otherSlug}/projects returned HTTP 403 (not_your_organization).`
            : `Unexpected status HTTP ${result.status} from /api/orgs/${otherSlug}/projects.`,
      });
    } finally {
      setBusyAction(false);
    }
  }

  const activeOrg = data?.activeOrganization ?? null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">C</span>
            <strong>Coretable</strong>
          </div>

          {activeOrg && data && (
            <OrganizationSwitcher
              organizations={data.organizations}
              current={activeOrg.slug}
              onSwitch={switchOrganization}
              pendingInvitations={data.pendingInvitations}
              portalHref={data.portalBaseUrl ? (slug) => `${data.portalBaseUrl}/${slug}/` : undefined}
            />
          )}
        </div>

        <div className="topbar-actions">
          <span className="user-pill">{data?.user?.email || initialUserEmail || 'Signed in'}</span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void loadWorkspace()}
            disabled={loading}
          >
            {loading ? 'Checking…' : 'Refresh session'}
          </button>
          <a href="/api/auth/logout" className="btn btn-secondary">
            Sign out
          </a>
        </div>
      </header>

      <main className="split-layout">
        <div className="main-col">
          {data?.sessionEnded && (
            <section className="card alert-card-err" role="alert">
              <div className="eyebrow">Session ended immediately</div>
              <h1>Access revoked by LumoAuth</h1>
              <p className="lead">{data.sessionError}</p>
              <p className="muted">
                When Acme deactivates a user with SCIM (<code>active: false</code>), LumoAuth
                blocks sign-in and ends active sessions and tokens at once. Coretable&rsquo;s
                Express API refused the request on the next call.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }}>
                <a href="/api/auth/logout" className="btn btn-primary">
                  Clear local cookie &amp; sign out
                </a>
                <a href="/api/auth/login" className="btn btn-secondary">
                  Try signing in again
                </a>
              </div>
            </section>
          )}

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          {!data?.sessionEnded && !activeOrg && !loading && (
            <section className="card">
              <h2>No active customer organization on this session</h2>
              <p className="muted">
                Your access token carries no <code>org_slug</code> claim, because your account is not a
                member of a customer organization. After somebody adds you, choose the organization
                below. LumoAuth then issues a token for it.
              </p>
              <div className="btn-row">
                <button type="button" className="btn btn-primary" onClick={() => switchOrganization('northwind-studio')}>
                  Sign in to Northwind Studio
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => switchOrganization('acme')}>
                  Sign in to Acme
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => switchOrganization('globex')}>
                  Sign in to Globex
                </button>
              </div>
            </section>
          )}

          {activeOrg && data && (
            <>
              <section className="card org-banner">
                <div>
                  <div className="eyebrow">Active customer organization</div>
                  <h1>
                    {activeOrg.name}{' '}
                    <span className="role-chip role-chip-lg">{activeOrg.role}</span>
                  </h1>
                  <p className="muted">
                    Slug: <code>{activeOrg.slug}</code> · Sign-in mode:{' '}
                    <strong>{SSO_LABEL[activeOrg.ssoMode ?? ''] ?? activeOrg.ssoMode ?? 'Email and password'}</strong> · Permissions:{' '}
                    {data.permissions.canDelete
                      ? 'Read, edit, delete, manage team'
                      : data.permissions.canEdit
                        ? 'Read and edit projects'
                        : 'Read-only (viewer)'}
                  </p>
                </div>

                <div className="banner-actions">
                  {data.portalUrl && (
                    <a
                      href={data.portalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-primary"
                    >
                      Open Customer Admin Portal ↗
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void handleIsolationProbe()}
                    disabled={busyAction}
                  >
                    Test cross-org isolation
                  </button>
                </div>
              </section>

              <nav className="tabs" aria-label="Workspace views">
                <button
                  type="button"
                  className={`tab ${tab === 'projects' ? 'is-active' : ''}`}
                  onClick={() => setTab('projects')}
                >
                  Projects ({data.projects.length})
                </button>
                <button
                  type="button"
                  className={`tab ${tab === 'team' ? 'is-active' : ''}`}
                  onClick={() => setTab('team')}
                >
                  Team &amp; Self-Service ({data.members.length})
                </button>
                <button
                  type="button"
                  className={`tab ${tab === 'enterprise' ? 'is-active' : ''}`}
                  onClick={() => setTab('enterprise')}
                >
                  SSO, SCIM &amp; Webhooks ({data.webhookEvents.length})
                </button>
              </nav>

              {notice && (
                <div className={`alert ${notice.tone === 'ok' ? 'alert-ok' : 'alert-error'}`}>
                  {notice.text}
                </div>
              )}

              {tab === 'projects' && (
                <section className="card">
                  <div className="section-head">
                    <h2>{activeOrg.name} projects</h2>
                    <span className="muted">Scoped strictly to <code>org_slug={activeOrg.slug}</code></span>
                  </div>

                  <form className="inline-form" onSubmit={handleCreateProject}>
                    <label htmlFor="new-project-title" className="sr-only">New project title</label>
                    <input
                      id="new-project-title"
                      type="text"
                      className="input"
                      placeholder={
                        data.permissions.canEdit
                          ? `Add a project to ${activeOrg.name}…`
                          : 'Viewers cannot create projects (submit to test 403 role_not_allowed)'
                      }
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary" disabled={busyAction || !newTitle.trim()}>
                      Add project
                    </button>
                  </form>

                  <ul className="project-list">
                    {data.projects.map((project) => (
                      <li key={project.id} className="project-row">
                        <div className="project-main">
                          <span className="mono project-key">{project.key}</span>
                          <strong>{project.title}</strong>
                          <span className="muted">Owner: {project.owner}</span>
                        </div>
                        <div className="project-actions">
                          <button
                            type="button"
                            className={`status-pill status-${project.status}`}
                            onClick={() => void handleCycleStatus(project)}
                            disabled={busyAction}
                            title="Click to advance status (requires editor or admin role)"
                          >
                            {STATUS_LABEL[project.status]}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => void handleDeleteProject(project)}
                            disabled={busyAction}
                            title="Requires admin or owner role"
                          >
                            Delete
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {tab === 'team' && (
                <section className="card">
                  <div className="section-head">
                    <h2>Team &amp; Customer Admin Portal</h2>
                    {data.portalUrl ? (
                      <a
                        href={data.portalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-primary btn-sm"
                      >
                        Invite colleagues in Customer Portal ↗
                      </a>
                    ) : (
                      <span className="muted">Admin role required to launch the Customer Portal</span>
                    )}
                  </div>

                  <p className="muted" style={{ marginBottom: '1rem' }}>
                    Customer administrators invite colleagues, assign roles, and remove departed
                    members directly in LumoAuth&rsquo;s hosted Customer Admin Portal—no Coretable
                    support ticket needed.
                  </p>

                  <h3 className="subhead">Active members ({data.members.length})</h3>
                  {data.members.length === 0 ? (
                    <p className="muted">No member list available (set LUMOAUTH_API_KEY on the API server).</p>
                  ) : (
                    <ul className="simple-list">
                      {data.members.map((m) => (
                        <li key={m.id} className="simple-row">
                          <div>
                            <strong>{m.user?.name || m.user?.email}</strong>
                            <span className="muted"> · {m.user?.email}</span>
                          </div>
                          <span className="role-chip">{m.role?.slug || 'member'}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <h3 className="subhead" style={{ marginTop: '1.25rem' }}>
                    Pending invitations ({data.invitations.length})
                  </h3>
                  {data.invitations.length === 0 ? (
                    <p className="muted">No pending invitations for {activeOrg.name}.</p>
                  ) : (
                    <ul className="simple-list">
                      {data.invitations.map((inv) => (
                        <li key={inv.id} className="simple-row">
                          <div>
                            <strong>{inv.email}</strong>
                            <span className="muted"> · {inv.status}</span>
                          </div>
                          <span className="role-chip">{inv.role?.slug || 'member'}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {tab === 'enterprise' && (
                <section className="card">
                  <h2>Enterprise SSO, SCIM 2.0 &amp; Webhooks</h2>
                  <p className="muted">
                    Remember: customer organizations share the SAML/OIDC connections and SCIM
                    endpoint of your top-level LumoAuth organization. Email domains route each
                    company to its own identity provider.
                  </p>

                  <div className="portal-grid" style={{ marginTop: '1rem' }}>
                    <div className="portal-box">
                      <h3>1. Push &amp; offboard with SCIM</h3>
                      <p className="muted">Provision Jordan Lee into Acme with the Editor role, then deactivate the account:</p>
                      <pre className="cmd-block">{`npm run scim:provision\nnpm run scim:deactivate`}</pre>
                      <p className="muted">Then click <strong>Refresh session</strong> above to see access end at once.</p>
                    </div>
                    <div className="portal-box">
                      <h3>2. Receive signed webhooks</h3>
                      <p className="muted">Set <code>WEBHOOK_PUBLIC_URL</code> to the public <code>https://</code> address of the API, and run the seed again:</p>
                      <pre className="cmd-block">{`npm run seed`}</pre>
                      <a href={config.webhooksPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
                        Manage Webhooks in Portal →
                      </a>
                    </div>
                  </div>

                  <h3 className="subhead" style={{ marginTop: '1.25rem' }}>
                    Webhook deliveries of {activeOrg.name} ({data.webhookEvents.length})
                  </h3>
                  {!data.permissions.canManageOrg ? (
                    <p className="muted">Switch to an administrator role to inspect webhook logs.</p>
                  ) : data.webhookEvents.length === 0 ? (
                    <p className="muted">
                      No event of this customer yet. Set <code>WEBHOOK_PUBLIC_URL</code> and run <code>npm run seed</code> again.
                    </p>
                  ) : (
                    <ul className="simple-list">
                      {data.webhookEvents.map((ev) => (
                        <li key={ev.deliveryId} className="simple-row">
                          <div>
                            <code className="mono">{ev.event}</code>
                            <span className="muted"> — {ev.action}</span>
                          </div>
                          <span className="pill ok">{ev.verified}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {data.revokedUsers.length > 0 && (
                    <>
                      <h3 className="subhead" style={{ marginTop: '1.25rem' }}>
                        Offboarded / revoked users ({data.revokedUsers.length})
                      </h3>
                      <ul className="simple-list">
                        {data.revokedUsers.map((u) => (
                          <li key={u.userId} className="simple-row">
                            <code className="mono">{u.userId}</code>
                            <span className="pill err">{u.reason}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </div>

        <div className="side-col">
          <HowThisWorks steps={steps} />
        </div>
      </main>
    </div>
  );
}
