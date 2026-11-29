'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  FileText,
  Globe,
  Lock,
  Send,
  Shield,
  ShieldAlert,
} from 'lucide-react';
import { BreakGlassDialog, type StepUpStatus } from './BreakGlassDialog';
import { HowThisWorks, type FlowStep } from './HowThisWorks';

interface FailedAttribute {
  attribute: string;
  label: string;
  expected: unknown;
  actual: unknown;
  severity: string;
  message: string;
}

interface DecisionPayload {
  allowed: boolean;
  reason: string;
  matched_policies: Array<{ id?: number; name?: string }>;
  failed_attributes: FailedAttribute[];
  evaluated_context: {
    user: Record<string, unknown>;
    resource: Record<string, unknown>;
    environment: Record<string, unknown>;
  };
  break_glass_eligible: boolean;
}

interface PatientRecord {
  id: string;
  mrn: string;
  patient_name: string;
  patient_email: string;
  date_of_birth: string;
  ward: string;
  diagnosis: string;
  allergies: string[];
  medications: Array<{ name: string; dose: string; schedule: string }>;
  notes: Array<{ id: string; author: string; created_at: string; body: string }>;
  consent_basis: string;
  attributes: {
    record_care_team: string;
    record_department: string;
    legal_hold: boolean;
  };
}

interface BreakGlassGrant {
  grant_id: string;
  reason: string;
  urgency: string;
  acr: string;
  amr: string[];
  expires_at: string;
  remaining_seconds: number;
  webhook_delivered: boolean;
  siem_delivered: boolean;
}

export interface RecordDetailViewProps {
  recordId: string;
  initialZone: 'hospital' | 'external';
  steppedUp: boolean;
  orgId: string;
}

export function RecordDetailView({
  recordId,
  initialZone,
  steppedUp,
  orgId,
}: RecordDetailViewProps) {
  const [networkZone, setNetworkZone] = React.useState<'hospital' | 'external'>(initialZone);
  const [record, setRecord] = React.useState<PatientRecord | null>(null);
  const [summary, setSummary] = React.useState<{
    id: string;
    mrn: string;
    patient_name: string;
    ward: string;
    attributes: { record_care_team: string; record_department: string; legal_hold: boolean };
  } | null>(null);
  const [decision, setDecision] = React.useState<DecisionPayload | null>(null);
  const [grant, setGrant] = React.useState<BreakGlassGrant | null>(null);
  const [stepUpStatus, setStepUpStatus] = React.useState<StepUpStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [noteBody, setNoteBody] = React.useState('');
  const [noteMessage, setNoteMessage] = React.useState<string | null>(null);
  const [noteError, setNoteError] = React.useState<string | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>([]);

  const loadRecord = React.useCallback(
    async (zone: 'hospital' | 'external') => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/records/${encodeURIComponent(recordId)}?network_zone=${encodeURIComponent(zone)}`,
          { cache: 'no-store' },
        );
        const body = (await res.json().catch(() => ({}))) as {
          record?: PatientRecord;
          record_summary?: typeof summary;
          decision?: DecisionPayload;
          break_glass_grant?: BreakGlassGrant | null;
          me?: { step_up?: StepUpStatus };
          accessToken?: string;
          tokenSource?: string;
          error_description?: string;
          error?: string;
        };

        setStepUpStatus(body.me?.step_up ?? null);
        setDecision(body.decision ?? null);
        setGrant(body.break_glass_grant ?? null);

        if (res.ok && body.record) {
          setRecord(body.record);
          setSummary(null);
        } else if (res.status === 403) {
          setRecord(null);
          setSummary(body.record_summary ?? null);
        } else {
          setError(body.error_description || body.error || `HTTP ${res.status}`);
        }

        const matchedNames = (body.decision?.matched_policies ?? [])
          .map((p) => p.name)
          .filter(Boolean)
          .join(', ');

        const traceSteps: FlowStep[] = [
          {
            id: 'verify-jwt',
            title: 'Records API verifies access token locally',
            state: res.status !== 401 ? 'done' : 'failed',
            request: { method: 'GET', url: `/api/records/${recordId}?network_zone=${zone}` },
            status: res.status,
            note:
              body.tokenSource === 'step_up'
                ? `Verified fresh RFC 9470 MFA token (acr=${body.me?.step_up?.acr || 'mfa'}).`
                : 'Verified JWT signature, issuer, audience, and expiry with lumoauth.fastapi.require_access_token.',
            token: body.accessToken,
            docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
          },
          {
            id: 'abac-read',
            title: res.ok
              ? 'LumoAuth ABAC allowed record read'
              : 'LumoAuth ABAC refused record read',
            state: res.ok ? 'done' : 'failed',
            request: {
              method: 'POST',
              url: `/orgs/${orgId || '<org>'}/api/v1/abac/check`,
            },
            status: res.ok ? 200 : 403,
            note: res.ok
              ? `Matched policy: ${matchedNames || body.decision?.reason || 'allowed'}.`
              : `Reason: ${body.decision?.reason || 'default deny'}.`,
            error:
              !res.ok && body.decision?.failed_attributes?.length
                ? `Failed attribute(s): ${body.decision.failed_attributes
                    .map((f) => `${f.attribute}=${String(f.actual)} (expected ${String(f.expected)})`)
                    .join('; ')}`
                : undefined,
            docsHref: 'https://docs.lumoauth.dev/authorization/abac',
          },
        ];

        if (steppedUp) {
          traceSteps.unshift({
            id: 'step-up-complete',
            title: 'Clinician completed RFC 9470 MFA step-up at LumoAuth',
            state: 'done',
            request: { method: 'GET', url: '/api/auth/step-up/callback' },
            status: 200,
            note: `Fresh MFA claims received (acr=${body.me?.step_up?.acr || 'urn:lumoauth:acr:mfa'}, amr=${(
              body.me?.step_up?.amr || []
            ).join(', ')}). Submit the break-glass reason to activate the 1-hour grant.`,
            token: body.accessToken,
            docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/mfa',
          });
        }

        setSteps(traceSteps);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to reach Records API.');
      } finally {
        setLoading(false);
      }
    },
    [recordId, orgId, steppedUp],
  );

  React.useEffect(() => {
    void loadRecord(networkZone);
  }, [loadRecord, networkZone]);

  React.useEffect(() => {
    if (steppedUp) {
      setDialogOpen(true);
    }
  }, [steppedUp]);

  async function handleAddNote(event: React.FormEvent) {
    event.preventDefault();
    if (!noteBody.trim()) return;
    setNoteMessage(null);
    setNoteError(null);

    const res = await fetch(
      `/api/records/${encodeURIComponent(recordId)}?network_zone=${encodeURIComponent(networkZone)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: noteBody.trim() }),
      },
    );
    const body = (await res.json().catch(() => ({}))) as {
      note?: { id: string; author: string; created_at: string; body: string };
      decision?: DecisionPayload;
      accessToken?: string;
    };

    if (res.ok && body.note) {
      setNoteBody('');
      setNoteMessage('Progress note saved after LumoAuth ABAC approved action="write".');
      setRecord((prev) => (prev ? { ...prev, notes: [body.note!, ...prev.notes] } : prev));
      setSteps((prev) => [
        ...prev,
        {
          id: `write-${Date.now()}`,
          title: 'LumoAuth ABAC allowed clinical note write',
          state: 'done',
          request: { method: 'POST', url: `/api/records/${recordId}/notes` },
          status: 201,
          note: body.decision?.reason || 'Allowed by care-team write policy.',
          token: body.accessToken,
          docsHref: 'https://docs.lumoauth.dev/authorization/abac',
        },
      ]);
    } else {
      const failSummary = (body.decision?.failed_attributes ?? [])
        .map((f) => f.message)
        .join(' ');
      setNoteError(
        failSummary ||
          'Write refused by LumoAuth ABAC. Break-glass grants read-only access and never permits edits.',
      );
      setSteps((prev) => [
        ...prev,
        {
          id: `write-deny-${Date.now()}`,
          title: 'LumoAuth ABAC refused clinical note write',
          state: 'failed',
          request: { method: 'POST', url: `/api/records/${recordId}/notes` },
          status: res.status,
          error: failSummary || 'Routine write policy not satisfied (break-glass is read-only).',
          docsHref: 'https://docs.lumoauth.dev/authorization/abac',
        },
      ]);
    }
  }

  return (
    <div className="cp-shell">
      <header className="cp-topbar">
        <div className="cp-inline">
          <Link href="/" className="cp-btn">
            <ArrowLeft size={14} aria-hidden="true" />
            All records
          </Link>
          <span className="cp-pill cp-mono">{recordId}</span>
        </div>

        <div className="cp-inline">
          <span className="cp-small cp-muted">Network zone:</span>
          <button
            type="button"
            className={`cp-btn ${networkZone === 'hospital' ? 'cp-btn-primary' : ''}`}
            onClick={() => setNetworkZone('hospital')}
          >
            <Building2 size={13} aria-hidden="true" />
            hospital
          </button>
          <button
            type="button"
            className={`cp-btn ${networkZone === 'external' ? 'cp-btn-danger' : ''}`}
            onClick={() => setNetworkZone('external')}
          >
            <Globe size={13} aria-hidden="true" />
            external
          </button>
          <Link href="/privacy" className="cp-btn">
            <Shield size={13} aria-hidden="true" />
            Privacy console
          </Link>
        </div>
      </header>

      <div className="cp-layout">
        <main className="cp-stack">
          {loading ? (
            <section className="cp-card">
              <p className="cp-muted">Evaluating LumoAuth ABAC policies for {recordId}...</p>
            </section>
          ) : error ? (
            <section className="cp-card">
              <p style={{ color: '#b91c1c', margin: 0 }}>{error}</p>
            </section>
          ) : record ? (
            <>
              {grant && (
                <section
                  className="cp-card"
                  style={{ background: '#fffbeb', borderColor: '#f59e0b' }}
                >
                  <div className="cp-row">
                    <div className="cp-inline">
                      <ShieldAlert size={18} color="#b45309" aria-hidden="true" />
                      <strong>Audited 1-Hour Break-Glass Override Active</strong>
                    </div>
                    <span className="cp-pill cp-pill-warn cp-mono">
                      {Math.ceil(grant.remaining_seconds / 60)} min remaining
                    </span>
                  </div>
                  <p className="cp-small" style={{ margin: '8px 0 4px' }}>
                    <strong>Recorded reason:</strong> {grant.reason}
                  </p>
                  <p className="cp-muted cp-small cp-mono" style={{ margin: 0 }}>
                    Grant {grant.grant_id} | MFA acr={grant.acr} ({grant.amr.join(', ')}) |
                    Privacy officer webhook: {grant.webhook_delivered ? 'delivered' : 'pending'} |
                    SIEM OTLP: {grant.siem_delivered ? 'sent' : 'collector offline'}
                  </p>
                </section>
              )}

              <section className="cp-card">
                <div className="cp-row">
                  <div>
                    <div className="cp-inline">
                      <h2 style={{ margin: 0 }}>{record.patient_name}</h2>
                      <span className="cp-pill cp-mono">{record.mrn}</span>
                      <span className="cp-pill cp-pill-ok">
                        <CheckCircle2 size={12} aria-hidden="true" />
                        Access allowed
                      </span>
                    </div>
                    <p className="cp-muted cp-small" style={{ margin: '4px 0 0' }}>
                      DOB: {record.date_of_birth} &middot; {record.ward} &middot;{' '}
                      {record.consent_basis}
                    </p>
                  </div>
                </div>

                <div className="cp-grid-2" style={{ marginTop: 14 }}>
                  <div className="cp-attr-box">
                    <div className="cp-attr-label">Primary Diagnosis</div>
                    <p style={{ margin: '4px 0 0', fontSize: 14 }}>{record.diagnosis}</p>
                  </div>
                  <div className="cp-attr-box">
                    <div className="cp-attr-label">Allergies</div>
                    <p style={{ margin: '4px 0 0', fontSize: 14 }}>
                      {record.allergies.join(', ')}
                    </p>
                  </div>
                </div>

                <div style={{ marginTop: 16 }}>
                  <h3>Active Medications</h3>
                  <table className="cp-table">
                    <thead>
                      <tr>
                        <th>Medication</th>
                        <th>Dose</th>
                        <th>Schedule</th>
                      </tr>
                    </thead>
                    <tbody>
                      {record.medications.map((med) => (
                        <tr key={med.name}>
                          <td>{med.name}</td>
                          <td className="cp-mono">{med.dose}</td>
                          <td>{med.schedule}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="cp-card">
                <div className="cp-inline" style={{ marginBottom: 8 }}>
                  <FileText size={16} aria-hidden="true" />
                  <h3 style={{ margin: 0 }}>Clinical Progress Notes</h3>
                </div>
                <form onSubmit={handleAddNote} className="cp-stack" style={{ gap: 8, marginBottom: 14 }}>
                  <textarea
                    className="cp-textarea"
                    placeholder="Add clinical progress note (evaluated by LumoAuth ABAC with action='write')..."
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                  />
                  <div className="cp-row">
                    <span className="cp-muted cp-small">
                      Routine care-team clinicians on shift may write; break-glass access is
                      read-only.
                    </span>
                    <button type="submit" className="cp-btn cp-btn-primary">
                      <Send size={13} aria-hidden="true" />
                      Save progress note
                    </button>
                  </div>
                  {noteMessage && (
                    <p className="cp-small" style={{ margin: 0, color: '#15803d' }}>
                      {noteMessage}
                    </p>
                  )}
                  {noteError && (
                    <p className="cp-small" style={{ margin: 0, color: '#b91c1c' }}>
                      {noteError}
                    </p>
                  )}
                </form>

                <div className="cp-stack" style={{ gap: 10 }}>
                  {record.notes.map((n) => (
                    <div key={n.id} className="cp-attr-box" style={{ background: '#ffffff' }}>
                      <div className="cp-row">
                        <strong className="cp-small">{n.author}</strong>
                        <span className="cp-muted cp-small cp-mono">{n.created_at}</span>
                      </div>
                      <p style={{ margin: '6px 0 0', fontSize: 14 }}>{n.body}</p>
                    </div>
                  ))}
                </div>
              </section>
            </>
          ) : (
            /* 403 Attribute Deny Explainer + Break-Glass Launcher */
            <section className="cp-card">
              <div className="cp-deny-box">
                <div className="cp-row">
                  <div className="cp-inline">
                    <Lock size={19} color="#b91c1c" aria-hidden="true" />
                    <h2 style={{ margin: 0, color: '#b91c1c' }}>
                      Access Refused by LumoAuth ABAC (403)
                    </h2>
                  </div>
                  <span className="cp-pill cp-pill-danger">
                    {summary?.patient_name || recordId}
                  </span>
                </div>

                <p className="cp-small" style={{ margin: '8px 0 0' }}>
                  <strong>LumoAuth decision:</strong> {decision?.reason || 'No matching policies - default deny'}
                </p>

                <ul className="cp-deny-list" aria-label="Failing ABAC attributes">
                  {(decision?.failed_attributes ?? []).map((item) => (
                    <li key={item.attribute} className="cp-deny-item">
                      <div className="cp-row">
                        <span className="cp-inline">
                          <AlertTriangle size={14} color="#b91c1c" aria-hidden="true" />
                          <strong>{item.label}</strong>
                          <code className="cp-pill">{item.attribute}</code>
                        </span>
                        <span className="cp-small cp-mono">
                          actual: <strong style={{ color: '#b91c1c' }}>{String(item.actual)}</strong>{' '}
                          &ne; expected:{' '}
                          <strong style={{ color: '#15803d' }}>{String(item.expected)}</strong>
                        </span>
                      </div>
                      <p className="cp-muted cp-small" style={{ margin: '6px 0 0' }}>
                        {item.message}
                      </p>
                    </li>
                  ))}
                </ul>

                <div className="cp-row" style={{ marginTop: 16 }}>
                  {decision?.break_glass_eligible ? (
                    <>
                      <span className="cp-small cp-muted">
                        Emergency patient care? Invoke audited 1-hour break-glass access with fresh
                        second-factor authentication.
                      </span>
                      <button
                        type="button"
                        className="cp-btn cp-btn-danger"
                        onClick={() => setDialogOpen(true)}
                      >
                        <ShieldAlert size={14} aria-hidden="true" />
                        Break glass (emergency override)
                      </button>
                    </>
                  ) : (
                    <span className="cp-small" style={{ color: '#b91c1c', fontWeight: 500 }}>
                      Break-glass override is unavailable for this record (either an explicit legal
                      hold deny policy applies, or your account lacks{' '}
                      <code>user.break_glass_eligible=true</code>).
                    </span>
                  )}
                </div>
              </div>
            </section>
          )}
        </main>

        <HowThisWorks steps={steps} />
      </div>

      <BreakGlassDialog
        open={dialogOpen}
        recordId={recordId}
        patientName={summary?.patient_name || record?.patient_name || recordId}
        networkZone={networkZone}
        stepUpStatus={stepUpStatus}
        onClose={() => setDialogOpen(false)}
        onStepUpChallenge={(challenge, rawHeader) => {
          setSteps((prev) => [
            ...prev,
            {
              id: `stepup-401-${Date.now()}`,
              title: 'Records API issued RFC 9470 MFA step-up challenge',
              state: 'failed',
              request: { method: 'POST', url: `/api/records/${recordId}/break-glass` },
              status: 401,
              note: `Challenge requires acr_values="${challenge.acr_values || 'urn:lumoauth:acr:mfa'}" and max_age="${challenge.max_age || '300'}".`,
              error: rawHeader || 'insufficient_user_authentication',
              docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/mfa',
            },
          ]);
        }}
        onGranted={(payload) => {
          const grantedRecord = payload.record as PatientRecord | undefined;
          const grantedInfo = payload.grant as BreakGlassGrant | undefined;
          const grantedDecision = payload.decision as DecisionPayload | undefined;
          const token = typeof payload.accessToken === 'string' ? payload.accessToken : undefined;
          if (grantedRecord) setRecord(grantedRecord);
          if (grantedInfo) setGrant(grantedInfo);
          if (grantedDecision) setDecision(grantedDecision);
          setSummary(null);

          setSteps((prev) => [
            ...prev,
            {
              id: `bg-granted-${Date.now()}`,
              title: 'Break-glass 1-hour override granted and reported',
              state: 'done',
              request: { method: 'POST', url: `/api/records/${recordId}/break-glass` },
              status: 201,
              note: `Verified fresh MFA (acr=${grantedInfo?.acr}), passed LumoAuth ABAC with environment.break_glass_active=true, delivered signed webhook to /api/webhooks/break-glass, and forwarded OTLP log to SIEM collector.`,
              token,
              docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
            },
          ]);
        }}
      />
    </div>
  );
}
