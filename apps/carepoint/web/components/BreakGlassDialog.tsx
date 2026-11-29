'use client';

import * as React from 'react';
import { AlertTriangle, KeyRound, ShieldAlert, X } from 'lucide-react';

export interface StepUpStatus {
  acr?: string | null;
  amr?: string[];
  auth_time?: number | null;
  age_seconds?: number | null;
  required_max_age?: number;
  required_acr?: string;
  satisfied?: boolean;
}

export interface BreakGlassDialogProps {
  open: boolean;
  recordId: string;
  patientName: string;
  networkZone: string;
  stepUpStatus?: StepUpStatus | null;
  onClose: () => void;
  onGranted: (payload: Record<string, unknown>) => void;
  onStepUpChallenge: (challenge: Record<string, string>, rawHeader: string | null) => void;
}

export function BreakGlassDialog({
  open,
  recordId,
  patientName,
  networkZone,
  stepUpStatus,
  onClose,
  onGranted,
  onStepUpChallenge,
}: BreakGlassDialogProps) {
  const [urgency, setUrgency] = React.useState('critical_clinical_emergency');
  const [reason, setReason] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [challenge, setChallenge] = React.useState<Record<string, string> | null>(null);

  React.useEffect(() => {
    if (open) {
      setError(null);
      setChallenge(null);
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (reason.trim().length < 12) {
      setError('Enter a specific clinical emergency justification (at least 12 characters).');
      return;
    }

    setSubmitting(true);
    setError(null);
    setChallenge(null);

    try {
      const response = await fetch(
        `/api/records/${encodeURIComponent(recordId)}/break-glass?network_zone=${encodeURIComponent(networkZone)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: reason.trim(), urgency }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;

      if (response.status === 401) {
        const parsedChallenge = (body.challenge as Record<string, string> | undefined) ?? {
          acr_values: 'urn:lumoauth:acr:mfa',
          max_age: '300',
        };
        setChallenge(parsedChallenge);
        onStepUpChallenge(
          parsedChallenge,
          typeof body.wwwAuthenticate === 'string' ? body.wwwAuthenticate : null,
        );
        setError(
          'Fresh second-factor authentication is required before Carepoint can grant break-glass access (RFC 9470).',
        );
        return;
      }

      if (!response.ok) {
        setError(
          String(
            body.error_description ||
              body.error ||
              `Break-glass request failed with HTTP ${response.status}.`,
          ),
        );
        return;
      }

      onGranted(body);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error calling break-glass endpoint.');
    } finally {
      setSubmitting(false);
    }
  }

  function startStepUpRedirect() {
    const acrValues = challenge?.acr_values || 'urn:lumoauth:acr:mfa';
    const maxAge = challenge?.max_age || '300';
    const returnTo = `/records/${encodeURIComponent(recordId)}`;
    const params = new URLSearchParams({
      acr_values: acrValues,
      max_age: maxAge,
      return_to: returnTo,
    });
    window.location.assign(`/api/auth/step-up?${params.toString()}`);
  }

  return (
    <div className="cp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="bg-title">
      <div className="cp-modal">
        <div className="cp-row">
          <div className="cp-inline">
            <ShieldAlert size={20} color="#b91c1c" aria-hidden="true" />
            <h2 id="bg-title" style={{ margin: 0, fontSize: 17 }}>
              Emergency Break-Glass Override
            </h2>
          </div>
          <button
            type="button"
            className="cp-btn"
            style={{ padding: '4px 8px' }}
            aria-label="Close break-glass dialog"
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <p className="cp-muted cp-small" style={{ marginTop: 8 }}>
          You are requesting <strong>1-hour read-only emergency access</strong> to{' '}
          <strong>{patientName}</strong> (<code>{recordId}</code>). This action requires a recent
          second factor (RFC 9470) and immediately alerts the hospital privacy officer via webhook
          and SIEM log stream.
        </p>

        <div className="cp-attr-box" style={{ marginBottom: 14 }}>
          <div className="cp-row">
            <span className="cp-small" style={{ fontWeight: 600 }}>
              Current MFA Step-Up Status
            </span>
            <span
              className={`cp-pill ${stepUpStatus?.satisfied ? 'cp-pill-ok' : 'cp-pill-warn'}`}
            >
              {stepUpStatus?.satisfied ? 'Fresh MFA verified' : 'Step-up MFA needed'}
            </span>
          </div>
          <p className="cp-muted cp-small cp-mono" style={{ margin: '4px 0 0' }}>
            acr={stepUpStatus?.acr || 'none'} | amr={(stepUpStatus?.amr || []).join(',') || 'none'}{' '}
            | age={stepUpStatus?.age_seconds ?? '?'}s (max {stepUpStatus?.required_max_age ?? 300}s)
          </p>
        </div>

        <form onSubmit={handleSubmit} className="cp-stack" style={{ gap: 12 }}>
          <div>
            <label htmlFor="bg-urgency" className="cp-small" style={{ fontWeight: 600 }}>
              Emergency category
            </label>
            <select
              id="bg-urgency"
              className="cp-select"
              style={{ marginTop: 4 }}
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
            >
              <option value="critical_clinical_emergency">
                Critical clinical emergency (life or limb threat)
              </option>
              <option value="unplanned_cross_coverage">
                Unplanned cross-ward coverage
              </option>
              <option value="urgent_medication_reconciliation">
                Urgent allergy or medication verification
              </option>
            </select>
          </div>

          <div>
            <label htmlFor="bg-reason" className="cp-small" style={{ fontWeight: 600 }}>
              Mandatory clinical justification (logged to privacy officer and SIEM)
            </label>
            <textarea
              id="bg-reason"
              className="cp-textarea"
              style={{ marginTop: 4 }}
              placeholder="Example: Patient admitted to ED with acute arrhythmia; verifying recent cardiology ablation and anticoagulation doses."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </div>

          {error && (
            <div className="cp-deny-box" style={{ padding: 12 }}>
              <p className="cp-inline" style={{ margin: 0, color: '#b91c1c', fontWeight: 600, fontSize: 13 }}>
                <AlertTriangle size={14} aria-hidden="true" />
                {error}
              </p>
              {challenge && (
                <div style={{ marginTop: 10 }}>
                  <p className="cp-small cp-mono cp-muted" style={{ margin: '0 0 8px' }}>
                    WWW-Authenticate: acr_values=&quot;{challenge.acr_values || 'urn:lumoauth:acr:mfa'}&quot;,
                    max_age=&quot;{challenge.max_age || '300'}&quot;
                  </p>
                  <button
                    type="button"
                    className="cp-btn cp-btn-primary"
                    onClick={startStepUpRedirect}
                  >
                    <KeyRound size={14} aria-hidden="true" />
                    Verify second factor with LumoAuth
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="cp-row" style={{ marginTop: 4 }}>
            <button type="button" className="cp-btn" onClick={onClose}>
              Cancel
            </button>
            <div className="cp-inline">
              {!stepUpStatus?.satisfied && !challenge && (
                <button
                  type="button"
                  className="cp-btn cp-btn-warn"
                  onClick={startStepUpRedirect}
                >
                  <KeyRound size={14} aria-hidden="true" />
                  Pre-verify MFA step-up
                </button>
              )}
              <button type="submit" className="cp-btn cp-btn-danger" disabled={submitting}>
                {submitting ? 'Verifying override...' : 'Invoke 1-hour break-glass'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
