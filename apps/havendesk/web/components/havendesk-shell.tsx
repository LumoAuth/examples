'use client';

import * as React from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  CreditCard,
  Inbox,
  LogOut,
  OctagonX,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Ticket,
  Webhook,
  XCircle,
} from 'lucide-react';
import { UserButton } from '@lumoauth/react';
import { HowThisWorks, type FlowStep } from './how-this-works';
import type { InvoiceRecord, TicketRecord } from '@/lib/tickets';

export interface SignedInProfile {
  userId: string;
  email: string;
  name: string;
  roles: string[];
  accessTokenPreview?: string;
}

interface PendingApproval {
  request_id?: string;
  id?: string;
  agent_name?: string;
  agent_id?: string;
  justification?: string;
  risk_level?: string;
  status?: string;
  expires_at?: string;
  authorization_details?: {
    type?: string;
    actions?: string[];
    identifier?: string;
  };
}

interface AgentInfo {
  id: string;
  name: string;
  status: 'active' | 'suspended' | 'revoked' | string;
  capabilities: string[];
  canActOnBehalfOfUsers: boolean;
  suspendedAt: string | null;
  suspendedBy: string | null;
}

interface AuditEvent {
  id: number;
  createdAt: string;
  eventType?: string | null;
  action?: string | null;
  message?: string | null;
  actorName?: string | null;
  targetName?: string | null;
  status?: string | null;
  traceId?: string | null;
}

interface WebhookEvent {
  id: string;
  receivedAt: string;
  event: string;
  verified: boolean;
  summary: string;
}

interface PausedRefund {
  threadId: string;
  requestId: string;
  ticketId: string;
  invoiceId: string;
  amountUsd: number;
}

type TabKey = 'queue' | 'approvals' | 'lead';

export function HavendeskShell({
  profile,
  initialTickets,
  orgId,
  portalUrl,
  initialSteps,
}: {
  profile: SignedInProfile;
  initialTickets: TicketRecord[];
  orgId: string;
  portalUrl: string;
  initialSteps: FlowStep[];
}) {
  const [tab, setTab] = React.useState<TabKey>('queue');
  const [tickets, setTickets] = React.useState<TicketRecord[]>(initialTickets);
  const [selectedId, setSelectedId] = React.useState<string>(initialTickets[0]?.id ?? 'HD-1042');
  const [invoices, setInvoices] = React.useState<InvoiceRecord[]>([]);
  const [draftText, setDraftText] = React.useState<string>('');
  const [havenEnabled, setHavenEnabled] = React.useState<boolean>(true);
  const [usePush, setUsePush] = React.useState<boolean>(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [banner, setBanner] = React.useState<{ tone: 'info' | 'ok' | 'err'; text: string } | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>(initialSteps);
  const [traceId, setTraceId] = React.useState<string | null>(null);
  const [pausedRefunds, setPausedRefunds] = React.useState<Record<string, PausedRefund>>({});

  // Approvals inbox state
  const [approvals, setApprovals] = React.useState<PendingApproval[]>([]);
  const [approvalsError, setApprovalsError] = React.useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = React.useState<Record<string, string>>({});

  // Lead controls & audit state
  const [agentInfo, setAgentInfo] = React.useState<AgentInfo | null>(null);
  const [canManageAgent, setCanManageAgent] = React.useState<boolean>(false);
  const [confirmKill, setConfirmKill] = React.useState<boolean>(false);
  const [confirmTyped, setConfirmTyped] = React.useState<string>('');
  const [auditEvents, setAuditEvents] = React.useState<AuditEvent[]>([]);
  const [webhookEvents, setWebhookEvents] = React.useState<WebhookEvent[]>([]);
  const [traceFilter, setTraceFilter] = React.useState<string>('');

  const selectedTicket = tickets.find((t) => t.id === selectedId) ?? tickets[0];

  const appendSteps = React.useCallback((incoming: FlowStep[], nextTrace?: string | null) => {
    setSteps((prev) => [...prev.slice(-14), ...incoming]);
    if (nextTrace) setTraceId(nextTrace);
  }, []);

  const loadApprovals = React.useCallback(async () => {
    setApprovalsError(null);
    const res = await fetch('/api/approvals', { cache: 'no-store' });
    const data = (await res.json().catch(() => ({}))) as {
      pending_requests?: PendingApproval[];
      data?: PendingApproval[];
      error?: string;
      message?: string;
    };
    if (!res.ok) {
      setApprovalsError(data.error || data.message || `Approvals inbox answered HTTP ${res.status}.`);
      return;
    }
    setApprovals(data.pending_requests ?? data.data ?? []);
  }, []);

  const loadLeadData = React.useCallback(async (filterTrace = '') => {
    const [agentRes, auditRes] = await Promise.all([
      fetch('/api/agents/haven', { cache: 'no-store' }),
      fetch(`/api/audit${filterTrace ? `?traceId=${encodeURIComponent(filterTrace)}` : ''}`, {
        cache: 'no-store',
      }),
    ]);
    if (agentRes.ok) {
      const parsed = (await agentRes.json()) as { agent: AgentInfo; canManage: boolean };
      setAgentInfo(parsed.agent);
      setCanManageAgent(parsed.canManage);
    }
    if (auditRes.ok) {
      const parsed = (await auditRes.json()) as { events: AuditEvent[]; webhooks: WebhookEvent[] };
      setAuditEvents(parsed.events ?? []);
      setWebhookEvents(parsed.webhooks ?? []);
    }
  }, []);

  React.useEffect(() => {
    void loadApprovals();
    void loadLeadData();
  }, [loadApprovals, loadLeadData]);

  React.useEffect(() => {
    if (selectedTicket) {
      setDraftText(selectedTicket.draft?.body ?? '');
    }
  }, [selectedTicket?.id, selectedTicket?.draft?.body]);

  async function runTriage() {
    if (!selectedTicket) return;
    setBusy('triage');
    setBanner(null);
    try {
      const res = await fetch('/api/haven/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: selectedTicket.id, delegated: havenEnabled }),
      });
      const data = (await res.json()) as {
        ticket?: TicketRecord;
        invoices?: InvoiceRecord[];
        draft?: TicketRecord['draft'];
        trace_id?: string;
        steps?: FlowStep[];
        detail?: string;
        error?: string;
      };
      if (!res.ok) {
        const msg = data.detail || data.error || `Triage failed with HTTP ${res.status}.`;
        setBanner({ tone: 'err', text: msg });
        appendSteps([
          {
            id: `triage-err-${Date.now()}`,
            title: `Haven triage refused on ${selectedTicket.id}`,
            state: 'failed',
            request: { method: 'POST', url: '/api/haven/triage' },
            status: res.status,
            error: msg,
            docsHref: 'https://docs.lumoauth.dev/agents/delegation',
          },
        ]);
        return;
      }
      if (data.ticket) {
        setTickets((prev) =>
          prev.map((t) =>
            t.id === selectedTicket.id ? { ...data.ticket!, draft: data.draft ?? data.ticket!.draft } : t,
          ),
        );
      }
      if (data.invoices) setInvoices(data.invoices);
      if (data.draft?.body) setDraftText(data.draft.body);
      if (data.steps) appendSteps(data.steps, data.trace_id);
      setBanner({
        tone: 'ok',
        text: `Haven read ${selectedTicket.id}, checked billing history, and drafted a reply under your delegation.`,
      });
    } finally {
      setBusy(null);
    }
  }

  async function acceptDraft() {
    if (!selectedTicket || !draftText.trim()) return;
    setBusy('reply');
    setBanner(null);
    try {
      const res = await fetch('/api/haven/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: selectedTicket.id, replyBody: draftText }),
      });
      const data = (await res.json()) as {
        result?: { message: TicketRecord['messages'][number] };
        trace_id?: string;
        steps?: FlowStep[];
        detail?: string;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ tone: 'err', text: data.detail || data.error || 'Could not post reply.' });
        return;
      }
      if (data.result?.message) {
        setTickets((prev) =>
          prev.map((t) =>
            t.id === selectedTicket.id
              ? { ...t, status: 'replied', draft: null, messages: [...t.messages, data.result!.message] }
              : t,
          ),
        );
        setDraftText('');
      }
      if (data.steps) appendSteps(data.steps, data.trace_id);
      setBanner({
        tone: 'ok',
        text: `Reply posted to ${selectedTicket.customer_company} with both Haven and your user ID recorded.`,
      });
    } finally {
      setBusy(null);
    }
  }

  async function requestRefund(amountUsd: number) {
    if (!selectedTicket) return;
    setBusy(`refund-${amountUsd}`);
    setBanner(null);
    try {
      const res = await fetch('/api/haven/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketId: selectedTicket.id,
          invoiceId: selectedTicket.invoice_id,
          amountUsd,
          reason: `Support ticket ${selectedTicket.id} (${selectedTicket.customer_company})`,
          usePush,
        }),
      });
      const data = (await res.json()) as {
        status?: string;
        thread_id?: string;
        request_id?: string;
        trace_id?: string;
        explanation?: string;
        steps?: FlowStep[];
        detail?: string;
        error?: string;
      };
      if (data.steps) appendSteps(data.steps, data.trace_id);
      if (!res.ok) {
        setBanner({ tone: 'err', text: data.detail || data.error || 'Refund call failed.' });
        return;
      }
      if (data.status === 'awaiting_approval' && data.request_id && data.thread_id) {
        setPausedRefunds((prev) => ({
          ...prev,
          [data.request_id!]: {
            threadId: data.thread_id!,
            requestId: data.request_id!,
            ticketId: selectedTicket.id,
            invoiceId: selectedTicket.invoice_id,
            amountUsd,
          },
        }));
        setBanner({
          tone: 'info',
          text:
            data.explanation ||
            `Refund of $${amountUsd} is waiting in the Approvals inbox${usePush ? ' and on your phone' : ''}.`,
        });
        await loadApprovals();
        setTab('approvals');
      } else if (data.status === 'completed') {
        setBanner({ tone: 'ok', text: data.explanation || `Refund of $${amountUsd} completed.` });
      } else {
        setBanner({ tone: 'err', text: data.explanation || 'Haven stopped the refund.' });
      }
    } finally {
      setBusy(null);
    }
  }

  async function decideApproval(requestId: string, decision: 'approve' | 'deny') {
    setBusy(`${decision}-${requestId}`);
    setBanner(null);
    try {
      const paused = pausedRefunds[requestId];
      const res = await fetch(`/api/approvals/${encodeURIComponent(requestId)}/${decision}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          note: decisionNotes[requestId] || '',
          threadId: paused?.threadId,
        }),
      });
      const data = (await res.json()) as {
        agent?: { explanation?: string; steps?: FlowStep[]; trace_id?: string; status?: string };
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setBanner({
          tone: 'err',
          text: data.error || data.message || `Decision failed (HTTP ${res.status}).`,
        });
        return;
      }
      appendSteps(
        [
          {
            id: `jit-decision-${requestId}`,
            title: `Representative ${decision === 'approve' ? 'approved' : 'denied'} ${requestId}`,
            state: decision === 'approve' ? 'done' : 'failed',
            request: { method: 'POST', url: `/orgs/${orgId}/api/v1/jit/${decision}/${requestId}` },
            status: 200,
            note: `Decision recorded under ${profile.email} using the representative's own bearer token.`,
            docsHref: 'https://docs.lumoauth.dev/agents/jit',
          },
          ...(data.agent?.steps ?? []),
        ],
        data.agent?.trace_id,
      );
      setPausedRefunds((prev) => {
        const copy = { ...prev };
        delete copy[requestId];
        return copy;
      });
      setBanner({
        tone: decision === 'approve' ? 'ok' : 'info',
        text:
          data.agent?.explanation ||
          `Request ${requestId} ${decision === 'approve' ? 'approved' : 'denied'}.`,
      });
      await loadApprovals();
      await loadLeadData(traceFilter);
    } finally {
      setBusy(null);
    }
  }

  async function toggleKillSwitch(action: 'suspend' | 'resume') {
    setBusy(`kill-${action}`);
    setBanner(null);
    try {
      const res = await fetch('/api/agents/haven', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as { error?: string; status?: string };
      if (!res.ok) {
        setBanner({ tone: 'err', text: data.error || `Action failed (HTTP ${res.status}).` });
        return;
      }
      setConfirmKill(false);
      setConfirmTyped('');
      appendSteps([
        {
          id: `kill-${action}-${Date.now()}`,
          title: action === 'suspend' ? 'Support lead suspended Haven' : 'Support lead resumed Haven',
          state: 'done',
          request: {
            method: 'POST',
            url: `/orgs/${orgId}/api/v1/admin/agents/${agentInfo?.id ?? 'Haven'}/${action === 'suspend' ? 'disable' : 'enable'}`,
          },
          status: 200,
          note:
            action === 'suspend'
              ? 'LumoAuth immediately revoked every active token and open approval for Haven.'
              : 'Haven is active again and can request fresh tokens.',
          docsHref: 'https://docs.lumoauth.dev/tracks/agents',
        },
      ]);
      setBanner({
        tone: action === 'suspend' ? 'info' : 'ok',
        text:
          action === 'suspend'
            ? 'Haven is suspended. Every active token and pending approval was revoked.'
            : 'Haven is active again.',
      });
      await loadLeadData(traceFilter);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="hd-app">
      <header className="hd-topbar">
        <div className="hd-brand">
          <span className="hd-brand-mark" aria-hidden="true">H</span>
          <div>
            <strong>Havendesk</strong>
            <span className="hd-muted hd-small"> · org {orgId}</span>
          </div>
        </div>

        <nav className="hd-nav" aria-label="Workspace sections">
          <button
            type="button"
            className={`hd-tab ${tab === 'queue' ? 'is-active' : ''}`}
            onClick={() => setTab('queue')}
          >
            <Ticket size={15} aria-hidden="true" />
            Tickets &amp; Haven
          </button>
          <button
            type="button"
            className={`hd-tab ${tab === 'approvals' ? 'is-active' : ''}`}
            onClick={() => {
              setTab('approvals');
              void loadApprovals();
            }}
          >
            <Inbox size={15} aria-hidden="true" />
            Approvals
            {approvals.length > 0 && <span className="hd-count">{approvals.length}</span>}
          </button>
          <button
            type="button"
            className={`hd-tab ${tab === 'lead' ? 'is-active' : ''}`}
            onClick={() => {
              setTab('lead');
              void loadLeadData(traceFilter);
            }}
          >
            <Activity size={15} aria-hidden="true" />
            Lead &amp; Audit
          </button>
        </nav>

        <div className="hd-userbar">
          <div className="hd-user-meta">
            <span className="hd-small">{profile.email}</span>
            <div className="hd-roles">
              {(profile.roles.length > 0 ? profile.roles : ['support-rep']).map((role) => (
                <span key={role} className="hd-pill">
                  {role}
                </span>
              ))}
            </div>
          </div>
          <UserButton afterSignOutUrl="/" />
          <form method="post" action="/api/auth/logout">
            <button type="submit" className="hd-btn hd-btn-ghost" title="Sign out">
              <LogOut size={14} aria-hidden="true" />
              Sign out
            </button>
          </form>
        </div>
      </header>

      {banner && (
        <div className={`hd-banner hd-banner-${banner.tone}`} role="status">
          <span>{banner.text}</span>
          <button type="button" className="hd-icon-btn" onClick={() => setBanner(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <div className="hd-workspace">
        <main className="hd-main">
          {tab === 'queue' && selectedTicket && (
            <div className="hd-queue-grid">
              <section className="hd-card hd-ticket-list" aria-label="Ticket queue">
                <header className="hd-card-head">
                  <h2>Open queue</h2>
                  <span className="hd-pill">{tickets.length}</span>
                </header>
                <ul>
                  {tickets.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        className={`hd-ticket-item ${t.id === selectedTicket.id ? 'is-selected' : ''}`}
                        onClick={() => setSelectedId(t.id)}
                      >
                        <div className="hd-ticket-row-top">
                          <span className="hd-mono hd-small">{t.id}</span>
                          <span className={`hd-pill ${t.requested_refund_usd >= 100 ? 'hd-pill-warn' : ''}`}>
                            {t.requested_refund_usd > 0 ? `$${t.requested_refund_usd} refund` : 'Question'}
                          </span>
                        </div>
                        <strong>{t.subject}</strong>
                        <span className="hd-muted hd-small">
                          {t.customer_name} · {t.customer_company}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="hd-card hd-ticket-detail">
                <header className="hd-card-head">
                  <div>
                    <span className="hd-mono hd-small hd-muted">
                      {selectedTicket.id} · Invoice {selectedTicket.invoice_id}
                    </span>
                    <h2>{selectedTicket.subject}</h2>
                    <p className="hd-muted hd-small">
                      {selectedTicket.customer_name} ({selectedTicket.customer_email}) ·{' '}
                      {selectedTicket.customer_company}
                    </p>
                  </div>
                  <span className={`hd-pill ${selectedTicket.status === 'replied' ? 'hd-pill-ok' : ''}`}>
                    {selectedTicket.status}
                  </span>
                </header>

                <div className="hd-thread">
                  {selectedTicket.messages.map((msg) => (
                    <article
                      key={msg.id}
                      className={`hd-msg ${msg.role === 'agent' ? 'hd-msg-agent' : ''}`}
                    >
                      <div className="hd-msg-head">
                        <strong>{msg.author}</strong>
                        <span className="hd-muted hd-small">
                          {new Date(msg.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p>{msg.body}</p>
                      {msg.attribution?.actor && (
                        <p className="hd-muted hd-small hd-mono">
                          sub={msg.attribution.subject} · act={msg.attribution.actor}
                          {msg.attribution.trace_id ? ` · trace=${msg.attribution.trace_id.slice(0, 12)}...` : ''}
                        </p>
                      )}
                    </article>
                  ))}
                </div>

                <div className="hd-copilot">
                  <div className="hd-copilot-head">
                    <div className="hd-copilot-title">
                      <Bot size={18} aria-hidden="true" />
                      <div>
                        <h3>Haven copilot</h3>
                        <p className="hd-muted hd-small">
                          Acts for <strong>{profile.email}</strong> using RFC 8693 token exchange.
                        </p>
                      </div>
                    </div>
                    <div className="hd-copilot-controls">
                      <label className="hd-toggle">
                        <input
                          type="checkbox"
                          checked={havenEnabled}
                          onChange={(e) => setHavenEnabled(e.target.checked)}
                        />
                        <span>Delegate my session</span>
                      </label>
                      <a
                        href={`/api/auth/login?return_to=${encodeURIComponent('/')}`}
                        className="hd-btn hd-btn-outline"
                      >
                        <ShieldCheck size={14} aria-hidden="true" />
                        Consent screen
                      </a>
                    </div>
                  </div>

                  <div className="hd-actions-row">
                    <button
                      type="button"
                      className="hd-btn hd-btn-primary"
                      disabled={busy !== null}
                      onClick={() => void runTriage()}
                    >
                      <Sparkles size={14} aria-hidden="true" />
                      {busy === 'triage' ? 'Haven is reading ticket & billing...' : 'Ask Haven to triage & draft'}
                    </button>

                    <button
                      type="button"
                      className="hd-btn hd-btn-outline"
                      disabled={busy !== null}
                      onClick={() => void requestRefund(20)}
                    >
                      <CreditCard size={14} aria-hidden="true" />
                      {busy === 'refund-20' ? 'Running $20 refund...' : 'Refund $20 (auto-approve rule)'}
                    </button>

                    <button
                      type="button"
                      className="hd-btn hd-btn-warn"
                      disabled={busy !== null}
                      onClick={() =>
                        void requestRefund(
                          selectedTicket.requested_refund_usd >= 100
                            ? selectedTicket.requested_refund_usd
                            : 400,
                        )
                      }
                    >
                      <ShieldAlert size={14} aria-hidden="true" />
                      {busy?.startsWith('refund-') && busy !== 'refund-20'
                        ? 'Requesting approval...'
                        : `Refund $${selectedTicket.requested_refund_usd >= 100 ? selectedTicket.requested_refund_usd : 400} (needs approval)`}
                    </button>
                  </div>

                  <label className="hd-toggle hd-small hd-muted">
                    <input
                      type="checkbox"
                      checked={usePush}
                      onChange={(e) => setUsePush(e.target.checked)}
                    />
                    <Smartphone size={14} aria-hidden="true" />
                    <span>Also send push approval prompt to my phone for $100+ refunds</span>
                  </label>

                  {invoices.length > 0 && (
                    <div className="hd-invoices">
                      <h4>Customer billing history (from Billing MCP)</h4>
                      <ul>
                        {invoices.map((inv) => (
                          <li key={inv.id} className="hd-small">
                            <span className="hd-mono">{inv.id}</span> · {inv.plan} ·{' '}
                            <strong>${inv.amount_usd.toFixed(2)}</strong> ({inv.status})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="hd-draft-box">
                    <label htmlFor="haven-draft" className="hd-small">
                      Drafted reply (review before sending)
                    </label>
                    <textarea
                      id="haven-draft"
                      rows={5}
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      placeholder="Click 'Ask Haven to triage & draft' to generate a reply grounded in Ticketing + Billing MCP data."
                    />
                    <div className="hd-draft-actions">
                      <button
                        type="button"
                        className="hd-btn hd-btn-primary"
                        disabled={busy !== null || !draftText.trim()}
                        onClick={() => void acceptDraft()}
                      >
                        <Send size={14} aria-hidden="true" />
                        {busy === 'reply' ? 'Posting reply...' : 'Accept & post reply'}
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}

          {tab === 'approvals' && (
            <section className="hd-card">
              <header className="hd-card-head">
                <div>
                  <h2>Approvals inbox</h2>
                  <p className="hd-muted hd-small">
                    Pending JIT requests fetched with your representative bearer token (<code>jit:approve</code>).
                  </p>
                </div>
                <button
                  type="button"
                  className="hd-btn hd-btn-outline"
                  onClick={() => void loadApprovals()}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  Refresh
                </button>
              </header>

              {approvalsError ? (
                <p className="hd-text-danger hd-pad">{approvalsError}</p>
              ) : approvals.length === 0 ? (
                <div className="hd-empty">
                  <Inbox size={24} aria-hidden="true" />
                  <p>No refund requests are waiting for your decision.</p>
                  <p className="hd-muted hd-small">
                    Trigger a $400 refund in the Tickets tab to watch Haven pause and open a JIT request here.
                  </p>
                </div>
              ) : (
                <ul className="hd-approval-list">
                  {approvals.map((req) => {
                    const id = req.request_id ?? req.id ?? '';
                    const paused = pausedRefunds[id];
                    return (
                      <li key={id} className="hd-approval-card">
                        <div className="hd-approval-top">
                          <div>
                            <span className="hd-pill hd-pill-warn">{req.risk_level ?? 'high'} risk</span>{' '}
                            <span className="hd-mono hd-small hd-muted">{id}</span>
                            <h3>{req.justification || 'Refund approval request'}</h3>
                          </div>
                          {paused && (
                            <span className="hd-pill hd-pill-accent">
                              LangGraph thread paused (${paused.amountUsd})
                            </span>
                          )}
                        </div>
                        {req.authorization_details && (
                          <p className="hd-mono hd-small hd-muted">
                            type={req.authorization_details.type} · actions=
                            {(req.authorization_details.actions ?? []).join(',')} · identifier=
                            {req.authorization_details.identifier}
                          </p>
                        )}
                        <input
                          type="text"
                          className="hd-input"
                          placeholder="Optional note or denial reason (stored in LumoAuth audit log)"
                          value={decisionNotes[id] ?? ''}
                          onChange={(e) =>
                            setDecisionNotes((prev) => ({ ...prev, [id]: e.target.value }))
                          }
                        />
                        <div className="hd-actions-row">
                          <button
                            type="button"
                            className="hd-btn hd-btn-primary"
                            disabled={busy !== null}
                            onClick={() => void decideApproval(id, 'approve')}
                          >
                            <CheckCircle2 size={14} aria-hidden="true" />
                            Approve refund
                          </button>
                          <button
                            type="button"
                            className="hd-btn hd-btn-danger"
                            disabled={busy !== null}
                            onClick={() => void decideApproval(id, 'deny')}
                          >
                            <XCircle size={14} aria-hidden="true" />
                            Deny refund
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {tab === 'lead' && (
            <div className="hd-lead-stack">
              <section className="hd-card">
                <header className="hd-card-head">
                  <div>
                    <h2>Kill switch — Haven</h2>
                    <p className="hd-muted hd-small">
                      Requires the <code>support-lead</code> role (<code>agents.edit</code> permission).
                    </p>
                  </div>
                  <span
                    className={`hd-pill ${
                      agentInfo?.status === 'active'
                        ? 'hd-pill-ok'
                        : agentInfo?.status === 'suspended'
                          ? 'hd-pill-warn'
                          : ''
                    }`}
                  >
                    {agentInfo?.status ?? 'loading'}
                  </span>
                </header>

                <div className="hd-pad">
                  {!canManageAgent ? (
                    <p className="hd-muted hd-small">
                      Your current user lacks the <code>agents.edit</code> permission. Sign in as a
                      support lead or assign the <code>support-lead</code> role in the{' '}
                      <a href={`${portalUrl}/roles`} target="_blank" rel="noreferrer">
                        LumoAuth portal
                      </a>
                      .
                    </p>
                  ) : agentInfo?.status === 'suspended' ? (
                    <div className="hd-actions-row">
                      <button
                        type="button"
                        className="hd-btn hd-btn-primary"
                        disabled={busy !== null}
                        onClick={() => void toggleKillSwitch('resume')}
                      >
                        <Play size={14} aria-hidden="true" />
                        Resume Haven
                      </button>
                    </div>
                  ) : !confirmKill ? (
                    <button
                      type="button"
                      className="hd-btn hd-btn-danger"
                      onClick={() => setConfirmKill(true)}
                    >
                      <OctagonX size={14} aria-hidden="true" />
                      Suspend Haven immediately
                    </button>
                  ) : (
                    <div className="hd-kill-confirm">
                      <p className="hd-small">
                        Suspending Haven revokes every active token and closes every pending approval.
                        Type <strong>Haven</strong> to confirm:
                      </p>
                      <input
                        type="text"
                        className="hd-input"
                        value={confirmTyped}
                        onChange={(e) => setConfirmTyped(e.target.value)}
                        placeholder="Haven"
                      />
                      <div className="hd-actions-row">
                        <button
                          type="button"
                          className="hd-btn hd-btn-danger"
                          disabled={confirmTyped.trim() !== 'Haven' || busy !== null}
                          onClick={() => void toggleKillSwitch('suspend')}
                        >
                          Confirm suspension
                        </button>
                        <button
                          type="button"
                          className="hd-btn hd-btn-ghost"
                          onClick={() => {
                            setConfirmKill(false);
                            setConfirmTyped('');
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              <section className="hd-card">
                <header className="hd-card-head">
                  <div>
                    <h2>Haven audit timeline</h2>
                    <p className="hd-muted hd-small">
                      LumoAuth audit events correlated by OpenTelemetry W3C <code>traceId</code>.
                    </p>
                  </div>
                  <div className="hd-actions-row">
                    <input
                      type="text"
                      className="hd-input hd-input-sm"
                      placeholder="Filter by traceId..."
                      value={traceFilter}
                      onChange={(e) => setTraceFilter(e.target.value)}
                    />
                    <button
                      type="button"
                      className="hd-btn hd-btn-outline"
                      onClick={() => void loadLeadData(traceFilter)}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                      Refresh
                    </button>
                  </div>
                </header>

                {auditEvents.length === 0 ? (
                  <p className="hd-pad hd-muted hd-small">No audit events matched yet.</p>
                ) : (
                  <ul className="hd-audit-list">
                    {auditEvents.map((ev) => (
                      <li key={ev.id} className="hd-audit-row">
                        <div>
                          <span className="hd-mono hd-small">{ev.eventType ?? ev.action}</span>{' '}
                          <span className={`hd-pill ${ev.status === 'failure' ? 'hd-pill-warn' : 'hd-pill-ok'}`}>
                            {ev.status ?? 'ok'}
                          </span>
                          {ev.message && <p className="hd-muted hd-small">{ev.message}</p>}
                        </div>
                        <div className="hd-audit-meta">
                          {ev.traceId && (
                            <button
                              type="button"
                              className="hd-pill hd-mono"
                              onClick={() => {
                                setTraceFilter(ev.traceId ?? '');
                                void loadLeadData(ev.traceId ?? '');
                              }}
                            >
                              trace {ev.traceId.slice(0, 10)}...
                            </button>
                          )}
                          <span className="hd-muted hd-small">
                            {new Date(ev.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="hd-card">
                <header className="hd-card-head">
                  <div>
                    <h2>
                      <Webhook size={15} aria-hidden="true" /> Approval &amp; agent webhooks
                    </h2>
                    <p className="hd-muted hd-small">
                      Live deliveries received at <code>POST /api/webhooks/lumoauth</code>.
                    </p>
                  </div>
                </header>
                {webhookEvents.length === 0 ? (
                  <p className="hd-pad hd-muted hd-small">
                    No webhook deliveries received yet. Forward local webhooks with{' '}
                    <code>lumo tunnel http://localhost:3000/api/webhooks/lumoauth</code>.
                  </p>
                ) : (
                  <ul className="hd-audit-list">
                    {webhookEvents.map((hook) => (
                      <li key={hook.id} className="hd-audit-row">
                        <div>
                          <span className="hd-mono hd-small">{hook.event}</span>{' '}
                          <span className={`hd-pill ${hook.verified ? 'hd-pill-ok' : ''}`}>
                            {hook.verified ? 'HMAC verified' : 'unsigned local'}
                          </span>
                          <p className="hd-muted hd-small">{hook.summary}</p>
                        </div>
                        <span className="hd-muted hd-small">
                          {new Date(hook.receivedAt).toLocaleTimeString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </main>

        <div className="hd-rail">
          <HowThisWorks steps={steps} traceId={traceId} />
        </div>
      </div>
    </div>
  );
}
