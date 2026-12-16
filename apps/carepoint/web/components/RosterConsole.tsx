'use client';

import * as React from 'react';
import { Clock, KeyRound, Save } from 'lucide-react';
import { AppHeader } from './AppHeader';
import { HowThisWorks, type DecodedToken, type FlowStep } from './HowThisWorks';

interface StaffMember {
  key: string;
  name: string;
  attributes: {
    department: string;
    care_team: string;
    on_shift: boolean;
    break_glass_eligible: boolean;
  };
  stored: boolean;
}

interface RosterAnswer {
  ready?: boolean;
  staff?: StaffMember[];
  records?: number;
  claims?: DecodedToken | null;
  error_description?: string;
  error?: string;
}

export function RosterConsole({ region, orgId }: { region: 'EU' | 'US'; orgId: string }) {
  const [ready, setReady] = React.useState(false);
  const [staff, setStaff] = React.useState<StaffMember[]>([]);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(true);
  const [steps, setSteps] = React.useState<FlowStep[]>([]);

  React.useEffect(() => {
    void (async () => {
      const response = await fetch('/api/roster', { cache: 'no-store' });
      const body = (await response.json().catch(() => ({}))) as RosterAnswer;
      setBusy(false);
      if (!response.ok) {
        setError(body.error_description || body.error || `HTTP ${response.status}`);
        return;
      }
      setReady(body.ready === true);
      setStaff(body.staff ?? []);
    })();
  }, []);

  async function change(input: { person?: string; on_shift?: boolean }, done: string) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const response = await fetch('/api/roster', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const body = (await response.json().catch(() => ({}))) as RosterAnswer;
    setBusy(false);
    if (response.ok) {
      setStaff(body.staff ?? []);
      setNotice(done);
    } else {
      setError(body.error_description || body.error || `HTTP ${response.status}`);
      if (body.error === 'insufficient_scope') setReady(false);
    }
    setSteps((before) => [
      {
        id: `write-${Date.now()}`,
        title: input.person ? 'Store on_shift for one clinician' : 'Store all attributes',
        state: response.ok ? 'done' : 'failed',
        request: {
          method: 'PUT',
          url: `/orgs/${orgId}/api/v1/abac/users/{userId}/attributes/${input.person ? 'on_shift' : '{slug}'}`,
        },
        status: response.status,
        note: 'LumoAuth accepts this only from a signed-in administrator, never from an API key.',
        error: response.ok ? undefined : body.error_description,
        claims: body.claims,
        docsHref: 'https://docs.lumoauth.dev/authorization/attributes',
      },
      ...before,
    ]);
  }

  return (
    <div className="cp-shell">
      <AppHeader title="Staff Roster" region={region} current="/roster" />
      <div className="cp-layout">
        <main className="cp-stack">
          <section className="cp-card">
            <h2>Attributes of the clinicians</h2>
            <p className="cp-muted cp-small">
              The hospital decides who works where and when. LumoAuth stores these values as trusted
              attributes, and the policies read them there.
            </p>

            {staff.length > 0 && !ready && (
              <div className="cp-attr-box" style={{ background: '#fffbeb' }}>
                <p className="cp-small" style={{ marginTop: 0 }}>
                  Changes need a token with the scope <code>abac:write</code>. Your normal session
                  does not have it.
                </p>
                <a
                  className="cp-btn cp-btn-primary"
                  href="/api/auth/elevate?purpose=roster&return_to=/roster"
                >
                  <KeyRound size={14} aria-hidden="true" />
                  Sign in for roster changes
                </a>
              </div>
            )}

            {staff.length > 0 && (
              <>
                <table className="cp-table" style={{ marginTop: 12 }}>
                  <thead>
                    <tr>
                      <th>Clinician</th>
                      <th>Care team</th>
                      <th>Override allowed</th>
                      <th>On shift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {staff.map((person) => (
                      <tr key={person.key} data-person={person.key}>
                        <td>
                          <strong>{person.name}</strong>
                          <div className="cp-muted cp-small">{person.attributes.department}</div>
                        </td>
                        <td className="cp-mono">{person.attributes.care_team}</td>
                        <td>{person.attributes.break_glass_eligible ? 'yes' : 'no'}</td>
                        <td>
                          <div className="cp-inline">
                            <span
                              className={`cp-pill ${person.attributes.on_shift ? 'cp-pill-ok' : ''}`}
                            >
                              {person.attributes.on_shift ? 'on shift' : 'off shift'}
                            </span>
                            <button
                              type="button"
                              className="cp-btn"
                              disabled={!ready || busy || !person.stored}
                              onClick={() =>
                                void change(
                                  { person: person.key, on_shift: !person.attributes.on_shift },
                                  `${person.name} is now ${person.attributes.on_shift ? 'off' : 'on'} shift. The next decision of LumoAuth uses the new value.`,
                                )
                              }
                            >
                              <Clock size={13} aria-hidden="true" />
                              {person.attributes.on_shift ? 'End shift' : 'Start shift'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="cp-row" style={{ marginTop: 14 }}>
                  <span className="cp-muted cp-small">
                    {staff.every((person) => person.stored)
                      ? 'LumoAuth has these values.'
                      : 'Carepoint has not stored these values in LumoAuth since it started.'}
                  </span>
                  <button
                    type="button"
                    className="cp-btn cp-btn-primary"
                    disabled={!ready || busy}
                    onClick={() =>
                      void change(
                        {},
                        'LumoAuth stored the attributes of the clinicians and of the patient records.',
                      )
                    }
                  >
                    <Save size={14} aria-hidden="true" />
                    Store attributes in LumoAuth
                  </button>
                </div>
              </>
            )}
            {notice && (
              <p className="cp-small" role="status" style={{ color: '#15803d' }}>
                {notice}
              </p>
            )}
            {error && (
              <p className="cp-small" role="alert" style={{ color: '#b91c1c' }}>
                {error}
              </p>
            )}
          </section>
        </main>
        <HowThisWorks steps={steps} />
      </div>
    </div>
  );
}
