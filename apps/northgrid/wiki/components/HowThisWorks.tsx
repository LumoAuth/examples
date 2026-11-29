'use client';

import * as React from 'react';
import type { DecodedJwt, FlowStep } from '@/lib/types';

export interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  defaultOpen?: boolean;
}

const CLAIM_META: Array<{
  key: string;
  label: string;
  note: string;
  format?: (value: unknown) => string;
}> = [
  {
    key: 'iss',
    label: 'Issuer',
    note: 'Your LumoAuth organization issuer URL verified against OpenID Connect discovery.',
  },
  {
    key: 'sub',
    label: 'Subject',
    note: 'Stable employee ID in LumoAuth. Matched during Single Logout and leaver deactivation.',
  },
  {
    key: 'sid',
    label: 'Session ID',
    note: 'LumoAuth session identifier shared across SSO apps and named in Back-Channel Logout tokens.',
  },
  {
    key: 'email',
    label: 'Email',
    note: 'Corporate directory email address of the signed-in employee.',
  },
  {
    key: 'aud',
    label: 'Audience',
    note: 'OAuth client ID of Northgrid Wiki.',
    format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)),
  },
  {
    key: 'scope',
    label: 'Scope',
    note: 'Granted OpenID Connect scopes.',
  },
  {
    key: 'iat',
    label: 'Issued at',
    note: 'Timestamp when LumoAuth signed this JWT access token.',
    format: (v) => (typeof v === 'number' ? new Date(v * 1000).toLocaleString() : String(v)),
  },
  {
    key: 'exp',
    label: 'Expires',
    note: 'The token stops verifying after this time, or earlier if the employee leaves or signs out.',
    format: (v) => (typeof v === 'number' ? new Date(v * 1000).toLocaleString() : String(v)),
  },
];

function TokenView({
  decoded,
  title,
  verified,
}: {
  decoded: DecodedJwt;
  title: string;
  verified?: boolean;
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
          {typeof header.alg === 'string' && <span className="pill mono">{header.alg}</span>}
          {typeof header.kid === 'string' && <span className="pill accent mono">kid:{header.kid}</span>}
          <span className={`pill ${verified ? 'ok' : ''}`}>
            {verified ? 'Verified via JWKS' : 'Decoded JWT'}
          </span>
        </div>
      </header>

      <dl className="claim-list">
        {typeof header.kid === 'string' && (
          <div className="claim-row">
            <dt>
              <span>Signing key ID</span>
              <code className="claim-key">header.kid</code>
            </dt>
            <dd>
              <div className="mono claim-val">{header.kid}</div>
              <p className="claim-note">
                Matches a published key in <code>/.well-known/jwks.json</code>. Rotated keys stay
                published during the grace period so active sessions continue with zero downtime.
              </p>
            </dd>
          </div>
        )}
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
              <p className="claim-note">{claim.note}</p>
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

      {showRaw && <pre className="raw-json">{JSON.stringify({ header, payload }, null, 2)}</pre>}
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
 * Interactive "How this works" panel modeled on `registry/how-this-works/how-this-works.tsx`.
 * Shows live HTTP requests, status codes, decoded JWT header (`kid`) and payload claims,
 * and docs links for every step of the Northgrid enterprise IdP flow.
 */
export function HowThisWorks({
  steps,
  title = 'How this works',
  defaultOpen = true,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [expandedId, setExpandedId] = React.useState<string | null>('session-jwt');

  if (!open) {
    return (
      <div className="htw-collapsed">
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
          Show &ldquo;{title}&rdquo;
        </button>
      </div>
    );
  }

  return (
    <aside className="card htw-panel" aria-label={title}>
      <header className="htw-head">
        <div>
          <h2>{title}</h2>
          <p className="muted">Live OIDC discovery, JWKS signing keys, decoded JWT claims, and docs.</p>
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
                  verified={step.tokenVerified}
                />
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
