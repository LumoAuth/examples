'use client';

import * as React from 'react';
import {
  BookOpen,
  Check,
  CircleDashed,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  X,
} from 'lucide-react';
import { TokenInspector } from './token-inspector';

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

export interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  defaultOpen?: boolean;
}

const STATE_ICON = {
  pending: { Icon: CircleDashed, cls: 'cg-step-pending' },
  active: { Icon: Loader2, cls: 'cg-step-active' },
  done: { Icon: Check, cls: 'cg-step-done' },
  failed: { Icon: X, cls: 'cg-step-failed' },
} as const;

export function HowThisWorks({
  steps,
  title = 'How this works',
  defaultOpen = true,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [shown, setShown] = React.useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="cg-btn cg-btn-outline" onClick={() => setOpen(true)}>
        <PanelRightOpen size={15} aria-hidden="true" />
        {title} ({steps.length})
      </button>
    );
  }

  return (
    <aside className="cg-htw" aria-label={title}>
      <header className="cg-htw-head">
        <div>
          <h2>{title}</h2>
          <p className="cg-muted cg-small">Live LumoAuth calls, tokens, and docs</p>
        </div>
        <button
          type="button"
          className="cg-icon-btn"
          aria-label="Hide the panel"
          onClick={() => setOpen(false)}
        >
          <PanelRightClose size={16} aria-hidden="true" />
        </button>
      </header>

      {steps.length === 0 ? (
        <p className="cg-htw-empty cg-muted">
          Send a message to Concierge to watch RFC 8693 token exchange, CIMD identity, Token Vault
          fetches, push approvals, and budget updates appear step by step.
        </p>
      ) : (
        <ol className="cg-htw-list">
          {steps.map((step, index) => {
            const { Icon, cls } = STATE_ICON[step.state];
            const expanded = shown === step.id;
            return (
              <li
                key={`${step.id}-${index}`}
                className={`cg-htw-item ${step.state === 'pending' ? 'is-pending' : ''}`}
              >
                <div className="cg-htw-row">
                  <span className={`cg-htw-icon ${cls}`} aria-hidden="true">
                    <Icon size={15} className={step.state === 'active' ? 'cg-spin' : ''} />
                  </span>
                  <div className="cg-htw-body">
                    <p className="cg-htw-title">
                      <span className="cg-muted">{index + 1}.</span> {step.title}
                    </p>
                    {step.request && (
                      <p className="cg-htw-req cg-mono">
                        <span className="cg-pill">{step.request.method}</span>
                        <span className="cg-break cg-muted">{step.request.url}</span>
                        {step.status !== undefined && (
                          <span className={step.status >= 400 ? 'cg-text-danger' : 'cg-text-ok'}>
                            {step.status}
                          </span>
                        )}
                      </p>
                    )}
                    {step.note && <p className="cg-muted cg-small">{step.note}</p>}
                    {step.error && <p className="cg-text-danger cg-small">{step.error}</p>}
                    <div className="cg-htw-links">
                      {step.token && (
                        <button
                          type="button"
                          className="cg-link-inline"
                          aria-expanded={expanded}
                          onClick={() => setShown(expanded ? null : step.id)}
                        >
                          {expanded ? 'Hide the token' : 'Show the token'}
                        </button>
                      )}
                      {step.docsHref && (
                        <a
                          href={step.docsHref}
                          target="_blank"
                          rel="noreferrer"
                          className="cg-link-inline cg-muted"
                        >
                          <BookOpen size={13} aria-hidden="true" />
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
