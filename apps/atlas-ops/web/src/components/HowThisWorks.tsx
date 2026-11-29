import { useState } from 'react';
import { BookOpen, Check, CircleDashed, Loader2, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import { TokenInspector } from './TokenInspector';

export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  token?: string;
  docsHref?: string;
}

interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  defaultOpen?: boolean;
}

export function HowThisWorks({ steps, title = 'How this works', defaultOpen = true }: HowThisWorksProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
        <PanelRightOpen size={15} aria-hidden="true" />
        {title}
      </button>
    );
  }

  return (
    <aside className="htw-panel" aria-label={title}>
      <div className="htw-header">
        <strong style={{ fontSize: '0.95rem' }}>{title}</strong>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setOpen(false)}
          aria-label="Hide the panel"
        >
          <PanelRightClose size={15} aria-hidden="true" />
        </button>
      </div>

      <ol className="htw-list">
        {steps.map((step, idx) => {
          const isExpanded = expandedId === step.id;
          return (
            <li key={step.id} className="htw-item" style={{ opacity: step.state === 'pending' ? 0.65 : 1 }}>
              <div style={{ display: 'flex', gap: '0.55rem', alignItems: 'flex-start' }}>
                <span style={{ marginTop: 2 }}>
                  {step.state === 'done' && <Check size={15} color="#15803d" aria-hidden="true" />}
                  {step.state === 'failed' && <X size={15} color="#b91c1c" aria-hidden="true" />}
                  {step.state === 'active' && <Loader2 size={15} aria-hidden="true" />}
                  {step.state === 'pending' && <CircleDashed size={15} color="#6b7280" aria-hidden="true" />}
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>
                    <span className="muted" style={{ marginRight: 6 }}>
                      {idx + 1}.
                    </span>
                    {step.title}
                  </div>
                  {step.request && (
                    <div className="htw-req">
                      <span className="badge badge-neutral">{step.request.method}</span>
                      <span style={{ wordBreak: 'break-all', color: 'var(--muted)' }}>{step.request.url}</span>
                      {step.status !== undefined && (
                        <span style={{ color: step.status >= 400 ? 'var(--danger)' : 'var(--ok)', fontWeight: 600 }}>
                          {step.status}
                        </span>
                      )}
                    </div>
                  )}
                  {step.note && (
                    <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                      {step.note}
                    </p>
                  )}
                  {step.error && (
                    <p style={{ margin: '0.25rem 0 0', color: 'var(--danger)', fontSize: '0.82rem' }}>{step.error}</p>
                  )}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', marginTop: '0.4rem' }}>
                    {step.token && (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : step.id)}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          color: 'var(--accent)',
                          textDecoration: 'underline',
                          cursor: 'pointer',
                          fontSize: '0.78rem',
                        }}
                      >
                        {isExpanded ? 'Hide decoded token' : 'Show decoded token'}
                      </button>
                    )}
                    {step.docsHref && (
                      <a
                        href={step.docsHref}
                        target="_blank"
                        rel="noreferrer"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.78rem' }}
                      >
                        <BookOpen size={13} aria-hidden="true" />
                        Docs
                      </a>
                    )}
                  </div>

                  {isExpanded && step.token && <TokenInspector token={step.token} />}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
