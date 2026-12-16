import * as React from 'react';
import { ExternalLink, Mail, RefreshCw, Share2, Trash2, Users, X } from 'lucide-react';
import {
  ApiRequestError,
  apiFetch,
  type FlowStep,
  type PersonDirectoryEntry,
  type ShareRecord,
  type TupleSpec,
} from '../lib/api';

interface ShareDialogProps {
  apiUrl: string;
  token: string | null;
  target: {
    namespace: 'folder' | 'document';
    id: string;
    name: string;
  };
  shares: ShareRecord[];
  people: PersonDirectoryEntry[];
  designGroupSlug: string;
  portalBase: string;
  onClose: () => void;
  onTrace: (steps: FlowStep[]) => void;
  onRefresh: () => void;
}

interface ShareResponse {
  share: ShareRecord;
  tuple: TupleSpec;
  activeInLumoAuth: boolean;
  portalSyncRequired: boolean;
  note: string;
  trace: FlowStep[];
}

interface RevokeResponse {
  share: ShareRecord;
  tuple: TupleSpec;
  stillActiveInLumoAuth: boolean;
  note: string;
  trace: FlowStep[];
}

interface GuestInviteResponse {
  sent: boolean;
  email: string;
  shareUrl: string;
  tuple: TupleSpec | null;
  activeInLumoAuth: boolean;
  trace: FlowStep[];
}

/**
 * Dialog for sharing a folder or document with a user or group userset
 * (`group:design-team#member`), revoking shares, and emailing a guest
 * magic-link invite. Surfaces exact Zanzibar tuple details and portal sync
 * links because LumoAuth authors tuples in the portal.
 */
export function ShareDialog({
  apiUrl,
  token,
  target,
  shares,
  people,
  designGroupSlug,
  portalBase,
  onClose,
  onTrace,
  onRefresh,
}: ShareDialogProps) {
  const [subjectKind, setSubjectKind] = React.useState<'group' | 'user'>('group');
  const [selectedUserId, setSelectedUserId] = React.useState<string>(
    people.find((p) => p.key === 'teammate')?.id || people[0]?.id || '',
  );
  const [groupSlug, setGroupSlug] = React.useState(designGroupSlug);
  const [relation, setRelation] = React.useState<'viewer' | 'editor'>('viewer');
  const [guestEmail, setGuestEmail] = React.useState(
    people.find((p) => p.key === 'guest')?.email || 'samira.reyes@partner-studio.example',
  );

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [tupleNotice, setTupleNotice] = React.useState<{
    tuple: TupleSpec;
    note: string;
    active: boolean;
    mode: 'add' | 'remove';
  } | null>(null);
  const [guestResult, setGuestResult] = React.useState<GuestInviteResponse | null>(null);
  // Repeats the last request, to see whether the portal change has arrived.
  const [recheck, setRecheck] = React.useState<(() => Promise<void>) | null>(null);

  async function recordShare(body: Record<string, string>) {
    setBusy(true);
    setError(null);
    setTupleNotice(null);
    setRecheck(() => () => recordShare(body));
    try {
      const { data } = await apiFetch<ShareResponse>(apiUrl, '/shares', {
        method: 'POST',
        token,
        body,
      });
      onTrace(data.trace);
      setTupleNotice({
        tuple: data.tuple,
        note: data.note,
        active: data.activeInLumoAuth,
        mode: 'add',
      });
      onRefresh();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        onTrace(err.trace);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Share request failed.');
      }
    } finally {
      setBusy(false);
    }
  }

  function handleAddShare(event: React.FormEvent) {
    event.preventDefault();
    void recordShare({
      object_namespace: target.namespace,
      object_id: target.id,
      relation,
      user_namespace: subjectKind,
      user_id: subjectKind === 'group' ? groupSlug.trim() : selectedUserId,
    });
  }

  async function handleRevoke(share: ShareRecord) {
    setBusy(true);
    setError(null);
    setTupleNotice(null);
    setRecheck(() => () => handleRevoke(share));
    try {
      const { data } = await apiFetch<RevokeResponse>(apiUrl, `/shares/${share.id}`, {
        method: 'DELETE',
        token,
      });
      onTrace(data.trace);
      setTupleNotice({
        tuple: data.tuple,
        note: data.note,
        active: data.stillActiveInLumoAuth,
        mode: 'remove',
      });
      onRefresh();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        onTrace(err.trace);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Could not revoke share.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSendGuestInvite(event: React.FormEvent) {
    event.preventDefault();
    if (target.namespace !== 'document') return;
    setBusy(true);
    setError(null);
    setGuestResult(null);
    try {
      const { data } = await apiFetch<GuestInviteResponse>(
        apiUrl,
        `/documents/${encodeURIComponent(target.id)}/guest-invite`,
        {
          method: 'POST',
          token,
          body: { email: guestEmail.trim() },
        },
      );
      onTrace(data.trace);
      setGuestResult(data);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        onTrace(err.trace);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Magic-link invite failed.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="share-title">
      <div className="modal-card">
        <header className="card-header">
          <div className="row-wrap">
            <Share2 size={16} aria-hidden="true" />
            <h2 id="share-title" style={{ margin: 0, fontSize: '1rem' }}>
              Share {target.namespace}: {target.name}
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onClose}
            aria-label="Close share dialog"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="card-body stack-md">
          <div className="muted" style={{ fontSize: '0.84rem' }}>
            Zanzibar object: <code>{`${target.namespace}:${target.id}`}</code>
            {target.namespace === 'folder' && (
              <span> — sharing a folder automatically grants access to every document inside it.</span>
            )}
          </div>

          {error && (
            <div className="callout callout-err" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={handleAddShare} className="stack-sm">
            <strong style={{ fontSize: '0.9rem' }}>Grant access via relationship tuple</strong>
            <div className="row-wrap">
              <button
                type="button"
                className={`btn btn-sm ${subjectKind === 'group' ? 'btn-primary' : ''}`}
                onClick={() => setSubjectKind('group')}
              >
                <Users size={14} aria-hidden="true" />
                Group userset (#member)
              </button>
              <button
                type="button"
                className={`btn btn-sm ${subjectKind === 'user' ? 'btn-primary' : ''}`}
                onClick={() => setSubjectKind('user')}
              >
                Individual user
              </button>
            </div>

            {subjectKind === 'group' ? (
              <div className="form-field" style={{ marginBottom: 0 }}>
                <label htmlFor="share-group-slug">Group slug (subject becomes group:&lt;slug&gt;#member)</label>
                <input
                  id="share-group-slug"
                  value={groupSlug}
                  onChange={(e) => setGroupSlug(e.target.value)}
                  required
                />
              </div>
            ) : (
              <div className="form-field" style={{ marginBottom: 0 }}>
                <label htmlFor="share-user-select">Person (LumoAuth user ID)</label>
                <select
                  id="share-user-select"
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  required
                >
                  {people.map((person) => (
                    <option key={person.key} value={person.id} disabled={!person.id}>
                      {person.name} — {person.role} {person.id ? `(${person.id.slice(0, 8)}…)` : '(run npm run seed)'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-field" style={{ marginBottom: 0 }}>
              <label htmlFor="share-relation-select">Relation</label>
              <select
                id="share-relation-select"
                value={relation}
                onChange={(e) => setRelation(e.target.value as 'viewer' | 'editor')}
              >
                <option value="viewer">viewer (read-only)</option>
                <option value="editor">editor (read + write; implies viewer)</option>
              </select>
            </div>

            <div className="row-wrap">
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                Record share &amp; check LumoAuth
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void recheck?.()}
                disabled={busy || !recheck || !tupleNotice}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Re-check with LumoAuth
              </button>
            </div>
          </form>

          {tupleNotice && (
            <div className={`callout ${tupleNotice.active && tupleNotice.mode === 'add' ? 'callout-ok' : 'callout-warn'} stack-sm`}>
              <div className="row-between">
                <strong>
                  {tupleNotice.mode === 'add'
                    ? tupleNotice.active
                      ? 'Tuple active in LumoAuth'
                      : 'Add tuple in LumoAuth portal'
                    : tupleNotice.active
                      ? 'Delete tuple in LumoAuth portal to finish revoking'
                      : 'Tuple removed in LumoAuth'}
                </strong>
              </div>
              <code style={{ wordBreak: 'break-all' }}>{tupleNotice.tuple.tuple}</code>
              <p style={{ margin: 0, fontSize: '0.82rem' }}>{tupleNotice.note}</p>
              <div className="row-wrap" style={{ fontSize: '0.78rem' }}>
                <span className="badge">Object: {tupleNotice.tuple.object}</span>
                <span className="badge">Relation: {tupleNotice.tuple.relation}</span>
                <span className="badge">Subject: {tupleNotice.tuple.subject}</span>
              </div>
              {portalBase && (
                <a
                  href={
                    tupleNotice.mode === 'add'
                      ? `${portalBase}/zanzibar/tuples/create`
                      : `${portalBase}/zanzibar/tuples`
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                  style={{ width: 'fit-content' }}
                >
                  Open LumoAuth Tuples page
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              )}
            </div>
          )}

          {target.namespace === 'document' && (
            <>
              <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: 0 }} />
              <form onSubmit={handleSendGuestInvite} className="stack-sm">
                <strong style={{ fontSize: '0.9rem' }}>Invite outside guest via magic link</strong>
                <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                  Calls <code>POST /orgs/{'{orgId}'}/api/v1/oauth/magic-link</code> so the guest
                  signs in without a password and lands back on this document.
                </p>
                <div className="form-field" style={{ marginBottom: 0 }}>
                  <label htmlFor="guest-email-input">Guest email address</label>
                  <input
                    id="guest-email-input"
                    type="email"
                    required
                    value={guestEmail}
                    onChange={(e) => setGuestEmail(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-sm" disabled={busy} style={{ width: 'fit-content' }}>
                  <Mail size={14} aria-hidden="true" />
                  Send magic sign-in link
                </button>
              </form>

              {guestResult && (
                <div className="callout callout-ok stack-sm">
                  <strong>Magic-link request accepted for {guestResult.email}</strong>
                  <span style={{ fontSize: '0.8rem' }}>
                    Return URL: <code>{guestResult.shareUrl}</code>
                  </span>
                  {!guestResult.tuple && (
                    <span style={{ fontSize: '0.8rem' }}>
                      LumoAuth mails the link only when the address belongs to a user of this
                      organization. Papertrail does not know this address, so share the document
                      with the person in the portal.
                    </span>
                  )}
                  {guestResult.tuple && (
                    <span style={{ fontSize: '0.8rem' }}>
                      Viewer tuple ({guestResult.activeInLumoAuth ? 'active' : 'add in portal'}):{' '}
                      <code>{guestResult.tuple.tuple}</code>
                    </span>
                  )}
                </div>
              )}
            </>
          )}

          <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: 0 }} />

          <div className="stack-sm">
            <strong style={{ fontSize: '0.9rem' }}>Tracked shares ({shares.length})</strong>
            {shares.length === 0 ? (
              <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                No shares recorded for this {target.namespace}.
              </p>
            ) : (
              shares.map((share) => {
                const subject =
                  `${share.user_namespace}:${share.user_id}` +
                  (share.user_relation ? `#${share.user_relation}` : '');
                return (
                  <div key={share.id} className="callout row-between">
                    <div style={{ display: 'grid', gap: 2 }}>
                      <div className="row-wrap">
                        <strong>{share.label}</strong>
                        <span className="badge badge-accent">{share.relation}</span>
                        {share.status !== 'active' && (
                          <span className="badge badge-warn">pending portal delete</span>
                        )}
                      </div>
                      <code style={{ fontSize: '0.75rem' }}>
                        {share.object_namespace}:{share.object_id}#{share.relation}@{subject}
                      </code>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busy}
                      onClick={() => void handleRevoke(share)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      Remove
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
