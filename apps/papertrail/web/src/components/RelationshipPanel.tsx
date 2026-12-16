import * as React from 'react';
import { ArrowDown, CheckCircle2, ExternalLink, GitBranch, Play, XCircle } from 'lucide-react';
import {
  ApiRequestError,
  apiFetch,
  type ExpandTreeNode,
  type ExplainResponse,
  type FlowStep,
  type PersonDirectoryEntry,
  type ReplayMatrixResponse,
} from '../lib/api';

interface RelationshipPanelProps {
  apiUrl: string;
  token: string | null;
  documentId: string;
  documentTitle: string;
  currentUserId: string;
  people: PersonDirectoryEntry[];
  portalBase: string;
  onTrace: (steps: FlowStep[]) => void;
}

function formatSubjectLabel(subject: string, people: PersonDirectoryEntry[]): string {
  if (subject.startsWith('user:')) {
    const uid = subject.slice(5);
    const match = people.find((p) => p.id === uid);
    if (match) return `${match.name} (${subject})`;
  }
  return subject;
}

function TreeNodeView({
  node,
  people,
  groupExpansions,
  depth = 0,
}: {
  node: ExpandTreeNode;
  people: PersonDirectoryEntry[];
  groupExpansions: Record<string, string[]>;
  depth?: number;
}) {
  return (
    <div
      style={{
        marginLeft: depth * 12,
        paddingLeft: depth > 0 ? 10 : 0,
        borderLeft: depth > 0 ? '2px solid var(--border)' : 'none',
        display: 'grid',
        gap: '0.35rem',
        marginTop: depth > 0 ? '0.35rem' : 0,
      }}
    >
      <div className="row-wrap" style={{ fontSize: '0.78rem' }}>
        <span className="badge">{node.type}</span>
        <code>
          {node.object}#{node.relation}
        </code>
      </div>

      {node.subjects.length > 0 && (
        <div className="row-wrap" style={{ paddingLeft: 6 }}>
          {node.subjects.map((subj) => (
            <div key={subj} className="stack-sm" style={{ gap: '0.2rem' }}>
              <span className="badge badge-ok">{formatSubjectLabel(subj, people)}</span>
              {groupExpansions[subj] && groupExpansions[subj].length > 0 && (
                <div className="row-wrap" style={{ paddingLeft: 8 }}>
                  <span className="muted" style={{ fontSize: '0.72rem' }}>
                    members:
                  </span>
                  {groupExpansions[subj].map((member) => (
                    <span key={member} className="badge badge-accent">
                      {formatSubjectLabel(member, people)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {node.children.map((child, idx) => (
        <TreeNodeView
          key={`${child.object}-${child.relation}-${idx}`}
          node={child}
          people={people}
          groupExpansions={groupExpansions}
          depth={depth + 1}
        />
      ))}
    </div>
  );
}

/**
 * Interactive Relationship Panel displayed next to each document.
 * Calls LumoAuth Zanzibar `check`, AuthZEN `evaluation`, and Zanzibar `expand`
 * to draw why any selected user can (or cannot) access the document, and runs
 * a boxcarred AuthZEN batch replay across every persona.
 */
export function RelationshipPanel({
  apiUrl,
  token,
  documentId,
  documentTitle,
  currentUserId,
  people,
  portalBase,
  onTrace,
}: RelationshipPanelProps) {
  const [selectedSubjectId, setSelectedSubjectId] = React.useState<string>(currentUserId);
  const [relation, setRelation] = React.useState<'viewer' | 'editor' | 'owner'>('viewer');
  const [explain, setExplain] = React.useState<ExplainResponse | null>(null);
  const [matrix, setMatrix] = React.useState<ReplayMatrixResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [matrixLoading, setMatrixLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Answers can arrive out of order: only the newest question may be drawn.
  const latestRequest = React.useRef(0);

  const runExplain = React.useCallback(
    async (subjectId: string, rel: 'viewer' | 'editor' | 'owner') => {
      if (!token || !documentId) return;
      const request = ++latestRequest.current;
      setLoading(true);
      setError(null);
      setExplain(null);
      try {
        const qs = new URLSearchParams({ subject_id: subjectId, relation: rel });
        const { data } = await apiFetch<ExplainResponse>(
          apiUrl,
          `/documents/${encodeURIComponent(documentId)}/explain?${qs.toString()}`,
          { token },
        );
        onTrace(data.trace);
        if (request === latestRequest.current) setExplain(data);
      } catch (err) {
        if (request !== latestRequest.current) return;
        if (err instanceof ApiRequestError) {
          onTrace(err.trace);
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : 'Explain request failed.');
        }
      } finally {
        if (request === latestRequest.current) setLoading(false);
      }
    },
    [apiUrl, token, documentId, onTrace],
  );

  React.useEffect(() => {
    setMatrix(null);
    void runExplain(selectedSubjectId || currentUserId, relation);
  }, [documentId, selectedSubjectId, relation, currentUserId, runExplain]);

  async function handleReplayMatrix() {
    if (!token) return;
    setMatrixLoading(true);
    setError(null);
    try {
      const { data } = await apiFetch<ReplayMatrixResponse>(apiUrl, '/authz/replay-matrix', {
        method: 'POST',
        token,
        body: { document_id: documentId, relation },
      });
      setMatrix(data);
      onTrace(data.trace);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        onTrace(err.trace);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Batch replay failed.');
      }
    } finally {
      setMatrixLoading(false);
    }
  }

  const subjectOptions = React.useMemo(() => {
    const list: Array<{ id: string; label: string }> = [
      { id: currentUserId, label: `Current session (user:${currentUserId.slice(0, 8)}…)` },
    ];
    for (const person of people) {
      if (!person.id || person.id === currentUserId) continue;
      list.push({ id: person.id, label: `${person.name} — ${person.role}` });
    }
    return list;
  }, [currentUserId, people]);

  return (
    <section className="card" aria-labelledby="relationship-panel-title">
      <header className="card-header">
        <div className="row-wrap">
          <GitBranch size={16} aria-hidden="true" />
          <h2 id="relationship-panel-title" style={{ margin: 0, fontSize: '0.95rem' }}>
            Who can access &amp; why
          </h2>
        </div>
        <span className="badge">Zanzibar + AuthZEN</span>
      </header>

      <div className="card-body stack-md">
        <div style={{ fontSize: '0.82rem' }} className="muted">
          Inspecting <strong>{documentTitle}</strong> (<code>document:{documentId}</code>)
        </div>

        <div className="stack-sm">
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="replay-person-select">Replay check as person</label>
            <select
              id="replay-person-select"
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
            >
              {subjectOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="row-wrap">
            {(['viewer', 'editor', 'owner'] as const).map((rel) => (
              <button
                key={rel}
                type="button"
                className={`btn btn-sm ${relation === rel ? 'btn-primary' : ''}`}
                onClick={() => setRelation(rel)}
              >
                {rel}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void runExplain(selectedSubjectId, relation)}
              disabled={loading}
            >
              <Play size={12} aria-hidden="true" />
              Replay
            </button>
          </div>
        </div>

        {error && (
          <div className="callout callout-err" role="alert">
            {error}
          </div>
        )}

        {explain && (
          <>
            <div className={`callout ${explain.allowed ? 'callout-ok' : 'callout-err'} stack-sm`}>
              <div className="row-between">
                <div className="row-wrap">
                  {explain.allowed ? (
                    <CheckCircle2 size={16} aria-hidden="true" />
                  ) : (
                    <XCircle size={16} aria-hidden="true" />
                  )}
                  <strong>
                    {explain.allowed ? 'Allowed' : 'Denied'} ({explain.relation})
                  </strong>
                </div>
                <span className="badge">
                  AuthZEN: {explain.authzen.decision ? 'true' : 'false'}
                </span>
              </div>
              <span style={{ fontSize: '0.78rem' }}>
                {formatSubjectLabel(explain.subject, people)} on <code>{explain.object}</code>
              </span>
            </div>

            <div>
              <strong style={{ fontSize: '0.84rem' }}>Permission path</strong>
              {explain.paths.length > 0 ? (
                explain.paths.map((path, pathIdx) => (
                  <div key={pathIdx} className="path-chain">
                    {path.map((hop, hopIdx) => (
                      <React.Fragment key={`${hop.object}-${hop.relation}-${hopIdx}`}>
                        <div className="path-node">
                          <code style={{ background: '#fff' }}>
                            {hop.nodeType === 'subject'
                              ? formatSubjectLabel(hop.object, people)
                              : hop.object}
                          </code>
                          <span className="badge badge-accent">
                            {hop.relation === 'direct_subject' ? 'subject' : hop.relation}
                          </span>
                        </div>
                        {hopIdx < path.length - 1 && (
                          <div className="path-arrow" aria-hidden="true">
                            <ArrowDown size={13} />
                          </div>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                ))
              ) : (
                <p className="muted" style={{ margin: '0.35rem 0 0', fontSize: '0.8rem' }}>
                  No graph path connects this person to{' '}
                  <code>
                    {explain.object}#{explain.relation}
                  </code>
                  .
                </p>
              )}
            </div>

            <div>
              <strong style={{ fontSize: '0.84rem' }}>
                Zanzibar <code>expand</code> userset tree
              </strong>
              <div
                className="callout"
                style={{ marginTop: '0.4rem', background: '#fff', overflowX: 'auto' }}
              >
                <TreeNodeView
                  node={explain.tree}
                  people={people}
                  groupExpansions={explain.groupExpansions}
                />
              </div>
            </div>
          </>
        )}

        <div className="stack-sm">
          <div className="row-between">
            <strong style={{ fontSize: '0.84rem' }}>AuthZEN batch replay</strong>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleReplayMatrix()}
              disabled={matrixLoading}
            >
              {matrixLoading ? 'Running…' : `Check everyone (${relation})`}
            </button>
          </div>
          {matrix && (
            <div className="stack-sm">
              {matrix.results.map((row) => (
                <div key={row.id} className="callout row-between" style={{ padding: '0.45rem 0.65rem' }}>
                  <div style={{ fontSize: '0.8rem' }}>
                    <strong>{row.name}</strong>{' '}
                    <span className="muted">({row.role})</span>
                  </div>
                  <span className={`badge ${row.decision ? 'badge-ok' : 'badge-err'}`}>
                    {row.decision ? 'allow' : 'deny'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {portalBase && (
          <a
            href={`${portalBase}/zanzibar/tester`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-sm btn-ghost"
            style={{ width: 'fit-content' }}
          >
            Open Relationships Tester in LumoAuth portal
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    </section>
  );
}
