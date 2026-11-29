import { useCallback, useEffect, useState } from 'react';
import { Activity, BellRing, OctagonX, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { SignedIn, SignedOut, SignInButton, useAuth, UserButton, useUser } from '@lumoauth/react';
import { BudgetMeter, type AgentBudget } from '../components/BudgetMeter';
import { HowThisWorks, type FlowStep } from '../components/HowThisWorks';
import { KillSwitchCard } from '../components/KillSwitchCard';

interface FleetAgent {
  agentId: string;
  name: string;
  description?: string;
  status: 'active' | 'suspended' | 'revoked';
  identityType?: string;
  workloadIdentityProvider?: string;
  workloadIdentity?: string;
  dpopBoundAccessTokens?: boolean;
  budgetPolicy?: AgentBudget;
  budget?: AgentBudget;
}

interface DeploymentState {
  service: string;
  environment: string;
  current_revision: string;
  previous_revision: string;
  error_rate_pct: number;
  status: string;
}

interface SecurityEventLog {
  id: string;
  event_type: string;
  subject?: string;
  state?: string;
  received_at: string;
  docs_href: string;
}

interface RollbackRecord {
  id: string;
  incident_id: string;
  service: string;
  environment: string;
  from_revision: string;
  to_revision: string;
  agent_id: string;
  dpop_key_jkt: string;
  approved_by?: string;
  executed_at: string;
}

interface OverviewResponse {
  agents: FleetAgent[];
  deployments: DeploymentState[];
  rollbacks: RollbackRecord[];
  caep_events: SecurityEventLog[];
  revoked_cache: Array<{ subject: string; revoked_at: string; reason: string }>;
}

const API_URL = (import.meta.env.VITE_REMEDIATION_API_URL || 'http://localhost:8080').replace(/\/+$/, '');

const INITIAL_STEPS: FlowStep[] = [
  {
    id: 'sign-in',
    title: 'Operator signs in with LumoAuth PKCE',
    state: 'pending',
    note: 'The Fleet Console requests an OIDC access token to call the Go remediation service.',
    docsHref: 'https://docs.lumoauth.dev/oauth/authorize',
  },
  {
    id: 'fleet-overview',
    title: 'Load workload agents, daily budgets, and CAEP cache',
    state: 'pending',
    request: { method: 'GET', url: `${API_URL}/api/fleet/overview` },
    note: 'The Go service verifies your bearer token and reads agent status from the LumoAuth Admin API.',
    docsHref: 'https://docs.lumoauth.dev/agents/registry',
  },
  {
    id: 'trigger-alert',
    title: 'Trigger the 03:00 checkout error-rate alert',
    state: 'pending',
    request: { method: 'POST', url: `${API_URL}/api/alerts` },
    note: 'Marks checkout-staging and checkout-prod degraded on v2.14.3 so the triage and deploy agents can remediate.',
    docsHref: 'https://docs.lumoauth.dev/agents/workload-federation',
  },
  {
    id: 'kill-switch',
    title: 'Suspend the fleet and verify CAEP session-revoked propagation',
    state: 'pending',
    request: { method: 'POST', url: `${API_URL}/api/fleet/kill-switch` },
    note: 'Disables every Atlas Ops agent in LumoAuth and pushes a secevent+jwt CAEP signal to /ssf/events.',
    docsHref: 'https://docs.lumoauth.dev/agents/shared-signals',
  },
];

export default function FleetConsole() {
  const { isSignedIn, getToken } = useAuth();
  const user = useUser();

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [steps, setSteps] = useState<FlowStep[]>(INITIAL_STEPS);

  const updateStep = useCallback((id: string, patch: Partial<FlowStep>) => {
    setSteps((prev) => prev.map((step) => (step.id === id ? { ...step, ...patch } : step)));
  }, []);

  const loadOverview = useCallback(async () => {
    if (!isSignedIn) return;
    setLoading(true);
    setErrorMsg(null);
    updateStep('fleet-overview', { state: 'active', error: undefined });
    try {
      const token = await getToken();
      if (!token) throw new Error('No access token available for the signed-in session.');
      updateStep('sign-in', {
        state: 'done',
        note: `Signed in as ${user?.email ?? 'operator'}. Click below to decode the access token header and claims.`,
        token,
      });

      const res = await fetch(`${API_URL}/api/fleet/overview`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      const data = (await res.json()) as OverviewResponse & { error_description?: string };
      if (!res.ok) {
        throw new Error(data.error_description || `HTTP ${res.status}`);
      }
      setOverview(data);
      updateStep('fleet-overview', {
        state: 'done',
        status: res.status,
        note: `Loaded ${data.agents.length} workload agent(s), ${data.caep_events.length} CAEP event(s), and ${data.revoked_cache.length} revoked subject(s).`,
        token,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message);
      updateStep('fleet-overview', { state: 'failed', error: message });
    } finally {
      setLoading(false);
    }
  }, [getToken, isSignedIn, updateStep, user?.email]);

  useEffect(() => {
    if (isSignedIn) {
      void loadOverview();
    }
  }, [isSignedIn, loadOverview]);

  const handleTriggerAlert = async () => {
    setBusyAction('alert');
    updateStep('trigger-alert', { state: 'active', error: undefined });
    try {
      const res = await fetch(`${API_URL}/api/alerts`, { method: 'POST' });
      const data = (await res.json()) as { incident?: { id: string; summary: string } };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      updateStep('trigger-alert', {
        state: 'done',
        status: res.status,
        note: `Opened ${data.incident?.id ?? 'INC-0300'}: ${data.incident?.summary ?? 'Checkout error-rate spike'}.`,
      });
      await loadOverview();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      updateStep('trigger-alert', { state: 'failed', error: message });
      setErrorMsg(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSuspendOne = async (agentId: string) => {
    setBusyAction(agentId);
    try {
      const token = await getToken();
      const res = await fetch(`${API_URL}/api/fleet/agents/${encodeURIComponent(agentId)}/suspend`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token ?? ''}` },
      });
      if (!res.ok) throw new Error(`Suspend returned HTTP ${res.status}`);
      updateStep('kill-switch', {
        state: 'done',
        request: { method: 'POST', url: `${API_URL}/api/fleet/agents/${agentId}/suspend` },
        status: res.status,
        note: `Suspended ${agentId}. LumoAuth revoked its tokens and queued a CAEP session-revoked event.`,
      });
      await loadOverview();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message);
      updateStep('kill-switch', { state: 'failed', error: message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleResumeOne = async (agentId: string) => {
    setBusyAction(agentId);
    try {
      const token = await getToken();
      const res = await fetch(`${API_URL}/api/fleet/agents/${encodeURIComponent(agentId)}/resume`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token ?? ''}` },
      });
      if (!res.ok) throw new Error(`Resume returned HTTP ${res.status}`);
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleFleetKillSwitch = async () => {
    setBusyAction('fleet');
    updateStep('kill-switch', { state: 'active', error: undefined });
    try {
      const token = await getToken();
      const res = await fetch(`${API_URL}/api/fleet/kill-switch`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token ?? ''}` },
      });
      if (!res.ok) throw new Error(`Fleet kill switch returned HTTP ${res.status}`);
      updateStep('kill-switch', {
        state: 'done',
        request: { method: 'POST', url: `${API_URL}/api/fleet/kill-switch` },
        status: res.status,
        note: 'Suspended the entire Atlas Ops fleet. Revoked tokens stop working immediately via CAEP.',
      });
      await loadOverview();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message);
      updateStep('kill-switch', { state: 'failed', error: message });
    } finally {
      setBusyAction(null);
    }
  };

  const anyActiveAgent = (overview?.agents ?? []).some((a) => a.status === 'active');

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <ShieldCheck size={20} color="#1d4ed8" aria-hidden="true" />
          <span>Atlas Ops</span>
          <span className="brand-sub">Northwind Labs</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <SignedIn>
            <button type="button" className="btn btn-sm" onClick={() => void loadOverview()} disabled={loading}>
              <RefreshCw size={14} aria-hidden="true" />
              Refresh
            </button>
            <UserButton showName afterSignOutUrl="/" />
          </SignedIn>
          <SignedOut>
            <SignInButton />
          </SignedOut>
        </div>
      </header>

      <div className="layout">
        <main className="stack">
          <SignedOut>
            <section className="card">
              <h1 className="card-title" style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>
                Unattended agent fleet console
              </h1>
              <p className="muted" style={{ marginTop: 0 }}>
                Sign in with your Northwind Labs account to inspect workload-attested agents, monitor daily model
                budgets, watch CAEP revocation signals, and trigger the fleet kill switch.
              </p>
              <SignInButton />
            </section>
          </SignedOut>

          <SignedIn>
            {errorMsg && (
              <div className="danger-box" role="alert" style={{ marginTop: 0 }}>
                <strong>Remediation service error:</strong> {errorMsg}
              </div>
            )}

            {/* Deployments & Sample Alert */}
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">
                  <Activity size={18} aria-hidden="true" />
                  Checkout service deployments
                </h2>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busyAction === 'alert'}
                  onClick={() => void handleTriggerAlert()}
                >
                  <BellRing size={14} aria-hidden="true" />
                  {busyAction === 'alert' ? 'Triggering...' : 'Trigger 03:00 alert'}
                </button>
              </div>
              <div className="grid-2">
                {(overview?.deployments ?? []).map((dep) => (
                  <div
                    key={dep.service}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: '0.85rem',
                      background: 'var(--bg)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{dep.service}</strong>
                      <span className={`badge ${dep.status === 'healthy' ? 'badge-ok' : 'badge-danger'}`}>
                        {dep.status}
                      </span>
                    </div>
                    <div className="muted" style={{ marginTop: 6, fontSize: '0.82rem' }}>
                      Revision <code>{dep.current_revision}</code> (previous <code>{dep.previous_revision}</code>)
                      {' · '}5xx rate {dep.error_rate_pct.toFixed(1)}%
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Fleet Kill Switch */}
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">
                  <OctagonX size={18} color="#b91c1c" aria-hidden="true" />
                  Emergency fleet kill switch
                </h2>
                <span className={`badge ${anyActiveAgent ? 'badge-ok' : 'badge-warn'}`}>
                  {anyActiveAgent ? 'Fleet running' : 'Fleet suspended'}
                </span>
              </div>
              <p className="muted" style={{ margin: 0 }}>
                Suspends both workload agents in LumoAuth, revokes every issued DPoP token, and sends CAEP{' '}
                <code>session-revoked</code> signals to the remediation service.
              </p>
              <KillSwitchCard
                title="entire fleet"
                confirmPhrase="atlas-ops-fleet"
                status={anyActiveAgent ? 'active' : 'suspended'}
                busy={busyAction === 'fleet'}
                onSuspend={handleFleetKillSwitch}
              />
            </section>

            {/* Workload Agent Cards */}
            <section className="grid-2">
              {(overview?.agents ?? []).map((agent) => (
                <article className="card" key={agent.agentId}>
                  <div className="card-header">
                    <div>
                      <h3 className="card-title">{agent.name}</h3>
                      <div className="muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>
                        <code>{agent.agentId}</code>
                      </div>
                    </div>
                    <span
                      className={`badge ${
                        agent.status === 'active'
                          ? 'badge-ok'
                          : agent.status === 'suspended'
                            ? 'badge-warn'
                            : 'badge-danger'
                      }`}
                    >
                      {agent.status}
                    </span>
                  </div>

                  <p className="muted" style={{ margin: '0 0 0.5rem', fontSize: '0.84rem' }}>
                    {agent.description || 'Workload-attested agent with no stored secret.'}
                  </p>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                    {agent.workloadIdentityProvider && (
                      <span className="badge badge-neutral">Workload: {agent.workloadIdentityProvider}</span>
                    )}
                    {agent.dpopBoundAccessTokens && <span className="badge badge-ok">DPoP required</span>}
                  </div>

                  {agent.workloadIdentity && (
                    <div className="muted" style={{ fontSize: '0.76rem', marginTop: '0.5rem', wordBreak: 'break-all' }}>
                      Binding: <code>{agent.workloadIdentity}</code>
                    </div>
                  )}

                  <BudgetMeter budget={agent.budget ?? agent.budgetPolicy} />

                  <KillSwitchCard
                    title={agent.name}
                    confirmPhrase={agent.name}
                    status={agent.status}
                    busy={busyAction === agent.agentId}
                    onSuspend={() => handleSuspendOne(agent.agentId)}
                    onResume={() => handleResumeOne(agent.agentId)}
                  />
                </article>
              ))}
            </section>

            {/* Live CAEP Security Event Log & Rollbacks */}
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">
                  <ShieldAlert size={18} aria-hidden="true" />
                  Live CAEP security event log
                </h2>
                <span className="badge badge-neutral">
                  {overview?.revoked_cache.length ?? 0} in revocation cache
                </span>
              </div>

              {(overview?.caep_events ?? []).length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  No CAEP events received yet. Suspend an agent or run <code>npm run seed</code> with{' '}
                  <code>REMEDIATION_PUBLIC_URL</code> set to receive signed <code>secevent+jwt</code> events at{' '}
                  <code>/ssf/events</code>.
                </p>
              ) : (
                <table className="event-table">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Subject / State</th>
                      <th>Event JTI</th>
                      <th>Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview?.caep_events.map((ev) => (
                      <tr key={ev.id}>
                        <td>
                          <code>{ev.event_type}</code>
                        </td>
                        <td>
                          <code>{ev.subject || ev.state || '—'}</code>
                        </td>
                        <td className="muted">
                          <code>{ev.id.slice(0, 14)}</code>
                        </td>
                        <td className="muted">{new Date(ev.received_at).toLocaleTimeString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            {(overview?.rollbacks ?? []).length > 0 && (
              <section className="card">
                <div className="card-header">
                  <h2 className="card-title">Executed rollbacks</h2>
                </div>
                <table className="event-table">
                  <thead>
                    <tr>
                      <th>Service</th>
                      <th>Revision</th>
                      <th>Agent</th>
                      <th>Approved by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview?.rollbacks.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <code>{r.service}</code>
                        </td>
                        <td>
                          <code>
                            {r.from_revision} → {r.to_revision}
                          </code>
                        </td>
                        <td>
                          <code>{r.agent_id}</code>
                        </td>
                        <td>{r.approved_by ? <code>{r.approved_by}</code> : 'Autonomous (staging)'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </SignedIn>
        </main>

        <HowThisWorks steps={steps} />
      </div>
    </div>
  );
}
