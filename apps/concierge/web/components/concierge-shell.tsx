'use client';

import * as React from 'react';
import {
  Bot,
  Calendar,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  MessageSquare,
  Plane,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { HowThisWorks, type FlowStep } from './how-this-works';

interface AccountUrls {
  connections: string;
  myAgents: string;
  security: string;
  portalConnections: string;
  portalApprovals: string;
  portalAgents: string;
  portalAudit: string;
}

interface ConciergeUser {
  id: string;
  name: string;
  email: string;
}

interface FlightOffer {
  id: string;
  flightNumber: string;
  carrier: string;
  origin: string;
  destination: string;
  destinationCity: string;
  day: string;
  date: string;
  departureTime: string;
  arrivalTime: string;
  stops: number;
  cabin: string;
  priceUsd: number;
}

interface PendingApproval {
  approvalToken: string;
  taskId: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  delivery: string[];
  expiresAt: string | null;
  flight: FlightOffer;
  meta: Record<string, string | number>;
  completed?: {
    booking?: Record<string, unknown> | null;
    calendarEvent?: Record<string, unknown> | null;
  } | null;
}

interface VaultConnection {
  connectionId: string;
  name: string;
  provider: string;
  providerLabel: string;
  scopes: string[];
  userDelegated: boolean;
  linkedUsers: number | null;
}

interface AgentBudget {
  tokens_used_today?: number;
  max_tokens_per_day?: number;
  cost_used_today_usd?: number;
  max_cost_per_day_usd?: number;
  api_calls_today?: number;
  max_api_calls_per_day?: number;
  exhausted?: boolean;
}

interface AgentState {
  identity?: {
    agentId?: string;
    name?: string;
    capabilities?: string[];
    status?: string;
  };
  budget?: AgentBudget;
  connections?: VaultConnection[];
  cimdClientId?: string;
  usingAiGateway?: boolean;
  vaultEnvConfigured?: { calendar: boolean; travel: boolean };
  error?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  revoked?: boolean;
  flights?: FlightOffer[];
  events?: Array<{ id?: string; title: string; day: string; startTime: string; endTime: string; location?: string }>;
  approvalNotDelivered?: { reason: string; message: string; securityUrl: string } | null;
}

const QUICK_PROMPTS = [
  { label: 'Check Friday calendar', text: 'Check my calendar for Friday.' },
  { label: 'Find Lisbon flights', text: 'Find flights to Lisbon on Friday.' },
  {
    label: 'Book Lisbon flight ($640)',
    text: 'Book me a flight to Lisbon on Friday and put it in my calendar.',
  },
  {
    label: 'Try Zurich upgrade ($1,280 — test Deny)',
    text: 'Book the $1,280 business upgrade to Zurich on Friday.',
  },
];

export function ConciergeShell({
  signedIn,
  user,
  userToken,
  orgId,
  urls,
}: {
  signedIn: boolean;
  user: ConciergeUser;
  userToken: string | null;
  orgId: string;
  urls: AccountUrls;
}) {
  const [tab, setTab] = React.useState<'chat' | 'connections' | 'agents'>('chat');
  const [input, setInput] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [revoking, setRevoking] = React.useState(false);
  const [delegationRevoked, setDelegationRevoked] = React.useState(false);
  const [agentState, setAgentState] = React.useState<AgentState | null>(null);
  const [loadingState, setLoadingState] = React.useState(false);
  const [pendingApproval, setPendingApproval] = React.useState<PendingApproval | null>(null);

  const [messages, setMessages] = React.useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Hi — tell me where you want to fly and I will check your calendar, search flights, and send a push approval to your phone before buying anything.',
    },
  ]);

  const [steps, setSteps] = React.useState<FlowStep[]>(() =>
    signedIn
      ? [
          {
            id: 'signin-session',
            title: 'Signed in with passkey or magic link (PKCE)',
            state: 'done',
            request: { method: 'GET', url: `/orgs/${orgId}/api/v1/oauth/authorize` },
            status: 200,
            note: `Authenticated as ${user.email || user.id}. Tokens are sealed in an httpOnly cookie.`,
            token: userToken ?? undefined,
            docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/passkeys',
          },
        ]
      : [],
  );

  const appendSteps = React.useCallback((incoming: FlowStep[] | undefined) => {
    if (!incoming || incoming.length === 0) return;
    setSteps((prev) => [...prev, ...incoming].slice(-24));
  }, []);

  const refreshState = React.useCallback(async () => {
    if (!signedIn) return;
    setLoadingState(true);
    try {
      const response = await fetch('/api/concierge/state', { cache: 'no-store' });
      const data = (await response.json()) as AgentState & { steps?: FlowStep[] };
      setAgentState(data);
      appendSteps(data.steps);
    } catch (error) {
      setAgentState({
        error: error instanceof Error ? error.message : 'Could not load agent state.',
      });
    } finally {
      setLoadingState(false);
    }
  }, [signedIn, appendSteps]);

  React.useEffect(() => {
    if (signedIn) {
      void refreshState();
    }
  }, [signedIn, refreshState]);

  // Poll LumoAuth push approval status while a purchase waits for a tap on the phone.
  React.useEffect(() => {
    if (!pendingApproval || pendingApproval.status !== 'pending') return;
    let cancelled = false;
    const token = pendingApproval.approvalToken;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/concierge/approvals/${encodeURIComponent(token)}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as {
          ok?: boolean;
          approval?: { status: PendingApproval['status'] };
          completed?: PendingApproval['completed'];
          steps?: FlowStep[];
        };
        if (cancelled) return;
        const nextStatus = data.approval?.status;
        if (nextStatus && nextStatus !== 'pending') {
          appendSteps(data.steps);
          setPendingApproval((prev) =>
            prev
              ? {
                  ...prev,
                  status: nextStatus,
                  completed: data.completed ?? null,
                }
              : null,
          );
          if (nextStatus === 'approved') {
            const bookingObj = (data.completed?.booking as { booking?: { pnr?: string; bookingId?: string } } | undefined)
              ?.booking;
            const pnr = bookingObj?.pnr ? ` Confirmation ${bookingObj.pnr}.` : '';
            const calAdded =
              data.completed?.calendarEvent &&
              (data.completed.calendarEvent as { ok?: boolean }).ok !== false
                ? ' I also added the flight to your Friday calendar.'
                : '';
            setMessages((prev) => [
              ...prev,
              {
                id: `approved-${Date.now()}`,
                role: 'assistant',
                text: `Approved on your phone! Booked ${pendingApproval.flight.carrier} ${pendingApproval.flight.flightNumber} ($${pendingApproval.flight.priceUsd} USD).${pnr}${calAdded}`,
              },
            ]);
          } else {
            setMessages((prev) => [
              ...prev,
              {
                id: `denied-${Date.now()}`,
                role: 'assistant',
                text: `Purchase stopped (${nextStatus}). I did not charge your travel account or modify your calendar.`,
              },
            ]);
          }
        }
      } catch {
        // Keep polling until timeout or terminal status.
      }
    }, 2000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pendingApproval, appendSteps]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: trimmed }]);
    setInput('');
    setSending(true);

    try {
      const response = await fetch('/api/concierge/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        revoked?: boolean;
        reply?: string;
        error?: string;
        calendar?: { events?: ChatMessage['events'] };
        flights?: { flights?: FlightOffer[] };
        pendingApproval?: PendingApproval | null;
        approvalNotDelivered?: ChatMessage['approvalNotDelivered'];
        budget?: AgentBudget | null;
        steps?: FlowStep[];
      };

      appendSteps(data.steps);
      if (data.budget) {
        setAgentState((prev) => (prev ? { ...prev, budget: data.budget ?? prev.budget } : prev));
      }
      if (data.pendingApproval) {
        setPendingApproval(data.pendingApproval);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.reply || data.error || 'Concierge could not finish that request.',
          revoked: Boolean(data.revoked),
          flights: Array.isArray(data.flights?.flights) ? data.flights.flights : undefined,
          events: Array.isArray(data.calendar?.events) ? data.calendar.events : undefined,
          approvalNotDelivered: data.approvalNotDelivered ?? null,
        },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: error instanceof Error ? error.message : 'Request failed.',
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function handleRevokeDelegation() {
    setRevoking(true);
    try {
      const response = await fetch('/api/concierge/revoke', { method: 'POST' });
      const data = (await response.json()) as { ok?: boolean; message?: string; steps?: FlowStep[] };
      appendSteps(data.steps);
      if (data.ok) {
        setDelegationRevoked(true);
        setMessages((prev) => [
          ...prev,
          {
            id: `revoked-${Date.now()}`,
            role: 'assistant',
            revoked: true,
            text:
              data.message ||
              'You revoked my delegation token. Ask me anything now to see LumoAuth refuse the exchange.',
          },
        ]);
      }
    } finally {
      setRevoking(false);
    }
  }

  // Signed-out mobile-first landing view
  if (!signedIn) {
    return (
      <main className="cg-landing-wrap">
        <section className="cg-phone cg-landing-card">
          <div className="cg-brand">
            <span className="cg-brand-mark" aria-hidden="true">C</span>
            <div>
              <p className="cg-eyebrow">Northwind Labs</p>
              <h1>Concierge</h1>
            </div>
          </div>

          <p className="cg-lead">
            Book travel and manage your calendar through your own accounts, without ever giving the
            assistant your passwords or refresh tokens.
          </p>

          <ul className="cg-feature-list">
            <li>
              <KeyRound size={16} aria-hidden="true" />
              <span>Passkey sign-in with magic-link fallback via LumoAuth.</span>
            </li>
            <li>
              <Link2 size={16} aria-hidden="true" />
              <span>Calendar and Travel linked once in LumoAuth Token Vault.</span>
            </li>
            <li>
              <Smartphone size={16} aria-hidden="true" />
              <span>Every flight purchase requires a signed tap on your phone.</span>
            </li>
            <li>
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Revoke the assistant at any time from &ldquo;My agents&rdquo;.</span>
            </li>
          </ul>

          <a href="/api/auth/login" className="cg-btn cg-btn-primary cg-btn-full">
            <KeyRound size={16} aria-hidden="true" />
            Sign in with passkey or magic link
          </a>

          <p className="cg-muted cg-small cg-center">
            Organization: <code>{orgId}</code>
          </p>
        </section>
      </main>
    );
  }

  const budget = agentState?.budget;
  const tokensUsed = budget?.tokens_used_today ?? 0;
  const tokensMax = budget?.max_tokens_per_day ?? 50000;
  const budgetPct = Math.min(100, Math.round((tokensUsed / Math.max(1, tokensMax)) * 100));

  return (
    <div className="cg-workspace">
      <div className="cg-phone" role="application" aria-label="Concierge mobile app">
        <header className="cg-topbar">
          <div className="cg-brand">
            <span className="cg-brand-mark" aria-hidden="true">C</span>
            <div>
              <strong>Concierge</strong>
              <p className="cg-muted cg-tiny">{user.email || user.name}</p>
            </div>
          </div>
          <div className="cg-topbar-actions">
            {delegationRevoked ? (
              <a href="/api/auth/login" className="cg-pill cg-pill-warn">
                Re-authorize
              </a>
            ) : (
              <span className="cg-pill cg-pill-ok">Delegated</span>
            )}
            <a href="/api/auth/logout" className="cg-icon-btn" aria-label="Sign out" title="Sign out">
              <LogOut size={16} aria-hidden="true" />
            </a>
          </div>
        </header>

        <main className="cg-phone-body">
          {tab === 'chat' && (
            <section className="cg-chat">
              {pendingApproval && (
                <div
                  className={`cg-approval-card cg-approval-${pendingApproval.status}`}
                  aria-live="polite"
                >
                  <div className="cg-approval-head">
                    <span className="cg-approval-title">
                      {pendingApproval.status === 'pending' && (
                        <>
                          <Loader2 size={15} className="cg-spin" aria-hidden="true" />
                          Waiting for your phone
                        </>
                      )}
                      {pendingApproval.status === 'approved' && (
                        <>
                          <CheckCircle2 size={15} aria-hidden="true" />
                          Approved on phone
                        </>
                      )}
                      {(pendingApproval.status === 'denied' || pendingApproval.status === 'expired') && (
                        <>
                          <XCircle size={15} aria-hidden="true" />
                          Purchase {pendingApproval.status}
                        </>
                      )}
                    </span>
                    <strong className="cg-price">${pendingApproval.flight.priceUsd} USD</strong>
                  </div>
                  <p className="cg-small">
                    {pendingApproval.flight.carrier} {pendingApproval.flight.flightNumber} ·{' '}
                    {pendingApproval.flight.origin} → {pendingApproval.flight.destination} (
                    {pendingApproval.flight.day} {pendingApproval.flight.departureTime})
                  </p>
                  {pendingApproval.status === 'pending' && (
                    <p className="cg-muted cg-tiny">
                      Open the LumoAuth mobile app to tap <strong>Approve</strong> or{' '}
                      <strong>Deny</strong>. Delivered via{' '}
                      {pendingApproval.delivery.length ? pendingApproval.delivery.join(', ') : 'push'}.
                    </p>
                  )}
                </div>
              )}

              <div className="cg-messages">
                {messages.map((msg) => (
                  <article
                    key={msg.id}
                    className={`cg-bubble cg-bubble-${msg.role} ${msg.revoked ? 'is-revoked' : ''}`}
                  >
                    <p>{msg.text}</p>

                    {msg.events && msg.events.length > 0 && (
                      <ul className="cg-mini-cards">
                        {msg.events.map((evt, idx) => (
                          <li key={evt.id ?? idx} className="cg-mini-card">
                            <Calendar size={14} aria-hidden="true" />
                            <div>
                              <strong>{evt.title}</strong>
                              <span className="cg-muted cg-tiny">
                                {evt.day} · {evt.startTime}–{evt.endTime}
                                {evt.location ? ` · ${evt.location}` : ''}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}

                    {msg.flights && msg.flights.length > 0 && (
                      <ul className="cg-mini-cards">
                        {msg.flights.map((flt) => (
                          <li key={flt.id} className="cg-mini-card">
                            <Plane size={14} aria-hidden="true" />
                            <div className="cg-mini-flight">
                              <div>
                                <strong>
                                  {flt.carrier} {flt.flightNumber}
                                </strong>
                                <span className="cg-muted cg-tiny">
                                  {flt.origin} → {flt.destination} · {flt.departureTime} ·{' '}
                                  {flt.stops === 0 ? 'Non-stop' : `${flt.stops} stop`}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="cg-btn cg-btn-small"
                                disabled={sending}
                                onClick={() =>
                                  void sendMessage(
                                    `Book ${flt.flightNumber} to ${flt.destinationCity} on ${flt.day} and add it to my calendar.`,
                                  )
                                }
                              >
                                ${flt.priceUsd}
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}

                    {msg.approvalNotDelivered && (
                      <div className="cg-inline-alert">
                        <Smartphone size={14} aria-hidden="true" />
                        <span>
                          Enroll the LumoAuth mobile app first under{' '}
                          <a href={msg.approvalNotDelivered.securityUrl} target="_blank" rel="noreferrer">
                            Sign-in &amp; security
                          </a>
                          .
                        </span>
                      </div>
                    )}
                  </article>
                ))}
              </div>

              <div className="cg-chips" aria-label="Walkthrough prompts">
                {QUICK_PROMPTS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    className="cg-chip"
                    disabled={sending}
                    onClick={() => void sendMessage(chip.text)}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    {chip.label}
                  </button>
                ))}
              </div>

              <form
                className="cg-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendMessage(input);
                }}
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask Concierge to check calendar or book a flight..."
                  aria-label="Message Concierge"
                  disabled={sending}
                />
                <button type="submit" className="cg-btn cg-btn-primary" disabled={sending || !input.trim()}>
                  {sending ? <Loader2 size={15} className="cg-spin" /> : <Send size={15} />}
                </button>
              </form>
            </section>
          )}

          {tab === 'connections' && (
            <section className="cg-panel">
              <div className="cg-panel-head">
                <div>
                  <h2>Connected accounts</h2>
                  <p className="cg-muted cg-small">
                    LumoAuth Token Vault holds your refresh tokens encrypted at rest. Concierge
                    only receives short-lived access tokens when a tool runs.
                  </p>
                </div>
                <button
                  type="button"
                  className="cg-icon-btn"
                  onClick={() => void refreshState()}
                  disabled={loadingState}
                  aria-label="Refresh connections"
                >
                  <RefreshCw size={15} className={loadingState ? 'cg-spin' : ''} />
                </button>
              </div>

              <a
                href={urls.connections}
                target="_blank"
                rel="noreferrer"
                className="cg-btn cg-btn-primary cg-btn-full"
              >
                <Link2 size={15} aria-hidden="true" />
                Open &ldquo;Accounts agents can use&rdquo;
                <ExternalLink size={14} aria-hidden="true" />
              </a>

              {agentState?.error && (
                <p className="cg-inline-alert">
                  <ShieldAlert size={15} aria-hidden="true" />
                  <span>{agentState.error}</span>
                </p>
              )}

              <ul className="cg-list">
                {(agentState?.connections ?? []).length === 0 ? (
                  <li className="cg-list-empty">
                    <p>No Token Vault connections are visible to Concierge yet.</p>
                    <p className="cg-muted cg-small">
                      Add <strong>Northwind Calendar</strong> and <strong>Globex Travel</strong> in
                      the{' '}
                      <a href={urls.portalConnections} target="_blank" rel="noreferrer">
                        Token Vault portal
                      </a>
                      , allow Concierge on both, then link them from{' '}
                      <strong>Accounts agents can use</strong> above.
                    </p>
                  </li>
                ) : (
                  (agentState?.connections ?? []).map((conn) => (
                    <li key={conn.connectionId} className="cg-list-item">
                      <div>
                        <strong>{conn.name}</strong>
                        <p className="cg-muted cg-tiny">
                          {conn.providerLabel} · <code>{conn.connectionId}</code>
                        </p>
                        <p className="cg-muted cg-tiny">
                          Scopes: {conn.scopes.join(', ') || 'provider default'}
                        </p>
                      </div>
                      <span className={`cg-pill ${(conn.linkedUsers ?? 0) > 0 ? 'cg-pill-ok' : ''}`}>
                        {conn.linkedUsers ?? 0} linked
                      </span>
                    </li>
                  ))
                )}
              </ul>

              <div className="cg-note-box">
                <p className="cg-small">
                  <strong>Phone push approvals:</strong> enroll the LumoAuth app under{' '}
                  <a href={urls.security} target="_blank" rel="noreferrer">
                    My account → Sign-in &amp; security
                  </a>{' '}
                  so flight booking prompts ring your phone.
                </p>
              </div>
            </section>
          )}

          {tab === 'agents' && (
            <section className="cg-panel">
              <div className="cg-panel-head">
                <div>
                  <h2>My agents</h2>
                  <p className="cg-muted cg-small">
                    Inspect what Concierge is allowed to do for you, track its daily budget, or
                    revoke its access immediately.
                  </p>
                </div>
              </div>

              <div className="cg-agent-card">
                <div className="cg-agent-top">
                  <div className="cg-brand">
                    <Bot size={18} aria-hidden="true" />
                    <div>
                      <strong>{agentState?.identity?.name || 'Concierge'}</strong>
                      <p className="cg-muted cg-tiny cg-mono">
                        {agentState?.identity?.agentId || 'Registered LumoAuth Agent'}
                      </p>
                    </div>
                  </div>
                  <span className={`cg-pill ${delegationRevoked ? 'cg-pill-warn' : 'cg-pill-ok'}`}>
                    {delegationRevoked ? 'Revoked' : 'Active'}
                  </span>
                </div>

                <div className="cg-caps">
                  {(
                    agentState?.identity?.capabilities ?? [
                      'calendar:read',
                      'calendar:write',
                      'travel:search',
                      'travel:book',
                    ]
                  ).map((cap) => (
                    <code key={cap} className="cg-pill">
                      {cap}
                    </code>
                  ))}
                </div>

                <div className="cg-budget">
                  <div className="cg-budget-row">
                    <span className="cg-small">Daily model token budget</span>
                    <span className="cg-mono cg-tiny">
                      {tokensUsed.toLocaleString()} / {tokensMax.toLocaleString()}
                    </span>
                  </div>
                  <div className="cg-meter" role="progressbar" aria-valuenow={budgetPct} aria-valuemin={0} aria-valuemax={100}>
                    <div className="cg-meter-fill" style={{ width: `${budgetPct}%` }} />
                  </div>
                  <p className="cg-muted cg-tiny">
                    {agentState?.usingAiGateway
                      ? 'Using an agent-specific AI Gateway key issued by LumoAuth.'
                      : 'Reporting token and cost usage via POST /agents/me/usage.'}
                  </p>
                </div>

                {agentState?.cimdClientId && (
                  <p className="cg-muted cg-tiny cg-break">
                    CIMD identity: <code>{agentState.cimdClientId}</code>
                  </p>
                )}
              </div>

              <div className="cg-stack">
                <a
                  href={urls.myAgents}
                  target="_blank"
                  rel="noreferrer"
                  className="cg-btn cg-btn-primary cg-btn-full"
                >
                  <ShieldCheck size={15} aria-hidden="true" />
                  Open &ldquo;AI agents acting for you&rdquo;
                  <ExternalLink size={14} aria-hidden="true" />
                </a>

                <button
                  type="button"
                  className="cg-btn cg-btn-danger cg-btn-full"
                  disabled={revoking || delegationRevoked}
                  onClick={() => void handleRevokeDelegation()}
                >
                  {revoking ? <Loader2 size={15} className="cg-spin" /> : <Trash2 size={15} />}
                  {delegationRevoked
                    ? 'Delegation token revoked'
                    : 'Remove assistant (revoke delegation token)'}
                </button>

                {delegationRevoked && (
                  <p className="cg-small cg-muted">
                    Switch back to <strong>Chat</strong> and ask Concierge for a flight — LumoAuth
                    will refuse the token exchange. Click <strong>Re-authorize</strong> in the top
                    bar when you are ready to grant access again.
                  </p>
                )}
              </div>
            </section>
          )}
        </main>

        <nav className="cg-bottom-nav" aria-label="Concierge sections">
          <button
            type="button"
            className={tab === 'chat' ? 'is-active' : ''}
            onClick={() => setTab('chat')}
          >
            <MessageSquare size={17} aria-hidden="true" />
            <span>Chat</span>
          </button>
          <button
            type="button"
            className={tab === 'connections' ? 'is-active' : ''}
            onClick={() => setTab('connections')}
          >
            <Link2 size={17} aria-hidden="true" />
            <span>Connections</span>
          </button>
          <button
            type="button"
            className={tab === 'agents' ? 'is-active' : ''}
            onClick={() => setTab('agents')}
          >
            <Bot size={17} aria-hidden="true" />
            <span>My agents</span>
          </button>
        </nav>
      </div>

      <div className="cg-htw-col">
        <HowThisWorks steps={steps} defaultOpen />
      </div>
    </div>
  );
}
