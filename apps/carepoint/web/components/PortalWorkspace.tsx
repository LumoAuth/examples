'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Activity,
  Building2,
  CheckCircle2,
  Clock,
  Globe,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  Shield,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { HowThisWorks, type FlowStep } from './HowThisWorks';

interface RecordSummary {
  id: string;
  mrn: string;
  patient_name: string;
  ward: string;
  attributes: {
    record_care_team: string;
    record_department: string;
    legal_hold: boolean;
  };
  gdpr_erased: boolean;
  routine_allowed: boolean;
  routine_reason: string;
  break_glass_grant?: {
    grant_id: string;
    expires_at: string;
    remaining_seconds: number;
  } | null;
}

interface MePayload {
  user_id?: string;
  email?: string;
  name?: string;
  attributes?: Record<string, unknown>;
  step_up?: {
    acr?: string | null;
    amr?: string[];
    satisfied?: boolean;
  };
  abac_error?: string | null;
}

export interface PortalWorkspaceProps {
  isSignedIn: boolean;
  region: 'EU' | 'US';
  orgId: string;
  lumoBaseUrl: string;
}

export function PortalWorkspace({
  isSignedIn,
  region,
  orgId,
  lumoBaseUrl,
}: PortalWorkspaceProps) {
  const [networkZone, setNetworkZone] = React.useState<'hospital' | 'external'>('hospital');
  const [me, setMe] = React.useState<MePayload | null>(null);
  const [records, setRecords] = React.useState<RecordSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>([]);

  const loadWorkspace = React.useCallback(
    async (zone: 'hospital' | 'external') => {
      if (!isSignedIn) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/records?network_zone=${encodeURIComponent(zone)}`, {
          cache: 'no-store',
        });
        const body = (await res.json().catch(() => ({}))) as {
          me?: MePayload;
          records?: { records?: RecordSummary[]; bulk_error?: string | null };
          accessToken?: string;
          tokenSource?: string;
          apiStatuses?: { me?: number; records?: number };
          error_description?: string;
          error?: string;
        };

        if (!res.ok) {
          setError(body.error_description || body.error || `HTTP ${res.status}`);
        } else {
          setMe(body.me ?? null);
          setRecords(body.records?.records ?? []);
        }

        const list = body.records?.records ?? [];
        const allowedCount = list.filter((r) => r.routine_allowed).length;

        setSteps([
          {
            id: 'verify-token',
            title: 'Records API verifies clinician access token locally',
            state: res.ok ? 'done' : 'failed',
            request: { method: 'GET', url: '/api/me (lumoauth.fastapi.require_access_token)' },
            status: body.apiStatuses?.me ?? res.status,
            note:
              body.tokenSource === 'step_up'
                ? 'Using freshly stepped-up MFA token (RFC 9470) verified against organization JWKS.'
                : 'Verified signature, issuer, audience, and expiry locally against the organization JWKS.',
            token: body.accessToken,
            docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
          },
          {
            id: 'abac-bulk',
            title: 'Evaluate ABAC policies across all patient records',
            state: res.ok && !body.records?.bulk_error ? 'done' : 'failed',
            request: {
              method: 'POST',
              url: `/orgs/${orgId || '<org>'}/api/v1/abac/check-bulk`,
            },
            status: body.apiStatuses?.records ?? res.status,
            note: `Sent environment.network_zone="${zone}". LumoAuth added UTC clock and request IP, allowing ${allowedCount} of ${list.length} records under routine policies.`,
            error: body.records?.bulk_error || undefined,
            docsHref: 'https://docs.lumoauth.dev/authorization/abac',
          },
        ]);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load clinical records.');
      } finally {
        setLoading(false);
      }
    },
    [isSignedIn, orgId],
  );

  React.useEffect(() => {
    void loadWorkspace(networkZone);
  }, [loadWorkspace, networkZone]);

  async function handleToggleShift() {
    const currentShift = Boolean(me?.attributes?.on_shift);
    const nextShift = !currentShift;
    setBusyAction('shift');
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/attributes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'shift', on_shift: nextShift }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error_description?: string;
        accessToken?: string;
      };
      if (!res.ok) {
        setError(body.error_description || `Could not update shift (HTTP ${res.status}).`);
      } else {
        setNotice(
          nextShift
            ? 'Updated user.on_shift = true in LumoAuth. Care-team cardiology records are now accessible.'
            : 'Updated user.on_shift = false in LumoAuth. Open any record to observe the ABAC refusal.',
        );
        await loadWorkspace(networkZone);
        setSteps((prev) => [
          {
            id: `shift-${Date.now()}`,
            title: `Update user.on_shift to ${String(nextShift)} in LumoAuth`,
            state: 'done',
            request: {
              method: 'PUT',
              url: `/orgs/${orgId || '<org>'}/api/v1/abac/users/${me?.user_id || '<user>'}/attributes/on_shift`,
            },
            status: 200,
            note: 'Stored trusted user attribute in LumoAuth; the next ABAC check reflects the new shift immediately.',
            token: body.accessToken,
            docsHref: 'https://docs.lumoauth.dev/authorization/attributes',
          },
          ...prev,
        ]);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleBootstrapAttributes() {
    setBusyAction('bootstrap');
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/attributes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bootstrap' }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        updated_users?: number;
        updated_records?: number;
        errors?: string[];
        accessToken?: string;
      };
      if (!res.ok) {
        setError(`Attribute initialization failed (HTTP ${res.status}).`);
      } else {
        setNotice(
          `Stored ABAC attributes on ${body.updated_users ?? 0} clinician account(s) and ${body.updated_records ?? 0} patient records.`,
        );
        if (body.errors && body.errors.length > 0) {
          setError(body.errors.join(' | '));
        }
        await loadWorkspace(networkZone);
        setSteps((prev) => [
          {
            id: `bootstrap-${Date.now()}`,
            title: 'Initialize clinician and patient-record ABAC attributes',
            state: 'done',
            request: {
              method: 'PUT',
              url: `/orgs/${orgId || '<org>'}/api/v1/abac/{users,resources}/.../attributes/...`,
            },
            status: 200,
            note: `Wrote department, care_team, on_shift, break_glass_eligible, and record_care_team / legal_hold attributes using your admin access token.`,
            token: body.accessToken,
            docsHref: 'https://docs.lumoauth.dev/authorization/attributes',
          },
          ...prev,
        ]);
      }
    } finally {
      setBusyAction(null);
    }
  }

  const attrs = me?.attributes ?? {};
  const onShift = attrs.on_shift === true;
  const hasAttributes = Boolean(attrs.department || attrs.care_team);

  return (
    <div className="cp-shell">
      <header className="cp-topbar">
        <div className="cp-brand">
          <span className="cp-brand-mark" aria-hidden="true">
            C
          </span>
          <div>
            <h1>Carepoint Clinical Portal</h1>
            <span className="cp-muted cp-small">
              Northwind General Hospital &middot; Region:{' '}
              <strong>{region === 'EU' ? 'EU (GDPR Residency)' : 'US'}</strong>
            </span>
          </div>
        </div>

        <nav className="cp-nav" aria-label="Portal navigation">
          <Link href="/" className="cp-nav-link is-active">
            <Activity size={15} aria-hidden="true" />
            Patient records
          </Link>
          <Link href="/privacy" className="cp-nav-link">
            <Shield size={15} aria-hidden="true" />
            Privacy &amp; GDPR console
          </Link>
          {isSignedIn ? (
            <a href="/api/auth/logout" className="cp-btn">
              <LogOut size={14} aria-hidden="true" />
              Sign out
            </a>
          ) : (
            <a href="/api/auth/login" className="cp-btn cp-btn-primary">
              <LogIn size={14} aria-hidden="true" />
              Sign in with LumoAuth
            </a>
          )}
        </nav>
      </header>

      {!isSignedIn ? (
        <section className="cp-card" style={{ maxWidth: 740, margin: '28px auto' }}>
          <h2>Sign in to Northwind General Hospital</h2>
          <p className="cp-muted">
            Carepoint evaluates three live LumoAuth attributes on every patient record read and
            write: your <strong>care team</strong>, your <strong>shift status</strong>, and your{' '}
            <strong>hospital network zone</strong>. In an emergency, eligible clinicians can invoke
            an audited 1-hour break-glass override backed by fresh RFC 9470 MFA step-up.
          </p>
          <div className="cp-inline" style={{ marginTop: 16 }}>
            <a href="/api/auth/login" className="cp-btn cp-btn-primary">
              <LogIn size={15} aria-hidden="true" />
              Sign in as clinician or privacy officer
            </a>
            <a
              href={`${lumoBaseUrl}/orgs/${orgId || '<org>'}/portal/saml-idps`}
              target="_blank"
              rel="noreferrer"
              className="cp-btn"
            >
              Configure Hospital SAML SSO
            </a>
          </div>
        </section>
      ) : (
        <div className="cp-layout">
          <main className="cp-stack">
            {/* Clinician session & attribute controls */}
            <section className="cp-card">
              <div className="cp-row">
                <div>
                  <h2>Clinician Session &amp; Live ABAC Context</h2>
                  <p className="cp-muted cp-small" style={{ margin: 0 }}>
                    Signed in as <strong>{me?.name || me?.email || 'Clinician'}</strong> (
                    <code>{me?.email || me?.user_id || '...'}</code>)
                  </p>
                </div>
                <div className="cp-inline">
                  <button
                    type="button"
                    className="cp-btn"
                    onClick={() => void loadWorkspace(networkZone)}
                    disabled={loading}
                  >
                    <RefreshCw size={13} className={loading ? 'cp-spin' : ''} aria-hidden="true" />
                    Re-evaluate
                  </button>
                  <button
                    type="button"
                    className={`cp-btn ${onShift ? 'cp-btn-warn' : 'cp-btn-primary'}`}
                    onClick={() => void handleToggleShift()}
                    disabled={busyAction !== null}
                  >
                    <Clock size={13} aria-hidden="true" />
                    {busyAction === 'shift'
                      ? 'Updating...'
                      : onShift
                        ? 'End shift (set on_shift=false)'
                        : 'Start shift (set on_shift=true)'}
                  </button>
                </div>
              </div>

              {!hasAttributes && !loading && (
                <div
                  className="cp-attr-box"
                  style={{ marginTop: 12, background: '#fffbeb', borderColor: '#fde68a' }}
                >
                  <div className="cp-row">
                    <span className="cp-small">
                      <strong>First-time ABAC setup:</strong> Your account does not have clinical
                      attributes yet. Click to write initial values for all seeded clinicians and
                      patient records via your admin Bearer token.
                    </span>
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary"
                      onClick={() => void handleBootstrapAttributes()}
                      disabled={busyAction !== null}
                    >
                      <Wrench size={13} aria-hidden="true" />
                      {busyAction === 'bootstrap'
                        ? 'Initializing...'
                        : 'Initialize clinical attributes'}
                    </button>
                  </div>
                </div>
              )}

              <div className="cp-attr-grid">
                <div className="cp-attr-box">
                  <div className="cp-attr-label">user.department</div>
                  <div className="cp-attr-value">{String(attrs.department ?? '(unset)')}</div>
                </div>
                <div className="cp-attr-box">
                  <div className="cp-attr-label">user.care_team</div>
                  <div className="cp-attr-value">{String(attrs.care_team ?? '(unset)')}</div>
                </div>
                <div className="cp-attr-box">
                  <div className="cp-attr-label">user.on_shift</div>
                  <div
                    className="cp-attr-value"
                    style={{ color: onShift ? '#15803d' : '#b91c1c' }}
                  >
                    {String(Boolean(attrs.on_shift))}
                  </div>
                </div>
                <div className="cp-attr-box">
                  <div className="cp-attr-label">user.break_glass_eligible</div>
                  <div className="cp-attr-value">
                    {String(Boolean(attrs.break_glass_eligible))}
                  </div>
                </div>
                <div className="cp-attr-box">
                  <div className="cp-attr-label">environment.network_zone</div>
                  <div className="cp-inline" style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className={`cp-btn ${networkZone === 'hospital' ? 'cp-btn-primary' : ''}`}
                      style={{ padding: '4px 8px', fontSize: 12 }}
                      onClick={() => setNetworkZone('hospital')}
                    >
                      <Building2 size={12} aria-hidden="true" />
                      hospital
                    </button>
                    <button
                      type="button"
                      className={`cp-btn ${networkZone === 'external' ? 'cp-btn-danger' : ''}`}
                      style={{ padding: '4px 8px', fontSize: 12 }}
                      onClick={() => setNetworkZone('external')}
                    >
                      <Globe size={12} aria-hidden="true" />
                      external
                    </button>
                  </div>
                </div>
              </div>

              {notice && (
                <p className="cp-small" style={{ marginTop: 10, color: '#15803d', fontWeight: 500 }}>
                  {notice}
                </p>
              )}
              {error && (
                <p className="cp-small" style={{ marginTop: 10, color: '#b91c1c', fontWeight: 500 }}>
                  {error}
                </p>
              )}
            </section>

            {/* Patient records list */}
            <section className="cp-card">
              <div className="cp-row" style={{ marginBottom: 12 }}>
                <div>
                  <h2>Patient Records</h2>
                  <p className="cp-muted cp-small" style={{ margin: 0 }}>
                    Each card shows the live LumoAuth ABAC decision for{' '}
                    <code>environment.network_zone=&quot;{networkZone}&quot;</code>. Open any record
                    to read it, inspect an attribute refusal, or invoke break-glass.
                  </p>
                </div>
                {hasAttributes && (
                  <button
                    type="button"
                    className="cp-btn"
                    onClick={() => void handleBootstrapAttributes()}
                    disabled={busyAction !== null}
                  >
                    <Wrench size={13} aria-hidden="true" />
                    Re-sync attributes
                  </button>
                )}
              </div>

              <div className="cp-stack" style={{ gap: 12 }}>
                {records.map((rec) => {
                  const hasGrant = Boolean(rec.break_glass_grant);
                  const allowed = rec.routine_allowed || hasGrant;
                  return (
                    <article
                      key={rec.id}
                      className="cp-attr-box"
                      style={{
                        background: '#ffffff',
                        borderColor: rec.attributes.legal_hold
                          ? '#fca5a5'
                          : allowed
                            ? '#bbf7d0'
                            : '#e2e8f0',
                      }}
                    >
                      <div className="cp-row">
                        <div>
                          <div className="cp-inline">
                            <strong style={{ fontSize: 15 }}>{rec.patient_name}</strong>
                            <span className="cp-pill cp-mono">{rec.id}</span>
                            <span className="cp-pill">{rec.mrn}</span>
                            {rec.attributes.legal_hold && (
                              <span className="cp-pill cp-pill-danger">
                                <Lock size={11} aria-hidden="true" />
                                Legal hold
                              </span>
                            )}
                            {rec.gdpr_erased && (
                              <span className="cp-pill cp-pill-warn">GDPR Art. 17 erased</span>
                            )}
                          </div>
                          <p className="cp-muted cp-small" style={{ margin: '4px 0 0' }}>
                            {rec.ward} &middot; <code>record_care_team={rec.attributes.record_care_team}</code>{' '}
                            &middot; <code>record_department={rec.attributes.record_department}</code>
                          </p>
                        </div>

                        <div className="cp-inline">
                          {rec.routine_allowed ? (
                            <span className="cp-pill cp-pill-ok">
                              <CheckCircle2 size={12} aria-hidden="true" />
                              Allowed (routine ABAC)
                            </span>
                          ) : hasGrant ? (
                            <span className="cp-pill cp-pill-warn">
                              <ShieldAlert size={12} aria-hidden="true" />
                              Break-glass active
                            </span>
                          ) : (
                            <span className="cp-pill cp-pill-danger">
                              <Lock size={12} aria-hidden="true" />
                              Denied by ABAC
                            </span>
                          )}
                          <Link
                            href={`/records/${encodeURIComponent(rec.id)}?network_zone=${encodeURIComponent(networkZone)}`}
                            className={`cp-btn ${allowed ? 'cp-btn-primary' : ''}`}
                          >
                            Open record
                          </Link>
                        </div>
                      </div>
                      {rec.routine_reason && (
                        <p className="cp-muted cp-small" style={{ margin: '6px 0 0' }}>
                          LumoAuth decision: {rec.routine_reason}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          </main>

          <HowThisWorks steps={steps} />
        </div>
      )}
    </div>
  );
}
