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
import type { DecodedToken } from '@/lib/claims';
import { TokenInspector } from './token-inspector';

export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  claims?: DecodedToken;
  docsHref?: string;
}

export interface HowThisWorksProps {
  steps: FlowStep[];
  title?: string;
  traceId?: string | null;
  defaultOpen?: boolean;
}

const STATE_ICON = {
  pending: { Icon: CircleDashed, cls: 'hd-step-pending' },
  active: { Icon: Loader2, cls: 'hd-step-active' },
  done: { Icon: Check, cls: 'hd-step-done' },
  failed: { Icon: X, cls: 'hd-step-failed' },
} as const;

export function HowThisWorks({
  steps,
  title = 'How this works',
  traceId,
  defaultOpen = true,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [shown, setShown] = React.useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="hd-btn hd-btn-outline" onClick={() => setOpen(true)}>
        <PanelRightOpen size={15} aria-hidden="true" />
        {title} ({steps.length})
      </button>
    );
  }

  return (
    <aside className="hd-htw" aria-label={title}>
      <header className="hd-htw-head">
        <div>
          <h2>{title}</h2>
          {traceId && (
            <p className="hd-muted hd-small hd-mono">
              Trace ID: {traceId}
            </p>
          )}
        </div>
        <button
          type="button"
          className="hd-icon-btn"
          aria-label="Hide the panel"
          onClick={() => setOpen(false)}
        >
          <PanelRightClose size={16} aria-hidden="true" />
        </button>
      </header>

      {steps.length === 0 ? (
        <p className="hd-htw-empty hd-muted">
          Run any action in Havendesk to see the live LumoAuth requests, HTTP statuses,
          decoded JWT claims, and docs references here.
        </p>
      ) : (
        <ol className="hd-htw-list">
          {steps.map((step, index) => {
            const { Icon, cls } = STATE_ICON[step.state];
            const expanded = shown === step.id;
            return (
              <li
                key={`${step.id}-${index}`}
                className={`hd-htw-item ${step.state === 'pending' ? 'is-pending' : ''}`}
              >
                <div className="hd-htw-row">
                  <span className={`hd-htw-icon ${cls}`} aria-hidden="true">
                    <Icon size={15} className={step.state === 'active' ? 'hd-spin' : ''} />
                  </span>
                  <div className="hd-htw-body">
                    <p className="hd-htw-title">
                      <span className="hd-muted">{index + 1}.</span> {step.title}
                    </p>
                    {step.request && (
                      <p className="hd-htw-req hd-mono">
                        <span className="hd-pill">{step.request.method}</span>
                        <span className="hd-break hd-muted">{step.request.url}</span>
                        {step.status !== undefined && (
                          <span className={step.status >= 400 ? 'hd-text-danger' : 'hd-text-ok'}>
                            {step.status}
                          </span>
                        )}
                      </p>
                    )}
                    {step.note && <p className="hd-muted hd-small">{step.note}</p>}
                    {step.error && <p className="hd-text-danger hd-small">{step.error}</p>}
                    <div className="hd-htw-links">
                      {step.claims && (
                        <button
                          type="button"
                          className="hd-link-inline"
                          aria-expanded={expanded}
                          onClick={() => setShown(expanded ? null : step.id)}
                        >
                          {expanded ? 'Hide the claims' : 'Show the claims'}
                        </button>
                      )}
                      {step.docsHref && (
                        <a
                          href={step.docsHref}
                          target="_blank"
                          rel="noreferrer"
                          className="hd-link-inline hd-muted"
                        >
                          <BookOpen size={13} aria-hidden="true" />
                          Docs
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                {expanded && step.claims && <TokenInspector decoded={step.claims} />}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
