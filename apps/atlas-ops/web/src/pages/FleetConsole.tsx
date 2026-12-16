import { useCallback, useEffect, useState } from 'react';
import { Activity, BellRing, OctagonX, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { SignedIn, SignedOut, useAuth, UserButton, useSignIn, useUser } from '@lumoauth/react';
import { BudgetLimits, type AgentBudget } from '../components/BudgetLimits';
import { HowThisWorks, type FlowStep } from '../components/HowThisWorks';
import { KillSwitchCard } from '../components/KillSwitchCard';

interface FleetAgent {
  agentId: string;
  name: string;
  description?: string;
  status: 'active' | 'suspended' | 'revoked';
  workloadIdentity?: string;
  dpopBoundAccessTokens?: boolean;
  budgetPolicy?: AgentBudget;
}

interface Deployment {
  service: string;
  current_revision: string;
  previous_revision: string;
  error_rate_pct: number;
  status: string;
}

interface Alert {
  id: string;
  summary: string;
  status: string;
}

interface SecurityEvent {
  id: string;
  event_type: string;
  subject?: string;
  state?: string;
  received_at: string;
}

interface Rollback {
  id: string;
  service: string;
  from_revision: string;
  to_revision: string;
  agent_id: string;
  approved_by?: string;
}

interface Overview {
  agents: FleetAgent[];
  deployments: Deployment[];
  alerts: Alert[];
  rollbacks: Rollback[];
  caep_events: SecurityEvent[];
  revoked: Array<{ subject: string; revoked_at: string; reason: string }>;
}

const API_URL = (import.meta.env.VITE_REMEDIATION_API_URL || 'http://localhost:8080').replace(/\/+$/, '');
// The audience of the access token: the remediation service accepts no other.
const API_RESOURCE = import.meta.env.VITE_REMEDIATION_RESOURCE_URI || 'https://remediation.northwind-labs.example.com';
const REFRESH_MS = 5000;

const INITIAL_STEPS: FlowStep[] = [
  {
    id: 'sign-in',
    title: 'Sign in',
    state: 'pending',
    note: 'The console uses the authorization code flow with PKCE. The access token is for the remediation service only.',
    docsHref: 'https://docs.lumoauth.dev/oauth/authorize',
  },
  {
    id: 'overview',
    title: 'Load the fleet',
    state: 'pending',
    request: { method: 'GET', url: `${API_URL}/api/fleet/overview` },
    note: 'The remediation service verifies the token and asks LumoAuth for the permission fleet.operate.',
    docsHref: 'https://docs.lumoauth.dev/agents/registry',
  },
  {
    id: 'alert',
    title: 'Trigger the alert',
    state: 'pending',
    request: { method: 'POST', url: `${API_URL}/api/fleet/alerts` },
    note: 'Release v2.14.3 breaks the checkout service. The triage agent reads this alert in its next run.',
    docsHref: 'https://docs.lumoauth.dev/agents/workload-federation',
  },
  {
    id: 'kill-switch',
    title: 'Suspend an agent or the fleet',
    state: 'pending',
    request: { method: 'POST', url: `${API_URL}/api/fleet/kill-switch` },
    note: 'LumoAuth revokes the tokens and sends a session-revoked event to the remediation service.',
    docsHref: 'https://docs.lumoauth.dev/agents/shared-signals',
  },
];

export default function FleetConsole() {
  const { isSignedIn, getToken } = useAuth();
  const { signInWithRedirect } = useSignIn();
  const user = useUser();

  const [overview, setOverview] = useState<Overview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<FlowStep[]>(INITIAL_STEPS);

  const updateStep = useCallback((id: string, patch: Partial<FlowStep>) => {
    setSteps((all) => all.map((step) => (step.id === id ? { ...step, ...patch } : step)));
  }, []);

  const callApi = useCallback(
    async <T,>(method: string, path: string): Promise<{ status: number; body: T; token: string }> => {
      const token = await getToken();
      if (!token) throw new Error('Your session ended. Sign in again.');
      const answer = await fetch(API_URL + path, { method, headers: { Authorization: `Bearer ${token}` } });
      const body = await answer.json();
      if (!answer.ok) throw new Error(`${answer.status} ${body.error}: ${body.error_description ?? ''}`);
      return { status: answer.status, body: body as T, token };
    },
    [getToken],
  );

  const load = useCallback(async () => {
    try {
      const { status, body, token } = await callApi<Overview>('GET', '/api/fleet/overview');
      setOverview(body);
      setError(null);
      updateStep('sign-in', { state: 'done', note: `Signed in as ${user?.email}.`, token });
      updateStep('overview', { state: 'done', status, error: undefined });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setOverview(null);
      setError(message);
      updateStep('overview', { state: 'failed', error: message });
    }
  }, [callApi, updateStep, user?.email]);

  useEffect(() => {
    if (!isSignedIn) return;
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [isSignedIn, load]);

  const act = async (stepId: string, name: string, path: string, note: string) => {
    setBusy(name);
    const request = { method: 'POST', url: API_URL + path };
    updateStep(stepId, { state: 'active', request, status: undefined, error: undefined });
    try {
      const { status } = await callApi('POST', path);
      updateStep(stepId, { state: 'done', status, note });
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      updateStep(stepId, { state: 'failed', error: message });
      setError(message);
    } finally {
      setBusy(null);
    }
  };

  const suspend = (agent: FleetAgent) =>
    act('kill-switch', agent.agentId, `/api/fleet/agents/${agent.agentId}/suspend`, `Suspended ${agent.name}.`);
  const resume = (agent: FleetAgent) =>
    act('kill-switch', agent.agentId, `/api/fleet/agents/${agent.agentId}/resume`, `Resumed ${agent.name}. Its old tokens stay refused.`);

  const fleetActive = overview?.agents.some((agent) => agent.status === 'active') ?? false;
  const openAlert = overview?.alerts.find((alert) => alert.status === 'open');

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <ShieldCheck size={20} color="#1d4ed8" aria-hidden="true" />
          <span>Atlas Ops</span>
          <span className="brand-sub">Northwind Labs</span>
        </div>
        <SignedIn>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button type="button" className="btn btn-sm" onClick={() => void load()}>
              <RefreshCw size={14} aria-hidden="true" />
              Refresh
            </button>
            <UserButton showName afterSignOutUrl="/" />
          </div>
        </SignedIn>
      </header>

      <div className="layout">
        <main className="stack">
          <SignedOut>
            <section className="card">
              <h1 className="card-title" style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>
                Fleet Console
              </h1>
              <p className="muted" style={{ marginTop: 0 }}>
                See what the agents of Atlas Ops do, and stop them with one switch. You need the role Fleet operator.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => signInWithRedirect({ resource: API_RESOURCE })}>
                Sign in
              </button>
            </section>
          </SignedOut>

          <SignedIn>
            {error && (
              <div className="danger-box" role="alert" style={{ marginTop: 0 }}>
                The remediation service refused the request. {error}
              </div>
            )}

            {overview && (
              <>
                <section className="card">
                  <div className="card-header">
                    <h2 className="card-title">
                      <Activity size={18} aria-hidden="true" />
                      Checkout service
                    </h2>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy === 'alert'}
                      onClick={() => void act('alert', 'alert', '/api/fleet/alerts', 'The alert is open. Start the triage agent now.')}
                    >
                      <BellRing size={14} aria-hidden="true" />
                      Trigger 03:00 alert
                    </button>
                  </div>
                  {openAlert && (
                    <p role="status" style={{ marginTop: 0 }}>
                      <code>{openAlert.id}</code> {openAlert.summary}
                    </p>
                  )}
                  <div className="grid-2">
                    {overview.deployments.map((deployment) => (
                      <div
                        key={deployment.service}
                        data-service={deployment.service}
                        style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '0.85rem', background: 'var(--bg)' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong>{deployment.service}</strong>
                          <span className={`badge ${deployment.status === 'healthy' ? 'badge-ok' : 'badge-danger'}`}>{deployment.status}</span>
                        </div>
                        <div className="muted" style={{ marginTop: 6, fontSize: '0.82rem' }}>
                          Release <code>{deployment.current_revision}</code>, {deployment.error_rate_pct.toFixed(1)}% errors
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="card">
                  <div className="card-header">
                    <h2 className="card-title">
                      <OctagonX size={18} color="#b91c1c" aria-hidden="true" />
                      Kill switch
                    </h2>
                    <span className={`badge ${fleetActive ? 'badge-ok' : 'badge-warn'}`}>{fleetActive ? 'Fleet running' : 'Fleet suspended'}</span>
                  </div>
                  <p className="muted" style={{ margin: 0 }}>
                    Stops every agent of Atlas Ops at once. Resume each agent below when the cause is clear.
                  </p>
                  <KillSwitchCard
                    title="entire fleet"
                    confirmPhrase="atlas-ops-fleet"
                    status={fleetActive ? 'active' : 'suspended'}
                    busy={busy === 'fleet'}
                    onSuspend={() => act('kill-switch', 'fleet', '/api/fleet/kill-switch', 'Suspended the fleet.')}
                  />
                </section>

                <section className="grid-2">
                  {overview.agents.map((agent) => (
                    <article className="card" key={agent.agentId} aria-label={agent.name}>
                      <div className="card-header">
                        <div>
                          <h3 className="card-title">{agent.name}</h3>
                          <code className="muted" style={{ fontSize: '0.78rem' }}>
                            {agent.agentId}
                          </code>
                        </div>
                        <span className={`badge ${agent.status === 'active' ? 'badge-ok' : 'badge-warn'}`}>{agent.status}</span>
                      </div>
                      <p className="muted" style={{ margin: '0 0 0.5rem', fontSize: '0.84rem' }}>
                        {agent.description}
                      </p>
                      <div className="muted" style={{ fontSize: '0.76rem', wordBreak: 'break-all' }}>
                        Runs as <code>{agent.workloadIdentity}</code>
                        {agent.dpopBoundAccessTokens && ', with tokens bound to its key'}
                      </div>
                      <BudgetLimits budget={agent.budgetPolicy} />
                      <KillSwitchCard
                        title={agent.name}
                        confirmPhrase={agent.name}
                        status={agent.status}
                        busy={busy === agent.agentId}
                        onSuspend={() => suspend(agent)}
                        onResume={() => resume(agent)}
                      />
                    </article>
                  ))}
                </section>

                <section className="card">
                  <div className="card-header">
                    <h2 className="card-title">Rollbacks</h2>
                  </div>
                  {overview.rollbacks.length === 0 ? (
                    <p className="muted" style={{ margin: 0 }}>
                      None yet.
                    </p>
                  ) : (
                    <table className="event-table">
                      <thead>
                        <tr>
                          <th>Service</th>
                          <th>Release</th>
                          <th>Agent</th>
                          <th>Approved by</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.rollbacks.map((rollback) => (
                          <tr key={rollback.id}>
                            <td>
                              <code>{rollback.service}</code>
                            </td>
                            <td>
                              <code>
                                {rollback.from_revision} → {rollback.to_revision}
                              </code>
                            </td>
                            <td>
                              <code>{rollback.agent_id}</code>
                            </td>
                            <td>{rollback.approved_by ? <code>{rollback.approved_by}</code> : 'No approval needed'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>

                <section className="card" aria-label="Security events">
                  <div className="card-header">
                    <h2 className="card-title">
                      <ShieldAlert size={18} aria-hidden="true" />
                      Security events from LumoAuth
                    </h2>
                    <span className="badge badge-neutral">{overview.revoked.length} revoked</span>
                  </div>
                  {overview.caep_events.length === 0 ? (
                    <p className="muted" style={{ margin: 0 }}>
                      None yet. Create the event stream in the portal, then send a verification event.
                    </p>
                  ) : (
                    <table className="event-table">
                      <thead>
                        <tr>
                          <th>Event</th>
                          <th>Subject</th>
                          <th>Received</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.caep_events.map((event) => (
                          <tr key={event.id}>
                            <td>
                              <code>{event.event_type}</code>
                            </td>
                            <td>
                              <code>{event.subject || event.state || '-'}</code>
                            </td>
                            <td className="muted">{new Date(event.received_at).toLocaleTimeString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              </>
            )}
          </SignedIn>
        </main>

        <HowThisWorks steps={steps} />
      </div>
    </div>
  );
}
