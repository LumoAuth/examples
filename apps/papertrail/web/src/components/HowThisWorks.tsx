import * as React from 'react';
import {
  BookOpen,
  Check,
  CircleDashed,
  KeyRound,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  X,
} from 'lucide-react';
import type { FlowStep } from '../lib/api';
import { decodeJwt } from '../lib/jwt';

export interface HowThisWorksProps {
  steps: FlowStep[];
  accessToken?: string | null;
  title?: string;
  defaultOpen?: boolean;
  onClear?: () => void;
}

const STATE_META = {
  pending: { icon: CircleDashed, color: '#64748b' },
  active: { icon: Loader2, color: '#0f62fe' },
  done: { icon: Check, color: '#047857' },
  failed: { icon: X, color: '#b91c1c' },
} as const;

const CLAIM_DESCRIPTIONS: Record<string, string> = {
  iss: 'LumoAuth organization issuer checked against JWKS by FastAPI.',
  sub: 'Subject UUID passed as user:<sub> in Zanzibar and AuthZEN checks.',
  aud: 'Intended API audience verified locally by lumoauth.fastapi.',
  client_id: 'Public Papertrail Web application that initiated PKCE sign-in.',
  scope: 'Granted OAuth scopes.',
  email: 'Signed-in person email address.',
  iat: 'Unix timestamp when LumoAuth signed this access token.',
  exp: 'Expiry time enforced by AccessTokenVerifier.',
};

function DecodedTokenCard({ token }: { token: string }) {
  const decoded = React.useMemo(() => decodeJwt(token), [token]);
  const [showRawJson, setShowRawJson] = React.useState(false);

  if (!decoded) {
    return (
      <div className="callout">
        This session token is opaque (not a JWT). Set <code>accessTokenFormat: "jwt"</code> on the
        Papertrail Web client via <code>npm run seed</code> so FastAPI can verify it locally via
        JWKS.
      </div>
    );
  }

  const headerEntries = Object.entries(decoded.header);
  const payloadEntries = Object.entries(decoded.payload);

  return (
    <div
      className="callout"
      style={{ display: 'grid', gap: '0.55rem', background: '#f8fafc', fontSize: '0.78rem' }}
    >
      <div className="row-between">
        <strong>Decoded Access Token (Header + Payload)</strong>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => setShowRawJson((v) => !v)}
        >
          {showRawJson ? 'Table view' : 'Raw JSON'}
        </button>
      </div>
      <span className="muted" style={{ fontSize: '0.75rem' }}>
        Decoded locally for inspection. Signature verification runs on FastAPI via organization
        JWKS. Raw bearer string is never logged.
      </span>

      {showRawJson ? (
        <pre>{JSON.stringify(decoded, null, 2)}</pre>
      ) : (
        <div className="stack-sm">
          <div className="row-wrap">
            {headerEntries.map(([k, v]) => (
              <span key={k} className="badge">
                {k}: {String(v)}
              </span>
            ))}
          </div>
          <div style={{ display: 'grid', gap: '0.35rem' }}>
            {payloadEntries.map(([key, value]) => {
              const rendered =
                key === 'iat' || key === 'exp'
                  ? typeof value === 'number'
                    ? `${value} (${new Date(value * 1000).toLocaleTimeString()})`
                    : String(value)
                  : typeof value === 'object' && value !== null
                    ? JSON.stringify(value)
                    : String(value);
              return (
                <div
                  key={key}
                  style={{
                    padding: '0.32rem 0.45rem',
                    borderRadius: 6,
                    background: '#fff',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="row-between">
                    <code>{key}</code>
                    <span style={{ fontFamily: 'var(--mono)', wordBreak: 'break-all' }}>
                      {rendered}
                    </span>
                  </div>
                  {CLAIM_DESCRIPTIONS[key] && (
                    <div className="muted" style={{ fontSize: '0.72rem', marginTop: 2 }}>
                      {CLAIM_DESCRIPTIONS[key]}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Interactive "How this works" panel modeled on LumoAuth's registry component.
 * Displays live HTTP requests, status codes, decoded JWT header/payload, and
 * links to the exact LumoAuth documentation pages.
 */
export function HowThisWorks({
  steps,
  accessToken,
  title = 'How this works',
  defaultOpen = true,
  onClear,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [showToken, setShowToken] = React.useState(false);
  const [expandedPayloadId, setExpandedPayloadId] = React.useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
        <PanelRightOpen size={15} aria-hidden="true" />
        {title} ({steps.length})
      </button>
    );
  }

  return (
    <aside className="card" aria-label={title}>
      <header className="card-header">
        <div className="row-wrap">
          <h2 style={{ margin: 0, fontSize: '0.94rem' }}>{title}</h2>
          <span className="badge">{steps.length}</span>
        </div>
        <div className="row-wrap">
          {accessToken && (
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={showToken}
              onClick={() => setShowToken((v) => !v)}
            >
              <KeyRound size={13} aria-hidden="true" />
              {showToken ? 'Hide token' : 'Inspect JWT'}
            </button>
          )}
          {steps.length > 0 && onClear && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={onClear}>
              Clear
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setOpen(false)}
            aria-label="Hide the panel"
          >
            <PanelRightClose size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {showToken && accessToken && (
        <div style={{ padding: '0.75rem 1rem', borderBottom: '1px solid var(--border)' }}>
          <DecodedTokenCard token={accessToken} />
        </div>
      )}

      {steps.length === 0 ? (
        <div className="card-body muted" style={{ fontSize: '0.84rem' }}>
          Open a document, edit it, or replay a check in the Relationship Panel to watch live
          Zanzibar, AuthZEN, and RBAC requests appear here.
        </div>
      ) : (
        <ol className="htw-list">
          {steps.map((step, index) => {
            const { icon: Icon, color } = STATE_META[step.state];
            const showPayload = expandedPayloadId === step.id;
            return (
              <li key={step.id} className="htw-item">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem' }}>
                  <span style={{ color, marginTop: 2, flexShrink: 0 }}>
                    <Icon size={15} aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0, flex: 1, display: 'grid', gap: '0.28rem' }}>
                    <div style={{ fontWeight: 600 }}>
                      <span className="muted" style={{ marginRight: 6 }}>
                        {index + 1}.
                      </span>
                      {step.title}
                    </div>

                    {step.request && (
                      <div className="row-wrap" style={{ fontFamily: 'var(--mono)', fontSize: '0.74rem' }}>
                        <span className="badge">{step.request.method}</span>
                        <span className="muted" style={{ wordBreak: 'break-all' }}>
                          {step.request.url}
                        </span>
                        {step.status !== undefined && (
                          <span
                            className={`badge ${step.status >= 400 ? 'badge-err' : 'badge-ok'}`}
                          >
                            {step.status}
                          </span>
                        )}
                        {step.elapsedMs !== undefined && (
                          <span className="muted">{step.elapsedMs}ms</span>
                        )}
                      </div>
                    )}

                    {step.note && (
                      <p className="muted" style={{ margin: 0, fontSize: '0.8rem' }}>
                        {step.note}
                      </p>
                    )}

                    {step.error && (
                      <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--err-fg)' }}>
                        {step.error}
                      </p>
                    )}

                    <div className="row-wrap" style={{ marginTop: 2 }}>
                      {step.payload && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: '0.12rem 0.4rem', fontSize: '0.75rem' }}
                          onClick={() => setExpandedPayloadId(showPayload ? null : step.id)}
                        >
                          {showPayload ? 'Hide details' : 'Show details'}
                        </button>
                      )}
                      {step.docsHref && (
                        <a
                          href={step.docsHref}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: '0.75rem',
                          }}
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          Docs
                        </a>
                      )}
                    </div>

                    {showPayload && step.payload && (
                      <pre>{JSON.stringify(step.payload, null, 2)}</pre>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
