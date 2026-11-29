import { useAuth, useUser } from '@lumoauth/react';
import {
  Activity,
  Bot,
  FileText,
  LogIn,
  LogOut,
  Play,
  RefreshCw,
  ShieldBan,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfigCheck } from './components/ConfigCheck';
import { DelegationChain } from './components/DelegationChain';
import { HowThisWorks } from './components/HowThisWorks';
import type {
  AgentSnapshot,
  ChainEvent,
  ChainFeedResponse,
  FlowStep,
  MarketReport,
  ServiceHealth,
} from './types';

const DOC_SERVICE_URL = (
  import.meta.env.VITE_DOCUMENT_SERVICE_URL || 'http://localhost:8080'
).replace(/\/+$/, '');
const CREW_API_URL = (import.meta.env.VITE_CREW_API_URL || 'http://localhost:8090').replace(
  /\/+$/,
  '',
);
const LUMO_URL = (import.meta.env.VITE_LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(
  /\/+$/,
  '',
);
const LUMO_ORG_ID = (import.meta.env.VITE_LUMOAUTH_ORG_ID || '').trim();
const LUMO_CLIENT_ID = (import.meta.env.VITE_LUMOAUTH_CLIENT_ID || '').trim();

interface AuthControls {
  isSignedIn: boolean;
  displayName?: string;
  onSignIn?: () => void;
  onSignOut?: () => void;
  getToken?: () => Promise<string | null>;
}

/**
 * Wrapper used when LumoAuthProvider is mounted (VITE_LUMOAUTH_ORG_ID and
 * VITE_LUMOAUTH_CLIENT_ID are present).
 */
export function AuthenticatedResearchCrewApp() {
  const { isSignedIn, signInWithRedirect, signOut, getToken } = useAuth();
  const user = useUser();

  return (
    <ResearchCrewDashboard
      auth={{
        isSignedIn,
        displayName: user?.displayName || user?.email || undefined,
        onSignIn: () => signInWithRedirect(),
        onSignOut: () => void signOut({ afterSignOutUrl: '/' }),
        getToken,
      }}
    />
  );
}

/**
 * Fallback wrapper used during first-run setup before VITE_LUMOAUTH_CLIENT_ID is set.
 */
export function UnconfiguredResearchCrewApp() {
  return <ResearchCrewDashboard auth={{ isSignedIn: false }} />;
}

function ResearchCrewDashboard({ auth }: { auth: AuthControls }) {
  const [topic, setTopic] = useState('Q4 Nordic Battery Supply Chain');
  const [docHealth, setDocHealth] = useState<ServiceHealth | null>(null);
  const [crewHealth, setCrewHealth] = useState<ServiceHealth | null>(null);
  const [events, setEvents] = useState<ChainEvent[]>([]);
  const [reports, setReports] = useState<MarketReport[]>([]);
  const [agents, setAgents] = useState<AgentSnapshot[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<FlowStep[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    try {
      const [docRes, crewRes, feedRes] = await Promise.allSettled([
        fetch(`${DOC_SERVICE_URL}/health`),
        fetch(`${CREW_API_URL}/health`),
        fetch(`${DOC_SERVICE_URL}/api/chain-events`),
      ]);

      if (docRes.status === 'fulfilled' && docRes.value.ok) {
        setDocHealth((await docRes.value.json()) as ServiceHealth);
      } else {
        setDocHealth(null);
      }

      if (crewRes.status === 'fulfilled' && crewRes.value.ok) {
        setCrewHealth((await crewRes.value.json()) as ServiceHealth);
      } else {
        setCrewHealth(null);
      }

      if (feedRes.status === 'fulfilled' && feedRes.value.ok) {
        const feed = (await feedRes.value.json()) as ChainFeedResponse;
        setEvents(feed.events ?? []);
        setReports(feed.reports ?? []);
        setAgents(feed.agents ?? []);
        if ((feed.events ?? []).length > 0) {
          setSelectedEventId((prev) =>
            prev && feed.events.some((e) => e.id === prev) ? prev : feed.events[0].id,
          );
        }
      }
    } catch {
      // Local services may still be starting up.
    }
  }, []);

  useEffect(() => {
    void refreshData();
    const interval = setInterval(() => void refreshData(), 4000);
    return () => clearInterval(interval);
  }, [refreshData]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? events[0] ?? null,
    [events, selectedEventId],
  );

  // Merge crew orchestration steps with the Go document service verification steps.
  const combinedSteps = useMemo(() => {
    const out: FlowStep[] = [...liveSteps];
    const seen = new Set(out.map((s) => s.id));
    if (selectedEvent?.steps) {
      for (const s of selectedEvent.steps) {
        if (!seen.has(s.id)) {
          out.push(s);
          seen.add(s.id);
        }
      }
    }
    return out;
  }, [liveSteps, selectedEvent]);

  const resolveAnalystToken = async (): Promise<string | undefined> => {
    if (auth.isSignedIn && auth.getToken) {
      const token = await auth.getToken();
      if (token) return token;
    }
    return undefined;
  };

  const handleRunResearch = async () => {
    setBusyAction('research');
    setBannerError(null);
    try {
      const userAccessToken = await resolveAnalystToken();
      const resp = await fetch(`${CREW_API_URL}/api/run-research`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic,
          userAccessToken,
          includeWriterDenial: false,
        }),
      });
      const body = (await resp.json()) as { detail?: string; steps?: FlowStep[] };
      if (!resp.ok) {
        throw new Error(body.detail || `Crew API returned HTTP ${resp.status}`);
      }
      setLiveSteps(body.steps ?? []);
      await refreshData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Research run failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestWriterRead = async () => {
    setBusyAction('writer-denial');
    setBannerError(null);
    try {
      const userAccessToken = await resolveAnalystToken();
      const resp = await fetch(`${CREW_API_URL}/api/test-writer-read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: 'DOC-2026-041',
          userAccessToken,
        }),
      });
      const body = (await resp.json()) as { detail?: string; steps?: FlowStep[] };
      if (!resp.ok) {
        throw new Error(body.detail || `Crew API returned HTTP ${resp.status}`);
      }
      setLiveSteps((prev) => [...prev, ...(body.steps ?? [])]);
      await refreshData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Writer denial test failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClear = async () => {
    await fetch(`${DOC_SERVICE_URL}/api/chain-events`, { method: 'DELETE' }).catch(() => undefined);
    setEvents([]);
    setReports([]);
    setLiveSteps([]);
    setSelectedEventId(null);
  };

  const allowedCount = events.filter((e) => e.allowed).length;
  const deniedCount = events.filter((e) => !e.allowed).length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Bot size={20} aria-hidden="true" />
          </div>
          <div>
            <h1>Northwind Labs — Research Crew</h1>
            <p>Multi-agent RFC 8693 delegation, narrowed scopes, A2A cards, and transaction tokens</p>
          </div>
        </div>

        <div className="topbar-actions">
          <span className={`pill ${docHealth ? 'pill--ok' : 'pill--err'}`}>
            Go Document Service: {docHealth ? 'online' : 'offline'}
          </span>
          <span className={`pill ${crewHealth ? 'pill--ok' : 'pill--err'}`}>
            CrewAI API: {crewHealth ? crewHealth.llmMode || 'online' : 'offline'}
          </span>
          {auth.isSignedIn ? (
            <>
              <span className="pill pill--ok">Analyst: {auth.displayName || 'Signed in'}</span>
              <button type="button" className="btn" onClick={auth.onSignOut}>
                <LogOut size={14} aria-hidden="true" /> Sign out
              </button>
            </>
          ) : (
            auth.onSignIn && (
              <button type="button" className="btn" onClick={auth.onSignIn}>
                <LogIn size={14} aria-hidden="true" /> Sign in as analyst
              </button>
            )
          )}
        </div>
      </header>

      <ConfigCheck
        lumoUrl={LUMO_URL}
        orgId={LUMO_ORG_ID}
        clientId={LUMO_CLIENT_ID}
        docHealth={docHealth}
        crewHealth={crewHealth}
      />

      <section className="card" style={{ marginBottom: 20 }}>
        <div className="controls-bar" style={{ marginBottom: 0 }}>
          <input
            type="text"
            className="topic-input"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            aria-label="Market research topic"
            placeholder="Enter a market research topic"
          />
          <button
            type="button"
            className="btn btn--primary"
            disabled={busyAction !== null || !crewHealth}
            onClick={handleRunResearch}
          >
            <Play size={15} aria-hidden="true" />
            {busyAction === 'research' ? 'Running research crew…' : 'Request market report'}
          </button>
          <button
            type="button"
            className="btn btn--danger"
            disabled={busyAction !== null || !crewHealth}
            onClick={handleTestWriterRead}
          >
            <ShieldBan size={15} aria-hidden="true" />
            {busyAction === 'writer-denial' ? 'Testing refusal…' : 'Ask Writer to read document'}
          </button>
          <button type="button" className="btn" onClick={() => void refreshData()}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </button>
          {events.length > 0 && (
            <button type="button" className="btn" onClick={handleClear}>
              <Trash2 size={14} aria-hidden="true" /> Clear
            </button>
          )}
        </div>
        {!auth.isSignedIn && crewHealth && !crewHealth.hasUserToken && (
          <p className="muted" style={{ margin: '10px 0 0' }}>
            Sign in as an analyst above, or run <code>npm run signin</code> and place{' '}
            <code>USER_ACCESS_TOKEN</code> in <code>.env</code> so the Coordinator can exchange
            the analyst&apos;s token.
          </p>
        )}
        {bannerError && (
          <div className="denial-box" role="alert">
            {bannerError}
          </div>
        )}
      </section>

      <main className="workspace-grid">
        {/* Column 1: Observed request stream + Agent roster */}
        <div className="stack">
          <section className="card">
            <h2>
              <Activity size={17} aria-hidden="true" />
              Observed requests ({events.length})
            </h2>
            <div className="badge-row" style={{ marginBottom: 12 }}>
              <span className="badge badge--ok">{allowedCount} allowed</span>
              <span className="badge badge--err">{deniedCount} refused</span>
            </div>

            {events.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No requests recorded yet. Start a market report run to observe each narrowed token
                and internal transaction hop.
              </p>
            ) : (
              <ul className="event-list">
                {events.map((ev) => {
                  const caller = ev.actors[ev.actors.length - 1]?.label || ev.subject;
                  return (
                    <li key={ev.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedEventId(ev.id)}
                        className={`event-row ${
                          ev.allowed ? 'event-row--allowed' : 'event-row--denied'
                        } ${selectedEvent?.id === ev.id ? 'event-row--selected' : ''}`}
                      >
                        <div className="event-head">
                          <strong>{caller}</strong>
                          <span className={`badge ${ev.allowed ? 'badge--ok' : 'badge--err'}`}>
                            {ev.status}
                          </span>
                        </div>
                        <div className="mono muted">
                          {ev.method} {ev.path}
                        </div>
                        <div className="badge-row">
                          {ev.scopes.map((s) => (
                            <span key={s} className="badge">
                              {s}
                            </span>
                          ))}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="card">
            <h2>
              <Bot size={17} aria-hidden="true" />
              Crew agents, cards, and budgets
            </h2>
            <div className="stack" style={{ gap: 10 }}>
              {agents.map((agent) => {
                const used = Number(agent.budget?.tokens_used_today ?? 0);
                const limit = Number(agent.budget?.max_tokens_per_day ?? 0);
                const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
                return (
                  <div key={agent.key} className="agent-card">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <strong>{agent.name}</strong>
                      {agent.cardStatus && agent.cardStatus !== 'coordinator' && (
                        <span
                          className={`badge ${
                            agent.cardStatus === 'verified'
                              ? 'badge--ok'
                              : agent.cardStatus === 'invalid'
                                ? 'badge--err'
                                : 'badge--warn'
                          }`}
                        >
                          A2A card: {agent.cardStatus}
                        </span>
                      )}
                    </div>
                    {agent.id && <div className="mono muted">{agent.id}</div>}
                    <div className="badge-row">
                      {agent.capabilities.map((cap) => (
                        <span key={cap} className="badge">
                          {cap}
                        </span>
                      ))}
                    </div>
                    {limit > 0 && (
                      <div>
                        <div className="muted" style={{ fontSize: '0.75rem', marginBottom: 4 }}>
                          Daily token budget: {used.toLocaleString()} / {limit.toLocaleString()} ({pct}%)
                        </div>
                        <div className="meter-track">
                          <div className="meter-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Column 2: Selected delegation chain + latest report */}
        <div className="stack">
          {selectedEvent ? (
            <DelegationChain event={selectedEvent} />
          ) : (
            <section className="card">
              <h2>Delegation chain</h2>
              <p className="muted" style={{ margin: 0 }}>
                Select an observed request on the left—or request a market report—to inspect the
                verified Analyst -&gt; Coordinator -&gt; Specialist chain, narrowed scopes, and
                short-lived Transaction Token hops.
              </p>
            </section>
          )}

          {reports.length > 0 && (
            <section className="card">
              <h2>
                <FileText size={17} aria-hidden="true" />
                Published market report
              </h2>
              <div style={{ fontWeight: 600 }}>{reports[0].title}</div>
              <p className="muted" style={{ margin: '6px 0 10px' }}>
                {reports[0].summary}
              </p>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem' }}>
                {reports[0].findings.map((line, i) => (
                  <li key={i} style={{ marginBottom: 4 }}>
                    {line}
                  </li>
                ))}
              </ul>
              <div className="mono muted" style={{ marginTop: 10 }}>
                report={reports[0].id} · sub={reports[0].subject}
                {reports[0].traceId ? ` · trace=${reports[0].traceId}` : ''}
              </div>
            </section>
          )}
        </div>

        {/* Column 3: Interactive How This Works panel */}
        <HowThisWorks steps={combinedSteps} />
      </main>
    </div>
  );
}

export default AuthenticatedResearchCrewApp;
