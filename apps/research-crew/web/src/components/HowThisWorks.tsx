import {
  BookOpen,
  Check,
  ChevronRight,
  CircleDashed,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  ShieldCheck,
  ShieldQuestion,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { FlowStep, TokenSummary } from '../types';

interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  defaultOpen?: boolean;
}

const CLAIM_DESCRIPTIONS: Array<{
  key: string;
  label: string;
  note: string;
  format?: (val: unknown) => string;
}> = [
  { key: 'iss', label: 'Issuer', note: 'The LumoAuth organization that signed the token.' },
  { key: 'sub', label: 'Subject', note: 'The analyst on whose behalf the crew acts.' },
  {
    key: 'act',
    label: 'Actor chain',
    note: 'Outermost actor made the request; nested actors delegated work down.',
    format: (v) => {
      const chain: string[] = [];
      let cur = v as Record<string, unknown> | undefined;
      while (cur && typeof cur === 'object') {
        if (typeof cur.sub === 'string') chain.push(cur.sub);
        cur = cur.act as Record<string, unknown> | undefined;
      }
      return chain.join(' <- ');
    },
  },
  {
    key: 'aud',
    label: 'Audience',
    note: 'Resource indicator (RFC 8707) or transaction trust domain.',
    format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)),
  },
  { key: 'scope', label: 'Scopes', note: 'Narrowed scopes granted for this step.' },
  { key: 'txn', label: 'Txn ID', note: 'Unique transaction identifier across internal hops.' },
  { key: 'purp', label: 'Purpose', note: 'Declared purpose of the short-lived transaction token.' },
  {
    key: 'azd',
    label: 'Authz detail',
    note: 'Narrowed authorization context carried inside the transaction token.',
    format: (v) => JSON.stringify(v),
  },
  {
    key: 'exp',
    label: 'Expires',
    note: 'Token is rejected after this timestamp.',
    format: (v) => (typeof v === 'number' ? new Date(v * 1000).toLocaleTimeString() : String(v)),
  },
];

function DecodedTokenCard({ summary }: { summary: TokenSummary }) {
  const [showRaw, setShowRaw] = useState(false);
  const { header, payload, verified, title } = summary;
  const typ = typeof header.typ === 'string' ? header.typ : undefined;

  return (
    <div className="htw-token">
      <div className="htw-token-head">
        <strong style={{ fontSize: '0.78rem' }}>{title}</strong>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {typ && <span className="badge">{typ}</span>}
          {Boolean(payload.act) && <span className="badge">Delegated</span>}
          <span className={`badge ${verified ? 'badge--ok' : ''}`}>
            {verified ? (
              <>
                <ShieldCheck size={12} aria-hidden="true" /> Verified by JWKS
              </>
            ) : (
              <>
                <ShieldQuestion size={12} aria-hidden="true" /> Decoded claims
              </>
            )}
          </span>
        </div>
      </div>

      <dl className="htw-claims">
        {CLAIM_DESCRIPTIONS.filter((c) => payload[c.key] !== undefined).map((claim) => (
          <div key={claim.key} className="htw-claim-row">
            <dt style={{ fontWeight: 600 }}>
              {claim.label}
              <div className="mono muted">{claim.key}</div>
            </dt>
            <dd style={{ margin: 0, minWidth: 0 }}>
              <div className="mono" style={{ wordBreak: 'break-word' }}>
                {claim.format ? claim.format(payload[claim.key]) : String(payload[claim.key])}
              </div>
              <div className="muted" style={{ fontSize: '0.74rem' }}>
                {claim.note}
              </div>
            </dd>
          </div>
        ))}
      </dl>

      <div style={{ padding: '6px 10px', borderTop: '1px solid #e2e8f0' }}>
        <button type="button" className="link-btn" onClick={() => setShowRaw((prev) => !prev)}>
          <ChevronRight
            size={12}
            style={{
              verticalAlign: 'middle',
              transform: showRaw ? 'rotate(90deg)' : 'none',
              transition: 'transform 0.15s',
            }}
          />{' '}
          {showRaw ? 'Hide header and full payload' : 'Header and every claim'}
        </button>
      </div>
      {showRaw && (
        <pre className="htw-pre">{JSON.stringify({ header, payload }, null, 2)}</pre>
      )}
    </div>
  );
}

export function HowThisWorks({
  steps,
  title = 'How this works',
  defaultOpen = true,
}: HowThisWorksProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [expandedTokenId, setExpandedTokenId] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        <PanelRightOpen size={15} aria-hidden="true" />
        {title} ({steps.length})
      </button>
    );
  }

  return (
    <aside className="card" aria-label={title}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <h2 style={{ margin: 0 }}>{title}</h2>
        <button
          type="button"
          className="btn"
          style={{ padding: '4px 8px' }}
          onClick={() => setOpen(false)}
          aria-label="Hide panel"
        >
          <PanelRightClose size={15} aria-hidden="true" />
        </button>
      </div>
      <p className="muted" style={{ margin: '0 0 10px' }}>
        Every LumoAuth call, HTTP status, decoded token header/payload, and documentation reference
        from the live run.
      </p>

      {steps.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Click <strong>Request market report</strong> or <strong>Ask Writer to read document</strong>{' '}
          to watch every token exchange, A2A card check, and verification step here.
        </p>
      ) : (
        <ol className="htw-list">
          {steps.map((step, index) => {
            const expanded = expandedTokenId === step.id;
            return (
              <li key={step.id} className="htw-step">
                <div className="htw-step-row">
                  <span style={{ marginTop: 2, flexShrink: 0 }}>
                    {step.state === 'done' && <Check size={16} color="#047857" />}
                    {step.state === 'failed' && <X size={16} color="#b91c1c" />}
                    {step.state === 'active' && <Loader2 size={16} />}
                    {step.state === 'pending' && <CircleDashed size={16} color="#64748b" />}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 500, fontSize: '0.88rem' }}>
                      <span className="muted" style={{ marginRight: 6 }}>
                        {index + 1}.
                      </span>
                      {step.title}
                    </div>
                    {step.request && (
                      <div className="badge-row" style={{ alignItems: 'center' }}>
                        <span className="badge">{step.request.method}</span>
                        <span className="mono muted" style={{ wordBreak: 'break-all' }}>
                          {step.request.url}
                        </span>
                        {step.status !== undefined && (
                          <span
                            className={`badge ${step.status >= 400 ? 'badge--err' : 'badge--ok'}`}
                          >
                            {step.status}
                          </span>
                        )}
                      </div>
                    )}
                    {step.note && (
                      <p className="muted" style={{ margin: '4px 0 0' }}>
                        {step.note}
                      </p>
                    )}
                    {step.error && (
                      <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#b91c1c' }}>
                        {step.error}
                      </p>
                    )}
                    <div style={{ display: 'flex', gap: 14, marginTop: 6, flexWrap: 'wrap' }}>
                      {step.tokenClaims && (
                        <button
                          type="button"
                          className="link-btn"
                          aria-expanded={expanded}
                          onClick={() => setExpandedTokenId(expanded ? null : step.id)}
                        >
                          {expanded ? 'Hide decoded token' : 'Inspect decoded token'}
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
                            fontSize: '0.78rem',
                          }}
                        >
                          <BookOpen size={13} aria-hidden="true" />
                          Docs
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                {expanded && step.tokenClaims && <DecodedTokenCard summary={step.tokenClaims} />}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
