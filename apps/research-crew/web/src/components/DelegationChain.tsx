import {
  ArrowDown,
  Bot,
  CheckCircle2,
  Copy,
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import type { ChainEvent } from '../types';

interface DelegationChainProps {
  event: ChainEvent;
  auditLogsUrl: string;
  maxDepth?: number;
}

export function DelegationChain({ event, auditLogsUrl, maxDepth = 5 }: DelegationChainProps) {
  const [copiedTrace, setCopiedTrace] = useState(false);

  const copyTrace = async () => {
    if (!event.traceId) return;
    try {
      await navigator.clipboard.writeText(event.traceId);
      setCopiedTrace(true);
      setTimeout(() => setCopiedTrace(false), 1800);
    } catch {
      // Clipboard may be unavailable outside secure origins.
    }
  };

  return (
    <div className="card">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 12,
        }}
      >
        <h2 style={{ margin: 0 }}>
          {event.allowed ? (
            <ShieldCheck size={18} color="#047857" aria-hidden="true" />
          ) : (
            <ShieldAlert size={18} color="#b91c1c" aria-hidden="true" />
          )}
          Delegation chain
        </h2>
        <span className={`badge ${event.allowed ? 'badge--ok' : 'badge--err'}`}>
          {event.method} {event.path} · {event.status}
        </span>
      </div>

      {event.traceId && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            marginBottom: 14,
            padding: '8px 10px',
            borderRadius: 8,
            background: '#f1f5f9',
            fontSize: '0.8rem',
          }}
        >
          <span className="muted">W3C trace ID:</span>
          <code className="mono">{event.traceId}</code>
          <button type="button" className="link-btn" onClick={copyTrace}>
            <Copy size={12} style={{ verticalAlign: 'middle' }} />{' '}
            {copiedTrace ? 'Copied' : 'Copy'}
          </button>
          <a
            href={`${auditLogsUrl}?search=${event.traceId}`}
            target="_blank"
            rel="noreferrer"
            style={{ marginLeft: 'auto', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            Open in Audit logs <ExternalLink size={12} aria-hidden="true" />
          </a>
          <a
            href={`http://localhost:16686/trace/${event.traceId}`}
            target="_blank"
            rel="noreferrer"
            style={{ fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            Open in Jaeger <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      )}

      <ol className="chain-list" aria-label="Verified RFC 8693 actor chain">
        <li className="chain-node">
          <span className="chain-icon">
            <UserRound size={16} aria-hidden="true" />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600 }}>{event.subjectLabel || event.subject}</div>
            <div className="mono muted">sub: {event.subject}</div>
            <div className="muted">
              {event.actors.length === 0
                ? 'Called the service directly without an agent.'
                : 'Original analyst who consented to the research scopes.'}
            </div>
          </div>
        </li>

        {event.actors.map((actor, index) => {
          const previousScopes = index > 0 ? event.actors[index - 1].scopes : undefined;
          const dropped =
            previousScopes && actor.scopes
              ? previousScopes.filter((s) => !actor.scopes!.includes(s))
              : [];
          const isLast = index === event.actors.length - 1;

          return (
            <div key={`${actor.id}-${index}`}>
              <div className="chain-arrow" aria-hidden="true">
                <ArrowDown size={15} />
                <span>
                  {index === 0
                    ? 'RFC 8693 token exchange (act depth 1)'
                    : `Sub-agent narrowed delegation (act depth ${index + 1})`}
                </span>
              </div>
              <li className="chain-node">
                <span className="chain-icon">
                  <Bot size={16} aria-hidden="true" />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong>{actor.label}</strong>
                    <span className="badge">{actor.role}</span>
                  </div>
                  <div className="mono muted">{actor.id}</div>
                  {actor.note && <div className="muted">{actor.note}</div>}
                  {actor.scopes && actor.scopes.length > 0 && (
                    <div className="badge-row">
                      {actor.scopes.map((scope) => (
                        <span
                          key={scope}
                          className={`badge ${
                            event.requiredScope === scope ? 'badge--ok' : ''
                          }`}
                        >
                          {scope}
                        </span>
                      ))}
                    </div>
                  )}
                  {dropped.length > 0 && (
                    <div className="muted" style={{ marginTop: 4 }}>
                      Narrower than the step before: dropped{' '}
                      <span className="mono">{dropped.join(', ')}</span>.
                    </div>
                  )}
                  {isLast && event.actors.length >= maxDepth && (
                    <div style={{ color: '#b45309', fontSize: '0.78rem', marginTop: 4 }}>
                      The chain reached the maximum length of {maxDepth} actors.
                    </div>
                  )}
                </div>
              </li>
            </div>
          );
        })}
      </ol>

      {!event.allowed && (
        <div className="denial-box" role="alert">
          <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            <XCircle size={16} aria-hidden="true" />
            Capability refusal ({event.requiredScope || 'access denied'})
          </div>
          <div style={{ marginTop: 4 }}>{event.reason || 'Request was refused.'}</div>
          {event.auditId && (
            <div className="mono" style={{ marginTop: 4 }}>
              audit_id: {event.auditId}
            </div>
          )}
        </div>
      )}

      {event.transactionHops && event.transactionHops.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h3>Internal service hops (RFC Transaction Token)</h3>
          <p className="muted" style={{ margin: '0 0 8px' }}>
            Internal services never receive the analyst&apos;s delegated access token. They verify a
            short-lived <code>txn_token+jwt</code> bound to one purpose and scope.
          </p>
          <div className="hops-grid">
            {event.transactionHops.map((hop, idx) => (
              <div key={`${hop.service}-${idx}`} className="hop-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {hop.verified ? (
                      <CheckCircle2 size={15} color="#047857" aria-hidden="true" />
                    ) : (
                      <XCircle size={15} color="#b91c1c" aria-hidden="true" />
                    )}
                    Hop {idx + 1}: {hop.service}
                  </strong>
                  <span className={`badge ${hop.verified ? 'badge--ok' : 'badge--warn'}`}>
                    {hop.verified ? `verified (${hop.expiresIn ?? 300}s TTL)` : 'not verified'}
                  </span>
                </div>
                {hop.verified ? (
                  <div className="mono muted">
                    txn={hop.txnId} · purp={hop.purpose} · azd.scope={hop.scope}
                    {hop.requestedBy ? ` · req_wl=${hop.requestedBy}` : ''}
                  </div>
                ) : (
                  <div className="muted">{hop.error}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
