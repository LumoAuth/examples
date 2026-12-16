'use client';

import * as React from 'react';
import { BellRing, CheckCircle2, Download, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { AppHeader } from './AppHeader';
import { HowThisWorks, type DecodedToken, type FlowStep } from './HowThisWorks';

interface WebhookAlert {
  deliveryId: string;
  event: string;
  receivedAt: string;
  source: 'lumoauth' | 'carepoint';
  summary: string;
}

interface BreakGlassAuditEntry {
  grant_id: string;
  clinician_name: string;
  clinician_email: string;
  record_id: string;
  reason: string;
  acr: string;
  amr: string[];
  granted_at: string;
  expires_at: string;
  active: boolean;
  webhook_delivered: boolean;
  siem_delivered: boolean;
}

interface LumoAuditEntry {
  id?: string | number;
  eventType?: string;
  actorName?: string;
  targetName?: string;
  status?: string;
  createdAt?: string;
}

interface GdprPatient {
  id: string;
  patient_name: string;
  patient_email: string;
  legal_hold: boolean;
  gdpr_erased: boolean;
}

interface PolicyProposal {
  draft_id: string;
  source_prompt: string;
  proposal: Record<string, unknown>;
  explanations: string[];
}

export function PrivacyConsole({
  region,
  portalBase,
}: {
  region: 'EU' | 'US';
  portalBase: string;
}) {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [allowed, setAllowed] = React.useState(false);
  const accountPrivacyUrl = `${new URL(portalBase).origin}/account/privacy`;
  const [grants, setGrants] = React.useState<BreakGlassAuditEntry[]>([]);
  const [webhooks, setWebhooks] = React.useState<WebhookAlert[]>([]);
  const [auditLogs, setAuditLogs] = React.useState<LumoAuditEntry[]>([]);
  const [policies, setPolicies] = React.useState<Array<Record<string, unknown>>>([]);
  const [patients, setPatients] = React.useState<GdprPatient[]>([]);
  const [prompt, setPrompt] = React.useState(
    'Allow neurology clinicians on shift on the hospital network to read neurology patient records between 07:00 and 19:00',
  );
  const [proposal, setProposal] = React.useState<PolicyProposal | null>(null);
  const [applyMessage, setApplyMessage] = React.useState<string | null>(null);
  const [exportBundle, setExportBundle] = React.useState<Record<string, unknown> | null>(null);
  const [erasureResult, setErasureResult] = React.useState<Record<string, unknown> | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>([]);

  const loadConsole = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/privacy', { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as {
        break_glass_grants?: BreakGlassAuditEntry[];
        lumo_audit_logs?: LumoAuditEntry[];
        abac_policies?: Array<Record<string, unknown>>;
        patients?: GdprPatient[];
        webhook_alerts?: WebhookAlert[];
        errors?: string[];
        claims?: DecodedToken | null;
        error?: string;
        error_description?: string;
      };
      setAllowed(res.ok);
      if (!res.ok) {
        setError(body.error_description || body.error || `HTTP ${res.status}`);
      } else {
        setGrants(body.break_glass_grants ?? []);
        setAuditLogs(body.lumo_audit_logs ?? []);
        setPolicies(body.abac_policies ?? []);
        setPatients(body.patients ?? []);
        setWebhooks(body.webhook_alerts ?? []);
        if (body.errors?.length) setError(body.errors.join(', '));
      }

      setSteps([
        {
          id: 'privacy-audit',
          title: 'The Records API checks your permission and reads the audit log',
          state: res.ok ? 'done' : 'failed',
          request: { method: 'GET', url: '/api/privacy/audit -> GET /admin/audit-logs' },
          status: res.status,
          note: res.ok
            ? `LumoAuth confirmed carepoint.privacy.manage. The API key of the organization then read ${(body.lumo_audit_logs ?? []).length} audit entries.`
            : undefined,
          error: res.ok ? undefined : body.error_description,
          claims: body.claims,
          docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load privacy console.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadConsole();
  }, [loadConsole]);

  async function handleProposePolicy(event: React.FormEvent) {
    setError(null);
    event.preventDefault();
    setApplyMessage(null);
    const res = await fetch('/api/privacy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'propose_policy', prompt }),
    });
    const body = (await res.json().catch(() => ({}))) as PolicyProposal & {
      error_description?: string;
    };
    if (res.ok && body.proposal) {
      setProposal(body);
      setSteps((prev) => [
        ...prev,
        {
          id: `propose-${Date.now()}`,
          title: 'The Records API writes a draft policy',
          state: 'done',
          request: { method: 'POST', url: '/api/policies/propose' },
          status: 200,
          note: 'LumoAuth does not change until you apply the draft.',
          docsHref: 'https://docs.lumoauth.dev/authorization/policies',
        },
      ]);
    } else {
      setError(body.error_description || 'Could not draft policy.');
    }
  }

  async function handleApplyPolicy() {
    setError(null);
    if (!proposal) return;
    setApplyMessage(null);
    const res = await fetch('/api/privacy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'apply_policy', draft_id: proposal.draft_id }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      policy?: { id?: number; name?: string };
      error_description?: string;
    };
    if (res.ok) {
      setApplyMessage(
        `Applied policy "${body.policy?.name || 'draft'}" to LumoAuth (ID ${body.policy?.id ?? 'created'}).`,
      );
      setProposal(null);
      await loadConsole();
      setSteps((prev) => [
        ...prev,
        {
          id: `apply-${Date.now()}`,
          title: 'Apply reviewed ABAC policy in LumoAuth',
          state: 'done',
          request: { method: 'POST', url: '/orgs/<org>/api/v1/abac/policies' },
          status: 201,
          note: 'Saved the reviewed policy via the LumoAuth Admin API.',
          docsHref: 'https://docs.lumoauth.dev/authorization/policies',
        },
      ]);
    } else {
      setError(body.error_description || 'Failed to apply policy to LumoAuth.');
    }
  }

  async function handleExportPatient(patientId: string) {
    setError(null);
    setErasureResult(null);
    const res = await fetch('/api/privacy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'gdpr_export', patient_id: patientId }),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) {
      setExportBundle(body);
      setSteps((prev) => [
        ...prev,
        {
          id: `gdpr-export-${Date.now()}`,
          title: `Export GDPR Art. 15 / Art. 20 bundle for ${patientId}`,
          state: 'done',
          request: { method: 'POST', url: `/api/gdpr/patients/${patientId}/export` },
          status: 200,
          note: 'Combined clinical record, break-glass history, LumoAuth user profile, and LumoAuth audit trail into a portable JSON export.',
          docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/gdpr',
        },
      ]);
    } else {
      setError(String(body.error_description || 'Export failed.'));
    }
  }

  async function handleErasePatient(patientId: string) {
    setError(null);
    setExportBundle(null);
    const res = await fetch('/api/privacy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'gdpr_erase',
        patient_id: patientId,
        reason: 'Verified GDPR Art. 17 erasure request',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) {
      setErasureResult(body);
      await loadConsole();
      setSteps((prev) => [
        ...prev,
        {
          id: `gdpr-erase-${Date.now()}`,
          title: `Anonymize clinical identifiers for ${patientId} (Art. 17)`,
          state: 'done',
          request: { method: 'POST', url: `/api/gdpr/patients/${patientId}/erase` },
          status: 200,
          note: 'Anonymized clinical PII in Carepoint while retaining audit compliance records, and checked LumoAuth account erasure status.',
          docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/gdpr',
        },
      ]);
    } else {
      setError(String(body.error_description || 'Erasure refused.'));
      setSteps((prev) => [
        ...prev,
        {
          id: `gdpr-erase-fail-${Date.now()}`,
          title: `GDPR erasure refused for ${patientId}`,
          state: 'failed',
          request: { method: 'POST', url: `/api/gdpr/patients/${patientId}/erase` },
          status: res.status,
          error: String(body.error_description || 'Legal hold blocks erasure under Art. 17(3)(e).'),
          docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/gdpr',
        },
      ]);
    }
  }

  function downloadExportJson() {
    if (!exportBundle) return;
    const blob = new Blob([JSON.stringify(exportBundle, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(exportBundle.export_id || 'carepoint-gdpr-export')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="cp-shell">
      <AppHeader title="Privacy Console" region={region} current="/privacy">
        <button
          type="button"
          className="cp-btn"
          onClick={() => void loadConsole()}
          disabled={loading}
        >
          <RefreshCw size={13} className={loading ? 'cp-spin' : ''} aria-hidden="true" />
          Refresh
        </button>
      </AppHeader>

      {error && (
        <div className="cp-deny-box" role="alert" style={{ marginBottom: 16 }}>
          <strong style={{ color: '#b91c1c' }}>{error}</strong>
        </div>
      )}

      <div className="cp-layout">
        {allowed ? (
          <main className="cp-stack">
            {/* 1. Break-glass overrides & signed webhooks */}
            <section className="cp-card">
              <div className="cp-row">
                <div className="cp-inline">
                  <BellRing size={17} color="#b45309" aria-hidden="true" />
                  <h2 style={{ margin: 0 }}>Overrides and alerts</h2>
                </div>
                {portalBase && (
                  <a
                    href={`${portalBase}/integrations/log-sinks`}
                    target="_blank"
                    rel="noreferrer"
                    className="cp-btn"
                  >
                    SIEM log sinks <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </div>
              <p className="cp-muted cp-small" style={{ marginTop: 4 }}>
                For every override, the Records API sends a signed alert to{' '}
                <code>/api/webhooks/break-glass</code> and a log record to the SIEM collector.
              </p>

              {grants.length === 0 ? (
                <p className="cp-muted cp-small" style={{ marginTop: 10 }}>
                  Nobody has overridden a refusal since the Records API started.
                </p>
              ) : (
                <table className="cp-table" style={{ marginTop: 10 }}>
                  <thead>
                    <tr>
                      <th>Clinician</th>
                      <th>Record</th>
                      <th>Reason</th>
                      <th>MFA &amp; Delivery</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grants.map((g) => (
                      <tr key={g.grant_id}>
                        <td>
                          <strong>{g.clinician_name}</strong>
                          <div className="cp-muted cp-small cp-mono">{g.clinician_email}</div>
                        </td>
                        <td>
                          <span className="cp-mono">{g.record_id}</span>
                        </td>
                        <td>{g.reason}</td>
                        <td className="cp-small">
                          <div className="cp-mono">{g.acr}</div>
                          <div className="cp-inline" style={{ marginTop: 4 }}>
                            <span
                              className={`cp-pill ${g.webhook_delivered ? 'cp-pill-ok' : 'cp-pill-warn'}`}
                            >
                              Alert {g.webhook_delivered ? 'delivered' : 'failed'}
                            </span>
                            <span className={`cp-pill ${g.siem_delivered ? 'cp-pill-ok' : ''}`}>
                              SIEM {g.siem_delivered ? 'sent' : 'no collector'}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {webhooks.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3>Received alerts</h3>
                  <ul className="cp-checklist" style={{ marginTop: 8 }}>
                    {webhooks.slice(0, 6).map((w) => (
                      <li key={w.deliveryId} className="cp-check-row">
                        <div>
                          <div className="cp-inline">
                            <span className="cp-pill cp-mono">{w.event}</span>
                            <span className="cp-pill cp-pill-ok">Signature valid</span>
                            <span className="cp-muted cp-small cp-mono">{w.receivedAt}</span>
                          </div>
                          <p className="cp-small" style={{ margin: '4px 0 0' }}>
                            {w.summary}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* 2. GDPR Data Subject Requests (Art. 15 export & Art. 17 erasure) */}
            <section className="cp-card">
              <div className="cp-row">
                <h2 style={{ margin: 0 }}>GDPR Data Subject Requests (Art. 15 &amp; Art. 17)</h2>
                <div className="cp-inline">
                  {accountPrivacyUrl && (
                    <a href={accountPrivacyUrl} target="_blank" rel="noreferrer" className="cp-btn">
                      Patient self-service <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                  {portalBase && (
                    <a
                      href={`${portalBase}/gdpr/dsr`}
                      target="_blank"
                      rel="noreferrer"
                      className="cp-btn"
                    >
                      Portal Subject Requests <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
              <p className="cp-muted cp-small" style={{ marginTop: 4 }}>
                Export a patient&apos;s combined clinical record, emergency access log, LumoAuth
                account, and audit trail, or execute Art. 17 clinical anonymization (blocked when
                under regulatory legal hold).
              </p>

              <table className="cp-table" style={{ marginTop: 10 }}>
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.patient_name}</strong>{' '}
                        <span className="cp-pill cp-mono">{p.id}</span>
                        <div className="cp-muted cp-small">{p.patient_email}</div>
                      </td>
                      <td>
                        {p.legal_hold ? (
                          <span className="cp-pill cp-pill-danger">Legal hold (Art. 17(3)(e))</span>
                        ) : p.gdpr_erased ? (
                          <span className="cp-pill cp-pill-warn">Clinical PII anonymized</span>
                        ) : (
                          <span className="cp-pill cp-pill-ok">Active record</span>
                        )}
                      </td>
                      <td>
                        <div className="cp-inline">
                          <button
                            type="button"
                            className="cp-btn cp-btn-primary"
                            onClick={() => void handleExportPatient(p.id)}
                          >
                            <Download size={13} aria-hidden="true" />
                            Export data (Art. 15)
                          </button>
                          <button
                            type="button"
                            className="cp-btn"
                            onClick={() => void handleErasePatient(p.id)}
                            disabled={p.gdpr_erased}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            Erase (Art. 17)
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {exportBundle && (
                <div style={{ marginTop: 14 }}>
                  <div className="cp-row">
                    <strong className="cp-small">
                      GDPR Export Bundle ({String(exportBundle.export_id)})
                    </strong>
                    <button type="button" className="cp-btn" onClick={downloadExportJson}>
                      <Download size={13} aria-hidden="true" />
                      Download JSON
                    </button>
                  </div>
                  <pre className="cp-pre">{JSON.stringify(exportBundle, null, 2)}</pre>
                </div>
              )}

              {erasureResult && (
                <div className="cp-attr-box" style={{ marginTop: 14, background: '#fffbeb' }}>
                  <strong className="cp-small">
                    Art. 17 Erasure Recorded ({String(erasureResult.request_id)})
                  </strong>
                  <p className="cp-small" style={{ margin: '6px 0 0' }}>
                    {String(erasureResult.next_step || '')}
                  </p>
                </div>
              )}
            </section>

            {/* 3. Plain-language ABAC policy proposal & review */}
            <section className="cp-card">
              <div className="cp-inline" style={{ marginBottom: 6 }}>
                <h2 style={{ margin: 0 }}>Draft an ABAC policy</h2>
              </div>
              <p className="cp-muted cp-small" style={{ margin: '0 0 10px' }}>
                Write the rule as a sentence. A small keyword reader makes a draft from it and
                ignores words that it does not know, so compare every condition before you apply it.
              </p>
              <form onSubmit={handleProposePolicy} className="cp-stack" style={{ gap: 10 }}>
                <textarea
                  className="cp-textarea"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <div className="cp-row">
                  <span className="cp-muted cp-small">
                    Policies for patient records in LumoAuth: <strong>{policies.length}</strong>
                  </span>
                  <button type="submit" className="cp-btn cp-btn-primary">
                    Write a draft
                  </button>
                </div>
              </form>

              {applyMessage && (
                <p
                  className="cp-inline cp-small"
                  style={{ marginTop: 10, color: '#15803d', fontWeight: 600 }}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  {applyMessage}
                </p>
              )}

              {proposal && (
                <div className="cp-attr-box" style={{ marginTop: 12, background: '#ffffff' }}>
                  <div className="cp-row">
                    <strong>Proposed Policy Preview (not yet applied)</strong>
                    <div className="cp-inline">
                      <button type="button" className="cp-btn" onClick={() => setProposal(null)}>
                        Discard
                      </button>
                      <button
                        type="button"
                        className="cp-btn cp-btn-primary"
                        onClick={() => void handleApplyPolicy()}
                      >
                        Apply policy in LumoAuth
                      </button>
                    </div>
                  </div>
                  <ul className="cp-small" style={{ margin: '8px 0', paddingLeft: 18 }}>
                    {proposal.explanations.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <pre className="cp-pre">{JSON.stringify(proposal.proposal, null, 2)}</pre>
                </div>
              )}
            </section>

            {/* 4. LumoAuth Organization Audit Log */}
            <section className="cp-card">
              <div className="cp-row">
                <h2 style={{ margin: 0 }}>LumoAuth Organization Audit Log</h2>
                {portalBase && (
                  <a
                    href={`${portalBase}/audit-logs`}
                    target="_blank"
                    rel="noreferrer"
                    className="cp-btn"
                  >
                    Open full audit log <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </div>
              {auditLogs.length === 0 ? (
                <p className="cp-muted cp-small" style={{ marginTop: 10 }}>
                  No audit log entries returned (check that LUMOAUTH_API_KEY includes{' '}
                  <code>admin:audit:read</code>).
                </p>
              ) : (
                <table className="cp-table" style={{ marginTop: 10 }}>
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Actor</th>
                      <th>Status</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.slice(0, 10).map((entry, idx) => (
                      <tr key={String(entry.id ?? idx)}>
                        <td className="cp-mono">{entry.eventType || '-'}</td>
                        <td>{entry.actorName || '-'}</td>
                        <td>
                          <span
                            className={`cp-pill ${entry.status === 'failure' ? 'cp-pill-danger' : 'cp-pill-ok'}`}
                          >
                            {entry.status || 'ok'}
                          </span>
                        </td>
                        <td className="cp-mono cp-small">{entry.createdAt || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </main>
        ) : (
          <main className="cp-stack">
            <section className="cp-card">
              <p className="cp-muted" style={{ margin: 0 }}>
                {loading ? 'Loading…' : 'Only the privacy officer can use this page.'}
              </p>
            </section>
          </main>
        )}

        <HowThisWorks steps={steps} />
      </div>
    </div>
  );
}
