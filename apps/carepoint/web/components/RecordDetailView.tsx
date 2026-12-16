'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Lock,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { BreakGlassDialog, type StepUpStatus } from './BreakGlassDialog';
import { HowThisWorks, type DecodedToken, type FlowStep } from './HowThisWorks';
import { NetworkSwitch } from './NetworkSwitch';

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
  break_glass_eligible: boolean;
  network_zone: string;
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
  initialOutside: boolean;
  elevated: string | null;
  orgId: string;
}

export function RecordDetailView({
  recordId,
  initialOutside,
  elevated,
  orgId,
}: RecordDetailViewProps) {
  const steppedUp = elevated === 'break_glass';
  const [outside, setOutside] = React.useState(initialOutside);
  const view = outside ? '?view=outside' : '';
  const [record, setRecord] = React.useState<PatientRecord | null>(null);
  const [summary, setSummary] = React.useState<{
    id: string;
    ward: string;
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

  const loadRecord = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/records/${encodeURIComponent(recordId)}${view}`, {
        cache: 'no-store',
      });
      const body = (await res.json().catch(() => ({}))) as {
        record?: PatientRecord;
        record_summary?: typeof summary;
        decision?: DecisionPayload;
        break_glass_grant?: BreakGlassGrant | null;
        stepUp?: StepUpStatus | null;
        claims?: DecodedToken | null;
        error_description?: string;
        error?: string;
      };

      setStepUpStatus(body.stepUp ?? null);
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
          title: 'The Records API verifies the access token',
          state: res.status !== 401 ? 'done' : 'failed',
          request: { method: 'GET', url: `/api/records/${recordId}` },
          note: 'It checks signature, issuer, audience and expiry with the keys of the organization.',
          claims: body.claims,
          docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
        },
        {
          id: 'abac-read',
          title: res.ok ? 'LumoAuth allows the read' : 'LumoAuth refuses the read',
          state: res.ok ? 'done' : 'failed',
          request: {
            method: 'POST',
            url: `/orgs/${orgId || '<org>'}/api/v1/abac/check`,
          },
          status: res.ok || res.status === 403 ? 200 : res.status,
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
          title: 'You completed the second factor at LumoAuth',
          state: 'done',
          request: { method: 'GET', url: '/api/auth/elevate/callback' },
          status: 200,
          note: `The new token says acr=${body.stepUp?.acr ?? 'none'} and amr=${(body.stepUp?.amr ?? []).join(', ')}. Submit the reason to start the override.`,
          docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/mfa',
        });
      }

      setSteps(traceSteps);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reach Records API.');
    } finally {
      setLoading(false);
    }
  }, [recordId, orgId, steppedUp, view]);

  React.useEffect(() => {
    void loadRecord();
  }, [loadRecord]);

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

    const res = await fetch(`/api/records/${encodeURIComponent(recordId)}${view}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: noteBody.trim() }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      note?: { id: string; author: string; created_at: string; body: string };
      decision?: DecisionPayload;
      claims?: DecodedToken | null;
      error_description?: string;
    };

    if (res.ok && body.note) {
      setNoteBody('');
      setNoteMessage('Progress note saved. LumoAuth allowed the action "write".');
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
          claims: body.claims,
          docsHref: 'https://docs.lumoauth.dev/authorization/abac',
        },
      ]);
    } else {
      const failSummary = (body.decision?.failed_attributes ?? []).map((f) => f.message).join(' ');
      setNoteError(
        res.status === 403
          ? `LumoAuth refuses the action "write". An override allows reading only. ${failSummary}`
          : body.error_description || `HTTP ${res.status}`,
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
          <NetworkSwitch outside={outside} zone={decision?.network_zone} onChange={setOutside} />
        </div>
      </header>

      <div className="cp-layout">
        <main className="cp-stack">
          {elevated && !steppedUp && (
            <section className="cp-card" role="alert">
              <p className="cp-small" style={{ margin: 0, color: '#b91c1c' }}>
                {elevated === 'different_person'
                  ? 'Another person completed the second factor. Use your own account.'
                  : 'The second factor was not completed. Start the override again.'}
              </p>
            </section>
          )}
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
                      <strong>Your override is active</strong>
                    </div>
                    <span className="cp-pill cp-pill-warn cp-mono">
                      {Math.ceil(grant.remaining_seconds / 60)} min remaining
                    </span>
                  </div>
                  <p className="cp-small" style={{ margin: '8px 0 4px' }}>
                    <strong>Recorded reason:</strong> {grant.reason}
                  </p>
                  <p className="cp-muted cp-small cp-mono" style={{ margin: 0 }}>
                    Grant {grant.grant_id} | MFA acr={grant.acr} ({grant.amr.join(', ')}) | Alert to
                    the privacy officer: {grant.webhook_delivered ? 'delivered' : 'failed'} | SIEM:{' '}
                    {grant.siem_delivered ? 'sent' : 'no collector'}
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
                    <p style={{ margin: '4px 0 0', fontSize: 14 }}>{record.allergies.join(', ')}</p>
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
                <form
                  onSubmit={handleAddNote}
                  className="cp-stack"
                  style={{ gap: 8, marginBottom: 14 }}
                >
                  <textarea
                    className="cp-textarea"
                    placeholder="Add clinical progress note (evaluated by LumoAuth ABAC with action='write')..."
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                  />
                  <div className="cp-row">
                    <span className="cp-muted cp-small">
                      The care team may write during a shift. An override allows reading only.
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
            /* The refusal names the attributes, and offers the override */
            <section className="cp-card">
              <div className="cp-deny-box">
                <div className="cp-row">
                  <div className="cp-inline">
                    <Lock size={19} color="#b91c1c" aria-hidden="true" />
                    <h2 style={{ margin: 0, color: '#b91c1c' }}>
                      LumoAuth refuses access to this record
                    </h2>
                  </div>
                  <span className="cp-pill cp-pill-danger">{recordId}</span>
                </div>

                <p className="cp-small" style={{ margin: '8px 0 0' }}>
                  <strong>LumoAuth decision:</strong>{' '}
                  {decision?.reason || 'No matching policies - default deny'}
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
                          actual:{' '}
                          <strong style={{ color: '#b91c1c' }}>{String(item.actual)}</strong> &ne;
                          expected:{' '}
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
                        In an emergency, you can read this record for one hour after a fresh second
                        factor. The privacy officer gets an alert.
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
                      You cannot override this refusal: the record is on legal hold, or your account
                      lacks <code>user.break_glass_eligible=true</code>.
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
        ward={summary?.ward ?? record?.ward ?? ''}
        view={view}
        stepUpStatus={stepUpStatus}
        onClose={() => setDialogOpen(false)}
        onStepUpChallenge={(challenge, rawHeader) => {
          setSteps((prev) => [
            ...prev,
            {
              id: `stepup-401-${Date.now()}`,
              title: 'The Records API asks for a fresh second factor (RFC 9470)',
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
          if (grantedRecord) setRecord(grantedRecord);
          if (grantedInfo) setGrant(grantedInfo);
          if (grantedDecision) setDecision(grantedDecision);
          setSummary(null);

          setSteps((prev) => [
            ...prev,
            {
              id: `bg-granted-${Date.now()}`,
              title: 'The Records API grants the override for one hour',
              state: 'done',
              request: { method: 'POST', url: `/api/records/${recordId}/break-glass` },
              status: 201,
              note: `The token proves acr=${grantedInfo?.acr}. LumoAuth allowed the read with break_glass_active=true. The API then sent the signed alert and the log record for the SIEM.`,
              claims: payload.claims as DecodedToken | undefined,
              docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
            },
          ]);
        }}
      />
    </div>
  );
}
