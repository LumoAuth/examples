'use client';

import * as React from 'react';
import type { FlowStep, WikiArticle, WikiCaller } from '@/app/api/ask/route';
import type { PublicConfigStatus } from '@/lib/config';
import { HowThisWorks } from '@/components/HowThisWorks';

interface ChatMessage {
  id: string;
  role: 'employee' | 'assistant' | 'error';
  text: string;
  hint?: string;
  articles?: WikiArticle[];
  caller?: WikiCaller | null;
}

interface ChatWorkspaceProps {
  employeeName: string;
  employeeEmail: string;
  config: PublicConfigStatus;
  initialSteps: FlowStep[];
}

const SUGGESTED_QUESTIONS = [
  'What did the wiki say about the travel policy?',
  'What are the endpoint security rules for laptops?',
  'When do expenses need manager or finance approval?',
  'What is the incident response SLA for Severity 1?',
];

export function ChatWorkspace({
  employeeName,
  employeeEmail,
  config,
  initialSteps,
}: ChatWorkspaceProps) {
  const [question, setQuestion] = React.useState(SUGGESTED_QUESTIONS[0]);
  const [busy, setBusy] = React.useState(false);
  const [steps, setSteps] = React.useState<FlowStep[]>(initialSteps);
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    setBusy(true);
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'employee', text: trimmed },
    ]);

    setSteps((prev) =>
      prev.map((step, index) =>
        index === 0 ? step : { ...step, state: 'active', status: undefined, error: undefined },
      ),
    );

    try {
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed }),
      });
      const data = (await response.json()) as {
        ok: boolean;
        answer?: string;
        error?: string;
        hint?: string;
        articles?: WikiArticle[];
        caller?: WikiCaller | null;
        steps?: FlowStep[];
      };

      if (Array.isArray(data.steps)) {
        setSteps(data.steps);
      }

      if (data.ok && data.answer) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.answer!,
            articles: data.articles,
            caller: data.caller,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'error',
            text: data.error || 'The Cross App Access request failed.',
            hint: data.hint,
          },
        ]);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'error',
          text: err instanceof Error ? err.message : 'Could not contact /api/ask.',
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div className="workspace-root">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">D</span>
          <div>
            <strong>Deskmate</strong>
            <span className="brand-sub">Northwind Labs Chat Assistant</span>
          </div>
        </div>

        <div className="topbar-meta">
          <span className="org-chip">Org A (IdP): <code>{config.idpOrgId}</code></span>
          <span className="org-chip">Org B (Wiki): <code>{config.wikiOrgId}</code></span>
          <span className="user-pill" title={employeeEmail}>
            {employeeName} ({employeeEmail})
          </span>
          <form method="post" action="/api/auth/logout">
            <button type="submit" className="btn btn-secondary">Sign out</button>
          </form>
        </div>
      </header>

      <div className="workspace-grid">
        <section className="card chat-column" aria-label="Deskmate chat">
          <div className="chat-banner">
            <div>
              <h1>Ask the Northwind Labs Wiki</h1>
              <p className="muted">
                Every question exchanges your Organization A ID token for an ID-JAG, redeems it at
                Organization B with no consent screen, and reads the FastAPI Wiki API.
              </p>
            </div>
            <div className="banner-links">
              <a
                href={config.idpDelegationUrl}
                target="_blank"
                rel="noreferrer"
                className="link-inline"
              >
                Org A policy ↗
              </a>
              <a
                href={config.idpAuditLogsUrl}
                target="_blank"
                rel="noreferrer"
                className="link-inline"
              >
                Org A audit logs ↗
              </a>
              <a
                href={config.wikiAuditLogsUrl}
                target="_blank"
                rel="noreferrer"
                className="link-inline"
              >
                Org B audit logs ↗
              </a>
            </div>
          </div>

          <div className="prompt-chips" role="group" aria-label="Sample questions">
            {SUGGESTED_QUESTIONS.map((sample) => (
              <button
                key={sample}
                type="button"
                className="chip-btn"
                disabled={busy}
                onClick={() => {
                  setQuestion(sample);
                  void submitQuestion(sample);
                }}
              >
                {sample}
              </button>
            ))}
          </div>

          <div className="chat-feed" aria-live="polite">
            {messages.length === 0 ? (
              <div className="empty-state">
                <p>
                  <strong>Ready to run Cross App Access.</strong> Ask a question below or pick one of
                  the sample prompts, then inspect both token exchanges in the{' '}
                  <strong>How this works</strong> panel.
                </p>
                <p className="muted">
                  To test policy enforcement, pause or delete the grant policy in{' '}
                  <a href={config.idpDelegationUrl} target="_blank" rel="noreferrer" className="link-inline">
                    Organization A → Cross-app access
                  </a>{' '}
                  and ask the same question again.
                </p>
              </div>
            ) : (
              messages.map((msg) => (
                <article key={msg.id} className={`msg msg-${msg.role}`}>
                  <div className="msg-label">
                    {msg.role === 'employee'
                      ? employeeName
                      : msg.role === 'assistant'
                        ? 'Deskmate'
                        : 'Could not answer'}
                  </div>
                  <div className="msg-text">{msg.text}</div>
                  {msg.hint && <p className="muted msg-hint">{msg.hint}</p>}

                  {msg.caller && (
                    <div className="caller-strip">
                      <span>Verified by Wiki API (Org B):</span>{' '}
                      <code>sub={msg.caller.sub}</code> ·{' '}
                      <code>scope={msg.caller.scopes.join(' ')}</code>
                      {msg.caller.act && typeof msg.caller.act.iss === 'string' && (
                        <>
                          {' '}
                          · <code>act.iss={msg.caller.act.iss}</code>
                        </>
                      )}
                    </div>
                  )}

                  {msg.articles && msg.articles.length > 0 && (
                    <details className="sources-box">
                      <summary>
                        Wiki source articles ({msg.articles.length})
                      </summary>
                      <div className="source-list">
                        {msg.articles.map((article) => (
                          <div key={article.slug} className="source-item">
                            <div className="source-head">
                              <strong>{article.title}</strong>
                              <span className="pill">{article.category}</span>
                            </div>
                            <p className="muted">{article.body}</p>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </article>
              ))
            )}
          </div>

          <form className="composer" onSubmit={handleSubmit}>
            <label htmlFor="question-input" className="sr-only">
              Ask Deskmate a question
            </label>
            <input
              id="question-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about Northwind Labs wiki policies…"
              disabled={busy}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !question.trim()}>
              {busy ? 'Exchanging tokens…' : 'Ask Deskmate'}
            </button>
          </form>
        </section>

        <HowThisWorks steps={steps} />
      </div>
    </div>
  );
}
