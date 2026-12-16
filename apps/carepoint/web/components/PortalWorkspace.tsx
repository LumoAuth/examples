'use client';

import * as React from 'react';
import Link from 'next/link';
import { CheckCircle2, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { AppHeader } from './AppHeader';
import { HowThisWorks, type DecodedToken, type FlowStep } from './HowThisWorks';
import { NetworkSwitch } from './NetworkSwitch';

interface RecordSummary {
  id: string;
  ward: string;
  patient_name: string | null;
  mrn: string | null;
  attributes: { record_care_team: string; record_department: string; legal_hold: boolean };
  gdpr_erased: boolean;
  routine_allowed: boolean;
  routine_reason: string;
  break_glass_grant: { remaining_seconds: number } | null;
}

interface Person {
  email: string;
  name: string;
  attributes: Record<string, unknown>;
  is_clinician: boolean;
  is_privacy_officer: boolean;
  can_manage_roster: boolean;
}

interface WorkspaceAnswer {
  me?: Person;
  network_zone?: string;
  records?: RecordSummary[];
  claims?: DecodedToken | null;
  error?: string;
  error_description?: string;
}

export function PortalWorkspace({ region, orgId }: { region: 'EU' | 'US'; orgId: string }) {
  const [outside, setOutside] = React.useState(false);
  const [data, setData] = React.useState<WorkspaceAnswer | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>([]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    const response = await fetch(`/api/records${outside ? '?view=outside' : ''}`, {
      cache: 'no-store',
    });
    const body = (await response.json().catch(() => ({}))) as WorkspaceAnswer;
    if (response.status === 401) {
      window.location.assign('/api/auth/login');
      return;
    }
    setLoading(false);
    if (!response.ok) {
      setData(null);
      setError(body.error_description || body.error || `HTTP ${response.status}`);
    } else {
      setData(body);
    }
    const list = body.records ?? [];
    setSteps([
      {
        id: 'verify-token',
        title: 'The Records API verifies the access token',
        state: response.ok ? 'done' : 'failed',
        request: { method: 'GET', url: '/api/me' },
        status: response.status,
        note: 'It checks signature, issuer, audience and expiry with the keys of the organization.',
        claims: body.claims,
        docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
      },
      {
        id: 'abac-bulk',
        title: 'LumoAuth decides about every record in one call',
        state: response.ok ? 'done' : 'failed',
        request: { method: 'POST', url: `/orgs/${orgId}/api/v1/abac/check-bulk` },
        status: response.status,
        note: response.ok
          ? `The API sent network_zone="${body.network_zone}". LumoAuth allows ${list.filter((r) => r.routine_allowed).length} of ${list.length} records.`
          : undefined,
        error: response.ok ? undefined : body.error_description,
        docsHref: 'https://docs.lumoauth.dev/authorization/abac',
      },
    ]);
  }, [outside, orgId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const me = data?.me;
  return (
    <div className="cp-shell">
      <AppHeader title="Carepoint Clinical Portal" region={region} current="/" />
      <div className="cp-layout">
        <main className="cp-stack">
          <section className="cp-card">
            <div className="cp-row">
              <div>
                <h2>Your attributes</h2>
                <p className="cp-muted cp-small" style={{ margin: 0 }}>
                  {me ? (
                    <>
                      Signed in as <strong>{me.name}</strong> ({me.email})
                    </>
                  ) : (
                    'Loading…'
                  )}
                </p>
              </div>
              <div className="cp-inline">
                <NetworkSwitch outside={outside} zone={data?.network_zone} onChange={setOutside} />
                <button
                  type="button"
                  className="cp-btn"
                  onClick={() => void load()}
                  disabled={loading}
                >
                  <RefreshCw size={13} className={loading ? 'cp-spin' : ''} aria-hidden="true" />
                  Check again
                </button>
              </div>
            </div>

            {me && !me.is_clinician && (
              <div className="cp-attr-box" style={{ marginTop: 12 }}>
                <p className="cp-small" style={{ margin: 0 }}>
                  LumoAuth stores no care team for you, so no policy allows you to read records.
                  {me.can_manage_roster && (
                    <>
                      {' '}
                      You are an administrator: open the <Link href="/roster">staff roster</Link> to
                      store the attributes of the clinicians.
                    </>
                  )}
                  {me.is_privacy_officer && (
                    <>
                      {' '}
                      Your work is in the <Link href="/privacy">privacy console</Link>.
                    </>
                  )}
                </p>
              </div>
            )}

            {me?.is_clinician && (
              <div className="cp-attr-grid">
                {['department', 'care_team', 'on_shift', 'break_glass_eligible'].map((slug) => (
                  <div key={slug} className="cp-attr-box">
                    <div className="cp-attr-label">user.{slug}</div>
                    <div className="cp-attr-value">{String(me.attributes[slug] ?? '(unset)')}</div>
                  </div>
                ))}
                <div className="cp-attr-box">
                  <div className="cp-attr-label">environment.network_zone</div>
                  <div className="cp-attr-value">{data?.network_zone}</div>
                </div>
              </div>
            )}
            {error && (
              <p className="cp-small" role="alert" style={{ marginTop: 10, color: '#b91c1c' }}>
                {error}
              </p>
            )}
          </section>

          <section className="cp-card">
            <h2>Patient records</h2>
            <p className="cp-muted cp-small" style={{ margin: '0 0 12px' }}>
              The name of a patient appears only when LumoAuth allows you to read the record.
            </p>
            <div className="cp-stack" style={{ gap: 12 }}>
              {(data?.records ?? []).map((record) => {
                const open = record.routine_allowed || Boolean(record.break_glass_grant);
                return (
                  <article key={record.id} className="cp-attr-box" data-record={record.id}>
                    <div className="cp-row">
                      <div>
                        <div className="cp-inline">
                          <strong style={{ fontSize: 15 }}>
                            {record.patient_name ?? 'Name hidden'}
                          </strong>
                          <span className="cp-pill cp-mono">{record.id}</span>
                          {record.mrn && <span className="cp-pill">{record.mrn}</span>}
                          {record.attributes.legal_hold && (
                            <span className="cp-pill cp-pill-danger">
                              <Lock size={11} aria-hidden="true" />
                              Legal hold
                            </span>
                          )}
                          {record.gdpr_erased && (
                            <span className="cp-pill cp-pill-warn">Erased (Art. 17)</span>
                          )}
                        </div>
                        <p className="cp-muted cp-small" style={{ margin: '4px 0 0' }}>
                          {record.ward} &middot;{' '}
                          <code>record_care_team={record.attributes.record_care_team}</code>
                        </p>
                      </div>
                      <div className="cp-inline">
                        {record.routine_allowed ? (
                          <span className="cp-pill cp-pill-ok">
                            <CheckCircle2 size={12} aria-hidden="true" />
                            Allowed
                          </span>
                        ) : record.break_glass_grant ? (
                          <span className="cp-pill cp-pill-warn">
                            <ShieldAlert size={12} aria-hidden="true" />
                            Override active
                          </span>
                        ) : (
                          <span className="cp-pill cp-pill-danger">
                            <Lock size={12} aria-hidden="true" />
                            Denied
                          </span>
                        )}
                        <Link
                          href={`/records/${encodeURIComponent(record.id)}${outside ? '?view=outside' : ''}`}
                          className={`cp-btn ${open ? 'cp-btn-primary' : ''}`}
                        >
                          Open record
                        </Link>
                      </div>
                    </div>
                    <p className="cp-muted cp-small" style={{ margin: '6px 0 0' }}>
                      LumoAuth: {record.routine_reason}
                    </p>
                  </article>
                );
              })}
            </div>
          </section>
        </main>
        <HowThisWorks steps={steps} />
      </div>
    </div>
  );
}
