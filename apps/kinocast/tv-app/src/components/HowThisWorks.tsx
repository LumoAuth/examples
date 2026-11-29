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
  idToken?: string | null;
  title?: string;
  defaultOpen?: boolean;
  onClear?: () => void;
}

const STATE_META = {
  pending: { icon: CircleDashed, color: '#94a3b8' },
  active: { icon: Loader2, color: '#38bdf8' },
  done: { icon: Check, color: '#34d399' },
  failed: { icon: X, color: '#f87171' },
} as const;

const CLAIM_NOTES: Record<string, string> = {
  iss: 'LumoAuth organization issuer verified against OIDC discovery.',
  sub: 'Viewer user ID checked as user:<sub> in Zanzibar household/profile checks.',
  aud: 'Intended audience or TV OAuth application client ID.',
  client_id: 'Public Kinocast Living Room TV application that requested the device grant.',
  azp: 'Authorized party (public TV client ID).',
  scope: 'OAuth scopes approved by the viewer on their phone.',
  email: 'Signed-in household account email address.',
  iat: 'Unix time when LumoAuth signed this token (used to reject pre-logout tokens).',
  exp: 'Expiry time — rotating refresh tokens keep the TV signed in past this timestamp.',
  at_hash: 'Access token hash bound into the OIDC ID token.',
};

function DecodedJwtCard({ label, token }: { label: string; token: string }) {
  const decoded = React.useMemo(() => decodeJwt(token), [token]);
  const [rawJson, setRawJson] = React.useState(false);

  if (!decoded) {
    return (
      <div className="callout" style={{ fontSize: '0.8rem' }}>
        {label} is opaque (not a JWT). Run <code>npm run seed</code> so the TV application uses{' '}
        <code>accessTokenFormat: &quot;jwt&quot;</code> for local JWKS verification.
      </div>
    );
  }

  return (
    <div className="callout stack-sm" style={{ fontSize: '0.78rem' }}>
      <div className="row-between">
        <strong>{label}</strong>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRawJson((v) => !v)}>
          {rawJson ? 'Claim view' : 'Raw JSON'}
        </button>
      </div>
      <span className="muted" style={{ fontSize: '0.74rem' }}>
        Decoded locally for inspection. Signature verification runs on the Express API via
        organization JWKS. Raw token strings are never logged.
      </span>

      {rawJson ? (
        <pre>{JSON.stringify(decoded, null, 2)}</pre>
      ) : (
        <div className="stack-sm">
          <div className="row-wrap">
            {Object.entries(decoded.header).map(([k, v]) => (
              <span key={k} className="badge">
                {k}: {String(v)}
              </span>
            ))}
          </div>
          <div style={{ display: 'grid', gap: '0.35rem' }}>
            {Object.entries(decoded.payload).map(([key, value]) => {
              const formatted =
                (key === 'iat' || key === 'exp') && typeof value === 'number'
                  ? `${value} (${new Date(value * 1000).toLocaleTimeString()})`
                  : typeof value === 'object' && value !== null
                    ? JSON.stringify(value)
                    : String(value);
              return (
                <div
                  key={key}
                  style={{
                    padding: '0.35rem 0.5rem',
                    borderRadius: 8,
                    background: 'rgba(4, 7, 14, 0.72)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="row-between">
                    <code>{key}</code>
                    <span style={{ fontFamily: 'var(--mono)', wordBreak: 'break-all' }}>
                      {formatted}
                    </span>
                  </div>
                  {CLAIM_NOTES[key] && (
                    <div className="muted" style={{ fontSize: '0.72rem', marginTop: 2 }}>
                      {CLAIM_NOTES[key]}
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
 * Displays live Device Flow, refresh rotation, Zanzibar ReBAC, and Back-Channel
 * Logout requests alongside decoded JWT claims and LumoAuth docs links.
 */
export function HowThisWorks({
  steps,
  accessToken,
  idToken,
  title = 'How this works',
  defaultOpen = true,
  onClear,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [inspectingToken, setInspectingToken] = React.useState<'none' | 'access' | 'id'>('none');
  const [expandedStepId, setExpandedStepId] = React.useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
        <PanelRightOpen size={15} aria-hidden="true" />
        {title} ({steps.length})
      </button>
    );
  }

  return (
    <aside className="card htw-aside" aria-label={title}>
      <header className="card-header">
        <div className="row-wrap">
          <h2 style={{ margin: 0, fontSize: '0.96rem' }}>{title}</h2>
          <span className="badge">{steps.length}</span>
        </div>
        <div className="row-wrap">
          {accessToken && (
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={inspectingToken === 'access'}
              onClick={() => setInspectingToken((v) => (v === 'access' ? 'none' : 'access'))}
            >
              <KeyRound size={13} aria-hidden="true" />
              {inspectingToken === 'access' ? 'Hide JWT' : 'Access JWT'}
            </button>
          )}
          {idToken && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-expanded={inspectingToken === 'id'}
              onClick={() => setInspectingToken((v) => (v === 'id' ? 'none' : 'id'))}
            >
              {inspectingToken === 'id' ? 'Hide ID' : 'ID JWT'}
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

      {inspectingToken === 'access' && accessToken && (
        <div style={{ padding: '0.85rem 1rem', borderBottom: '1px solid var(--border)' }}>
          <DecodedJwtCard label="Access Token (Header + Payload)" token={accessToken} />
        </div>
      )}

      {inspectingToken === 'id' && idToken && (
        <div style={{ padding: '0.85rem 1rem', borderBottom: '1px solid var(--border)' }}>
          <DecodedJwtCard label="OIDC ID Token (Header + Payload)" token={idToken} />
        </div>
      )}

      {steps.length === 0 ? (
        <div className="card-body muted" style={{ fontSize: '0.85rem' }}>
          Request a device code, approve it on your phone, switch household profiles, or remove a
          TV to inspect live LumoAuth requests and decoded tokens here.
        </div>
      ) : (
        <ol className="htw-list">
          {steps.map((step, index) => {
            const { icon: Icon, color } = STATE_META[step.state];
            const expanded = expandedStepId === step.id;
            return (
              <li key={step.id} className="htw-item">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
                  <span style={{ color, marginTop: 2, flexShrink: 0 }}>
                    <Icon size={15} aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0, flex: 1, display: 'grid', gap: '0.3rem' }}>
                    <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                      <span className="muted" style={{ marginRight: 6 }}>
                        {index + 1}.
                      </span>
                      {step.title}
                    </div>

                    {step.request && (
                      <div className="row-wrap" style={{ fontFamily: 'var(--mono)', fontSize: '0.73rem' }}>
                        <span className="badge">{step.request.method}</span>
                        <span className="muted" style={{ wordBreak: 'break-all' }}>
                          {step.request.url}
                        </span>
                        {step.status !== undefined && (
                          <span className={`badge ${step.status >= 400 ? 'badge-err' : 'badge-ok'}`}>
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
                      {(step.token || step.payload) && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: '0.15rem 0.45rem', fontSize: '0.75rem' }}
                          aria-expanded={expanded}
                          onClick={() => setExpandedStepId(expanded ? null : step.id)}
                        >
                          {expanded
                            ? step.token
                              ? 'Hide the token'
                              : 'Hide details'
                            : step.token
                              ? 'Show the token'
                              : 'Show details'}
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
                            fontSize: '0.76rem',
                          }}
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          Docs
                        </a>
                      )}
                    </div>

                    {expanded && step.token && (
                      <DecodedJwtCard label="Token returned by this step" token={step.token} />
                    )}
                    {expanded && !step.token && step.payload && (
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
