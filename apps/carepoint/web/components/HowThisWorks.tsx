'use client';

import * as React from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  CircleDashed,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  X,
} from 'lucide-react';

type JsonMap = Record<string, unknown>;

export interface DecodedToken {
  header: JsonMap;
  payload: JsonMap;
}

export interface FlowStep {
  id: string;
  /** Plain-language summary of what this step does. */
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  /** HTTP method and path/URL for the step. */
  request?: { method: string; url: string };
  /** HTTP status code returned by the step. */
  status?: number;
  /** Short explanation of what LumoAuth or the Records API did. */
  note?: string;
  /** Refusal message when state is `failed`. */
  error?: string;
  /** Header and payload of the access token. The token itself never reaches the browser. */
  claims?: DecodedToken | null;
  /** Verified docs.lumoauth.dev link for this feature. */
  docsHref?: string;
}

export interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  defaultOpen?: boolean;
}

function formatEpoch(value: unknown): string {
  return typeof value === 'number'
    ? `${new Date(value * 1000).toLocaleTimeString()} (epoch ${value})`
    : String(value);
}

const CLAIM_META: Array<{ key: string; label: string; format?: (v: unknown) => string }> = [
  { key: 'iss', label: 'Issuer (region & org)' },
  { key: 'sub', label: 'Subject (clinician user ID)' },
  {
    key: 'aud',
    label: 'Audience',
    format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)),
  },
  { key: 'scope', label: 'Granted scopes' },
  { key: 'acr', label: 'Authentication context (RFC 9470 acr)' },
  {
    key: 'amr',
    label: 'Authentication methods (amr)',
    format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)),
  },
  { key: 'auth_time', label: 'Last strong sign-in (auth_time)', format: formatEpoch },
  { key: 'exp', label: 'Expires (exp)', format: formatEpoch },
];

function DecodedJwtBox({ decoded }: { decoded: DecodedToken }) {
  const [showRaw, setShowRaw] = React.useState(false);

  return (
    <div className="cp-token-card">
      <div className="cp-row">
        <strong>Claims of the access token</strong>
        <div className="cp-inline">
          {Boolean(decoded.header.typ) && (
            <span className="cp-pill cp-mono">{String(decoded.header.typ)}</span>
          )}
          {Boolean(decoded.header.alg) && (
            <span className="cp-pill cp-mono">{String(decoded.header.alg)}</span>
          )}
        </div>
      </div>

      <dl className="cp-token-dl">
        {CLAIM_META.filter((c) => decoded.payload[c.key] !== undefined).map((c) => (
          <div key={c.key}>
            <dt>
              {c.label} <code className="cp-muted">({c.key})</code>
            </dt>
            <dd className="cp-mono">
              {c.format ? c.format(decoded.payload[c.key]) : String(decoded.payload[c.key])}
            </dd>
          </div>
        ))}
      </dl>

      <button
        type="button"
        className="cp-link-btn"
        style={{ marginTop: 8 }}
        aria-expanded={showRaw}
        onClick={() => setShowRaw((prev) => !prev)}
      >
        <ChevronRight
          size={13}
          style={{ transform: showRaw ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }}
          aria-hidden="true"
        />
        {showRaw ? 'Hide raw header and payload JSON' : 'Show header and payload JSON'}
      </button>

      {showRaw && (
        <pre className="cp-pre" style={{ maxHeight: 220 }}>
          {JSON.stringify(decoded, null, 2)}
        </pre>
      )}
    </div>
  );
}

const STATE_ICON = {
  pending: { Icon: CircleDashed, color: '#64748b' },
  active: { Icon: Loader2, color: '#0f172a' },
  done: { Icon: Check, color: '#15803d' },
  failed: { Icon: X, color: '#b91c1c' },
} as const;

export function HowThisWorks({
  steps,
  title = 'How this works',
  defaultOpen = true,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="cp-btn" onClick={() => setOpen(true)}>
        <PanelRightOpen size={14} aria-hidden="true" />
        {title} ({steps.length})
      </button>
    );
  }

  return (
    <aside className="cp-htw" aria-label={title}>
      <header className="cp-htw-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="cp-btn"
          style={{ padding: '4px 8px' }}
          aria-label="Hide the panel"
          onClick={() => setOpen(false)}
        >
          <PanelRightClose size={14} aria-hidden="true" />
        </button>
      </header>

      {steps.length === 0 ? (
        <p className="cp-muted cp-small" style={{ padding: '14px 16px', margin: 0 }}>
          Use the page, and the requests to LumoAuth and to the Records API appear here.
        </p>
      ) : (
        <ol className="cp-htw-list">
          {steps.map((step, index) => {
            const { Icon, color } = STATE_ICON[step.state];
            const isExpanded = expandedId === step.id;
            return (
              <li
                key={`${step.id}-${index}`}
                className="cp-htw-item"
                style={{ opacity: step.state === 'pending' ? 0.6 : 1 }}
              >
                <div className="cp-htw-row">
                  <span style={{ color, marginTop: 2, flexShrink: 0 }} aria-hidden="true">
                    <Icon size={15} className={step.state === 'active' ? 'cp-spin' : ''} />
                  </span>
                  <div className="cp-htw-body">
                    <p className="cp-htw-title">
                      <span className="cp-muted">{index + 1}. </span>
                      {step.title}
                    </p>
                    {step.request && (
                      <p className="cp-htw-req cp-mono">
                        <span className="cp-pill">{step.request.method}</span>
                        <span className="cp-muted" style={{ wordBreak: 'break-all' }}>
                          {step.request.url}
                        </span>
                        {step.status !== undefined && (
                          <span
                            style={{
                              fontWeight: 700,
                              color: step.status >= 400 ? '#b91c1c' : '#15803d',
                            }}
                          >
                            {step.status}
                          </span>
                        )}
                      </p>
                    )}
                    {step.note && (
                      <p className="cp-muted cp-small" style={{ margin: '5px 0 0' }}>
                        {step.note}
                      </p>
                    )}
                    {step.error && (
                      <p
                        className="cp-small"
                        style={{ margin: '5px 0 0', color: '#b91c1c', fontWeight: 500 }}
                      >
                        {step.error}
                      </p>
                    )}
                    <div className="cp-htw-links">
                      {step.claims && (
                        <button
                          type="button"
                          className="cp-link-btn"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedId(isExpanded ? null : step.id)}
                        >
                          {isExpanded ? 'Hide the token claims' : 'Show the token claims'}
                        </button>
                      )}
                      {step.docsHref && (
                        <a
                          href={step.docsHref}
                          target="_blank"
                          rel="noreferrer"
                          className="cp-link-btn cp-muted"
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          Docs
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                {isExpanded && step.claims && <DecodedJwtBox decoded={step.claims} />}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
