'use client';

import * as React from 'react';
import type { FlowStep } from '@/app/api/ask/route';
import type { DecodedJwt } from '@/lib/jwt';

export interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  defaultOpen?: boolean;
}

const CLAIM_META: Array<{
  key: string;
  label: string;
  note: (value: unknown, payload: Record<string, unknown>) => string;
  format?: (value: unknown) => string;
}> = [
  {
    key: 'iss',
    label: 'Issuer',
    note: () => 'The LumoAuth organization that signed this token.',
  },
  {
    key: 'sub',
    label: 'Subject',
    note: (_, payload) =>
      payload.act
        ? 'The employee account in Organization B matched by verified email.'
        : 'The employee account in Organization A.',
  },
  {
    key: 'email',
    label: 'Email',
    note: (_, payload) =>
      payload.email_verified === true
        ? 'Verified email address used by Organization B to find the employee.'
        : 'Email claim carried by the token.',
    format: (v) => String(v),
  },
  {
    key: 'email_verified',
    label: 'Verified email',
    note: () => 'Organization B requires true on both sides before issuing a token.',
    format: (v) => String(v),
  },
  {
    key: 'aud',
    label: 'Audience',
    note: () => 'Who may accept this token. Every other server refuses it.',
    format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)),
  },
  {
    key: 'resource',
    label: 'Resource',
    note: () => 'RFC 8707 resource URI carried into the Wiki access token audience.',
    format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)),
  },
  {
    key: 'client_id',
    label: 'Client ID',
    note: () => 'The client ID at the target authorization server that may redeem or use this token.',
  },
  {
    key: 'scope',
    label: 'Scope',
    note: () => 'Intersected strictly between the policy and the redeeming application.',
    format: (v) => String(v).split(' ').join(', '),
  },
  {
    key: 'act',
    label: 'Actor (act)',
    note: () => 'Preserves which client redeemed the assertion and which IdP issued it.',
    format: (v) => {
      if (!v || typeof v !== 'object') return String(v);
      const act = v as Record<string, unknown>;
      const parts = [act.sub ? `sub=${act.sub}` : null, act.iss ? `iss=${act.iss}` : null, act.sub_profile ? `profile=${act.sub_profile}` : null].filter(Boolean);
      return parts.join(' · ');
    },
  },
  {
    key: 'jti',
    label: 'Token ID',
    note: () => 'Single-use identifier; Organization B rejects any replay of the same jti.',
  },
  {
    key: 'iat',
    label: 'Issued at',
    note: () => 'Timestamp when LumoAuth signed the token.',
    format: (v) => (typeof v === 'number' ? new Date(v * 1000).toLocaleString() : String(v)),
  },
  {
    key: 'exp',
    label: 'Expires',
    note: () => 'The token is refused after this time (5 minutes for an ID-JAG).',
    format: (v) => (typeof v === 'number' ? new Date(v * 1000).toLocaleString() : String(v)),
  },
];

function TokenView({
  decoded,
  title,
  verifiedBy,
}: {
  decoded: DecodedJwt;
  title: string;
  verifiedBy?: string;
}) {
  const [showRaw, setShowRaw] = React.useState(false);
  const [now, setNow] = React.useState<number | null>(null);

  React.useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  const { header, payload } = decoded;
  const exp = typeof payload.exp === 'number' ? payload.exp : null;
  const remaining = exp !== null && now !== null ? exp - now : null;
  const expired = remaining !== null && remaining <= 0;

  return (
    <section className="token-box" aria-label={title}>
      <header className="token-head">
        <strong>{title}</strong>
        <div className="badge-row">
          {typeof header.typ === 'string' && <span className="pill mono">{header.typ}</span>}
          {typeof header.alg === 'string' && <span className="pill mono">{header.alg}</span>}
          {Boolean(payload.act) && <span className="pill accent">Delegated</span>}
          <span className={`pill ${verifiedBy ? 'ok' : ''}`}>
            {verifiedBy ? `Verified by ${verifiedBy}` : 'Decoded, not verified yet'}
          </span>
        </div>
      </header>

      <dl className="claim-list">
        {CLAIM_META.filter((c) => payload[c.key] !== undefined).map((claim) => (
          <div key={claim.key} className="claim-row">
            <dt>
              <span>{claim.label}</span>
              <code className="claim-key">{claim.key}</code>
            </dt>
            <dd>
              <div
                className={`mono claim-val ${claim.key === 'exp' && expired ? 'text-error' : ''}`}
                suppressHydrationWarning
              >
                {claim.format ? claim.format(payload[claim.key]) : String(payload[claim.key])}
              </div>
              <p className="claim-note">{claim.note(payload[claim.key], payload)}</p>
            </dd>
          </div>
        ))}
      </dl>

      <div className="token-foot">
        <span className="muted" suppressHydrationWarning>
          {exp === null
            ? 'No expiry claim.'
            : remaining === null
              ? 'Checking expiry…'
              : expired
                ? 'Expired'
                : `Valid for ${Math.floor(remaining / 60)} min ${remaining % 60} s`}
        </span>
        <button type="button" className="text-btn" onClick={() => setShowRaw((prev) => !prev)}>
          {showRaw ? 'Hide header & JSON' : 'Header & full JSON'}
        </button>
      </div>

      {showRaw && (
        <pre className="raw-json">{JSON.stringify({ header, payload }, null, 2)}</pre>
      )}
    </section>
  );
}

const STATE_SYMBOL: Record<FlowStep['state'], string> = {
  pending: '○',
  active: '◐',
  done: '✓',
  failed: '✕',
};

/**
 * Interactive "How this works" panel modeled on the LumoAuth registry pattern.
 * Displays every HTTP exchange, HTTP status code, decoded JWT header/payload,
 * and a link to the corresponding page on docs.lumoauth.dev.
 */
export function HowThisWorks({
  steps,
  title = 'How this works',
  defaultOpen = true,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [expandedId, setExpandedId] = React.useState<string | null>('id-jag-exchange');

  if (!open) {
    return (
      <div className="htw-collapsed">
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
          Show “{title}”
        </button>
      </div>
    );
  }

  return (
    <aside className="card htw-panel" aria-label={title}>
      <header className="htw-head">
        <div>
          <h2>{title}</h2>
          <p className="muted">Live requests and decoded JWTs across Organization A and Organization B.</p>
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setOpen(false)}
          aria-label="Hide the panel"
        >
          Hide
        </button>
      </header>

      <ol className="htw-steps">
        {steps.map((step, index) => {
          const isOpen = expandedId === step.id;
          return (
            <li key={step.id} className={`htw-step state-${step.state}`}>
              <div className="htw-step-row">
                <span className={`step-icon state-${step.state}`} aria-hidden="true">
                  {STATE_SYMBOL[step.state]}
                </span>
                <div className="htw-step-body">
                  <p className="htw-step-title">
                    <span className="step-num">{index + 1}.</span> {step.title}
                  </p>

                  {step.request && (
                    <p className="http-line">
                      <span className="method-badge">{step.request.method}</span>
                      <span className="http-url">{step.request.url}</span>
                      {step.status !== undefined && (
                        <span className={`http-status ${step.status >= 400 ? 'is-err' : 'is-ok'}`}>
                          {step.status}
                        </span>
                      )}
                    </p>
                  )}

                  {step.note && <p className="muted step-note">{step.note}</p>}
                  {step.error && <p className="text-error step-note">{step.error}</p>}

                  <div className="step-actions">
                    {step.decodedToken && (
                      <button
                        type="button"
                        className="text-btn"
                        aria-expanded={isOpen}
                        onClick={() => setExpandedId(isOpen ? null : step.id)}
                      >
                        {isOpen ? 'Hide decoded token' : 'Inspect decoded JWT'}
                      </button>
                    )}
                    {step.docsHref && (
                      <a
                        href={step.docsHref}
                        target="_blank"
                        rel="noreferrer"
                        className="link-inline"
                      >
                        Docs ↗
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {isOpen && step.decodedToken && (
                <TokenView
                  decoded={step.decodedToken}
                  title={step.tokenTitle || 'Decoded JWT'}
                  verifiedBy={step.tokenVerifiedBy}
                />
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
