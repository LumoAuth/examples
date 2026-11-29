'use client';

import * as React from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  Clock,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  ShieldQuestion,
  Trash2,
  X,
} from 'lucide-react';

export interface FlowStep {
  id: string;
  /** Plain-language summary: "Check which sign-in methods the shop offers". */
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  /** HTTP request made during the step. */
  request?: { method: string; url: string };
  /** HTTP status code returned. */
  status?: number;
  /** Short note describing what LumoAuth or Sundry did. */
  note?: string;
  /** Refusal message when state is `failed`. */
  error?: string;
  /** Optional JWT returned or used in the step; decoded locally for inspection. */
  token?: string;
  /** Link to the LumoAuth documentation page for this step. */
  docsHref?: string;
}

export interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  defaultOpen?: boolean;
  onClear?: () => void;
}

type JsonMap = Record<string, unknown>;

function decodeBase64Url(segment: string): JsonMap | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as JsonMap;
  } catch {
    return null;
  }
}

function decodeJwt(token: string): { header: JsonMap; payload: JsonMap } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const header = decodeBase64Url(parts[0]);
  const payload = decodeBase64Url(parts[1]);
  return header && payload ? { header, payload } : null;
}

const formatEpoch = (value: unknown) =>
  typeof value === 'number'
    ? new Date(value * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' })
    : String(value);

const CLAIM_META: Array<{
  key: string;
  label: string;
  hint: string;
  format?: (value: unknown) => string;
}> = [
  { key: 'iss', label: 'Issuer', hint: 'LumoAuth organization that issued the token.' },
  { key: 'sub', label: 'Subject', hint: 'Stable shopper identifier linked to Sundry orders.' },
  {
    key: 'aud',
    label: 'Audience',
    hint: 'Client or resource server intended to accept this token.',
    format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)),
  },
  {
    key: 'scope',
    label: 'Scopes',
    hint: 'Permissions granted, including abac:read for profile traits.',
    format: (v) => String(v).split(' ').join(', '),
  },
  { key: 'client_id', label: 'Client', hint: 'Sundry Storefront OAuth client ID.' },
  { key: 'exp', label: 'Expires', hint: 'Token is rejected after this timestamp.', format: formatEpoch },
  { key: 'iat', label: 'Issued', hint: 'When LumoAuth minted the token.', format: formatEpoch },
];

function TokenInspector({ token }: { token: string }) {
  const decoded = React.useMemo(() => decodeJwt(token), [token]);
  const [showRaw, setShowRaw] = React.useState(false);
  const [now, setNow] = React.useState<number | null>(null);

  React.useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!decoded) {
    return (
      <div className="sn-token-empty">
        <CircleAlert size={14} aria-hidden="true" />
        <span>Opaque access token — verified via LumoAuth introspection or /userinfo.</span>
      </div>
    );
  }

  const { header, payload } = decoded;
  const exp = typeof payload.exp === 'number' ? payload.exp : null;
  const remaining = exp !== null && now !== null ? exp - now : null;
  const expired = remaining !== null && remaining <= 0;

  return (
    <section className="sn-token" aria-label="Decoded JWT">
      <header className="sn-token-head">
        <strong>Decoded JWT</strong>
        <div className="sn-token-badges">
          {Boolean(header.alg) && <span className="sn-pill sn-mono">{String(header.alg)}</span>}
          {Boolean(header.typ) && <span className="sn-pill sn-mono">{String(header.typ)}</span>}
          <span className="sn-pill">
            <ShieldQuestion size={11} aria-hidden="true" />
            Decoded locally
          </span>
        </div>
      </header>

      <dl className="sn-token-claims">
        {CLAIM_META.filter((c) => payload[c.key] !== undefined).map((c) => (
          <div key={c.key} className="sn-token-row">
            <dt>
              <span>{c.label}</span>
              <code className="sn-muted">{c.key}</code>
            </dt>
            <dd>
              <div
                className={`sn-mono sn-break ${c.key === 'exp' && expired ? 'sn-text-danger' : ''}`}
                suppressHydrationWarning
              >
                {c.format ? c.format(payload[c.key]) : String(payload[c.key])}
              </div>
              <p className="sn-muted sn-small">{c.hint}</p>
            </dd>
          </div>
        ))}
      </dl>

      <div className="sn-token-exp">
        <Clock size={12} aria-hidden="true" />
        {exp === null ? (
          <span>No exp claim.</span>
        ) : remaining === null ? (
          <span>Checking expiry...</span>
        ) : expired ? (
          <span className="sn-text-danger">Expired</span>
        ) : (
          <span>
            Valid for {remaining >= 3600 ? `${Math.floor(remaining / 3600)}h ` : ''}
            {Math.floor((remaining % 3600) / 60)}m {remaining % 60}s
          </span>
        )}
      </div>

      <button
        type="button"
        className="sn-token-raw-toggle"
        aria-expanded={showRaw}
        onClick={() => setShowRaw((prev) => !prev)}
      >
        <ChevronRight size={13} className={showRaw ? 'sn-rot-90' : ''} aria-hidden="true" />
        Header and payload JSON
      </button>

      {showRaw && (
        <pre className="sn-code-pre">{JSON.stringify({ header, payload }, null, 2)}</pre>
      )}
    </section>
  );
}

const STATE_ICON = {
  pending: { Icon: CircleDashed, cls: 'sn-step-pending' },
  active: { Icon: Loader2, cls: 'sn-step-active' },
  done: { Icon: Check, cls: 'sn-step-done' },
  failed: { Icon: X, cls: 'sn-step-failed' },
} as const;

export function HowThisWorks({
  steps,
  title = 'How this works',
  defaultOpen = true,
  onClear,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [shownTokenStepId, setShownTokenStepId] = React.useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="sn-btn sn-btn-outline" onClick={() => setOpen(true)}>
        <PanelRightOpen size={15} aria-hidden="true" />
        {title} ({steps.length})
      </button>
    );
  }

  return (
    <aside className="sn-htw" aria-label={title}>
      <header className="sn-htw-head">
        <div>
          <h2>{title}</h2>
          <p className="sn-muted sn-small">Live LumoAuth calls, decoded tokens, and docs.</p>
        </div>
        <div className="sn-htw-actions">
          {onClear && steps.length > 0 && (
            <button
              type="button"
              className="sn-icon-btn"
              aria-label="Clear trace steps"
              onClick={onClear}
              title="Clear steps"
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="sn-icon-btn"
            aria-label="Hide the panel"
            onClick={() => setOpen(false)}
          >
            <PanelRightClose size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {steps.length === 0 ? (
        <p className="sn-htw-empty sn-muted sn-small">
          Add an item to your basket and check out with your email address to watch live LumoAuth
          requests, HTTP statuses, decoded JWT claims, and docs links appear here.
        </p>
      ) : (
        <ol className="sn-htw-list">
          {steps.map((step, index) => {
            const { Icon, cls } = STATE_ICON[step.state];
            const expanded = shownTokenStepId === step.id;
            return (
              <li
                key={`${step.id}-${index}`}
                className={`sn-htw-item ${step.state === 'pending' ? 'is-pending' : ''}`}
              >
                <div className="sn-htw-row">
                  <span className={`sn-htw-icon ${cls}`} aria-hidden="true">
                    <Icon size={14} className={step.state === 'active' ? 'sn-spin' : ''} />
                  </span>
                  <div className="sn-htw-body">
                    <p className="sn-htw-title">
                      <span className="sn-muted">{index + 1}.</span> {step.title}
                    </p>
                    {step.request && (
                      <p className="sn-htw-req sn-mono">
                        <span className="sn-pill">{step.request.method}</span>
                        <span className="sn-break sn-muted">{step.request.url}</span>
                        {step.status !== undefined && (
                          <span className={step.status >= 400 ? 'sn-text-danger' : 'sn-text-ok'}>
                            {step.status}
                          </span>
                        )}
                      </p>
                    )}
                    {step.note && <p className="sn-muted sn-small">{step.note}</p>}
                    {step.error && <p className="sn-text-danger sn-small">{step.error}</p>}
                    <div className="sn-htw-links">
                      {step.token && (
                        <button
                          type="button"
                          className="sn-link-inline"
                          aria-expanded={expanded}
                          onClick={() => setShownTokenStepId(expanded ? null : step.id)}
                        >
                          {expanded ? 'Hide the token' : 'Show the token'}
                        </button>
                      )}
                      {step.docsHref && (
                        <a
                          href={step.docsHref}
                          target="_blank"
                          rel="noreferrer"
                          className="sn-link-inline sn-muted"
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          Docs
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                {expanded && step.token && <TokenInspector token={step.token} />}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
