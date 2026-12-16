import * as React from 'react';
import {
  FileText,
  Folder,
  FolderPlus,
  MessageSquare,
  Plus,
  Save,
  Share2,
} from 'lucide-react';
import { SignedIn, SignedOut, useAuth, useUser } from '@lumoauth/react';
import { AccountBar } from './components/AccountBar';
import { ConfigCheck } from './components/ConfigCheck';
import { HowThisWorks } from './components/HowThisWorks';
import { RelationshipPanel } from './components/RelationshipPanel';
import { ShareDialog } from './components/ShareDialog';
import { SignInPanel } from './components/SignInPanel';
import { forgetTargetDoc, readTargetDoc } from './lib/target-doc';
import {
  ApiRequestError,
  apiFetch,
  type DocumentDetailResponse,
  type DocumentSummary,
  type FlowStep,
  type HealthResponse,
  type TupleSpec,
  type WorkspaceResponse,
} from './lib/api';
import type { AppConfig } from './lib/config';

interface AppProps {
  config: AppConfig;
}

export default function App({ config }: AppProps) {
  const [health, setHealth] = React.useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = React.useState<string | null>(null);
  const [targetDocId] = React.useState(readTargetDoc);

  React.useEffect(() => {
    let cancelled = false;
    apiFetch<HealthResponse>(config.apiUrl, '/health')
      .then(({ data }) => {
        if (!cancelled) {
          setHealth(data);
          setHealthError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setHealthError(err instanceof Error ? err.message : 'Unable to reach API.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [config.apiUrl]);

  if (health && !health.configured) {
    return <ConfigCheck config={config} apiHealth={health} apiError={healthError} />;
  }

  return (
    <>
      <SignedOut>
        <SignInPanel
          apiAudience={config.apiAudience}
          demoEmails={config.demoEmails}
          guestDocId={targetDocId}
        />
      </SignedOut>
      <SignedIn>
        <WorkspaceShell config={config} initialDocId={targetDocId} />
      </SignedIn>
    </>
  );
}

function WorkspaceShell({
  config,
  initialDocId,
}: {
  config: AppConfig;
  initialDocId: string | null;
}) {
  const user = useUser();
  const { getToken } = useAuth();

  const [accessToken, setAccessToken] = React.useState<string | null>(null);
  const [workspace, setWorkspace] = React.useState<WorkspaceResponse | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = React.useState(false);
  const [workspaceError, setWorkspaceError] = React.useState<string | null>(null);

  const [selectedDocId, setSelectedDocId] = React.useState<string | null>(initialDocId);
  const [docDetail, setDocDetail] = React.useState<DocumentDetailResponse | null>(null);
  const [docDenied, setDocDenied] = React.useState<string | null>(null);
  const [docLoading, setDocLoading] = React.useState(false);

  const [draftTitle, setDraftTitle] = React.useState('');
  const [draftContent, setDraftContent] = React.useState('');
  const [saveBanner, setSaveBanner] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [commentBody, setCommentBody] = React.useState('');
  const [commentError, setCommentError] = React.useState<string | null>(null);

  const [shareTarget, setShareTarget] = React.useState<{
    namespace: 'folder' | 'document';
    id: string;
    name: string;
  } | null>(null);

  const [creatingDocFolderId, setCreatingDocFolderId] = React.useState<string | null>(null);
  const [newDocTitle, setNewDocTitle] = React.useState('');
  const [newFolderName, setNewFolderName] = React.useState('');
  const [showNewFolderForm, setShowNewFolderForm] = React.useState(false);
  const [createdTuplesNotice, setCreatedTuplesNotice] = React.useState<{
    note: string;
    tuples: TupleSpec[];
  } | null>(null);

  const [traceSteps, setTraceSteps] = React.useState<FlowStep[]>([]);
  const [showHowThisWorks, setShowHowThisWorks] = React.useState(true);

  const appendTrace = React.useCallback((incoming: FlowStep[]) => {
    if (!incoming || incoming.length === 0) return;
    setTraceSteps((prev) => [...incoming, ...prev].slice(0, 30));
  }, []);

  const loadWorkspace = React.useCallback(async () => {
    setWorkspaceLoading(true);
    setWorkspaceError(null);
    try {
      const token = await getToken();
      setAccessToken(token);
      const { data } = await apiFetch<WorkspaceResponse>(config.apiUrl, '/workspace', { token });
      setWorkspace(data);
      appendTrace(data.trace);

      setSelectedDocId((current) => {
        // Keep the open document, also when access to it just ended: the next
        // request then shows the refusal.
        return current ?? data.documents[0]?.id ?? null;
      });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        appendTrace(err.trace);
        setWorkspaceError(err.message);
      } else {
        setWorkspaceError(err instanceof Error ? err.message : 'Could not load workspace.');
      }
    } finally {
      setWorkspaceLoading(false);
    }
  }, [config.apiUrl, getToken, appendTrace]);

  React.useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  React.useEffect(forgetTargetDoc, []);

  const loadDocument = React.useCallback(
    async (docId: string) => {
      setDocLoading(true);
      setDocDenied(null);
      setSaveBanner(null);
      setCommentError(null);
      try {
        const token = await getToken();
        setAccessToken(token);
        const { data } = await apiFetch<DocumentDetailResponse>(
          config.apiUrl,
          `/documents/${encodeURIComponent(docId)}`,
          { token },
        );
        setDocDetail(data);
        setDraftTitle(data.document.title);
        setDraftContent(data.document.content);
        appendTrace(data.trace);
      } catch (err) {
        setDocDetail(null);
        if (err instanceof ApiRequestError) {
          appendTrace(err.trace);
          setDocDenied(err.message);
        } else {
          setDocDenied(err instanceof Error ? err.message : 'Could not open document.');
        }
      } finally {
        setDocLoading(false);
      }
    },
    [config.apiUrl, getToken, appendTrace],
  );

  React.useEffect(() => {
    if (selectedDocId) {
      void loadDocument(selectedDocId);
    }
  }, [selectedDocId, loadDocument]);

  async function handleSaveDocument() {
    if (!selectedDocId) return;
    setSaving(true);
    setSaveBanner(null);
    try {
      const token = await getToken();
      const { data } = await apiFetch<{
        document: DocumentDetailResponse['document'];
        saved: boolean;
        trace: FlowStep[];
      }>(config.apiUrl, `/documents/${encodeURIComponent(selectedDocId)}`, {
        method: 'PUT',
        token,
        body: { title: draftTitle, content: draftContent },
      });
      appendTrace(data.trace);
      setDocDetail((prev) => (prev ? { ...prev, document: data.document } : prev));
      setSaveBanner('Saved after LumoAuth confirmed editor access.');
      void loadWorkspace();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        appendTrace(err.trace);
        setSaveBanner(`Denied (${err.status}): ${err.message}`);
      } else {
        setSaveBanner(err instanceof Error ? err.message : 'Save failed.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleAddComment(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedDocId || !commentBody.trim()) return;
    setCommentError(null);
    try {
      const token = await getToken();
      const { data } = await apiFetch<{
        comment: DocumentDetailResponse['comments'][number];
        trace: FlowStep[];
      }>(config.apiUrl, `/documents/${encodeURIComponent(selectedDocId)}/comments`, {
        method: 'POST',
        token,
        body: { body: commentBody.trim() },
      });
      appendTrace(data.trace);
      setDocDetail((prev) =>
        prev ? { ...prev, comments: [...prev.comments, data.comment] } : prev,
      );
      setCommentBody('');
    } catch (err) {
      if (err instanceof ApiRequestError) {
        appendTrace(err.trace);
        setCommentError(err.message);
      } else {
        setCommentError(err instanceof Error ? err.message : 'Could not post comment.');
      }
    }
  }

  async function handleCreateFolder(event: React.FormEvent) {
    event.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      const token = await getToken();
      const { data } = await apiFetch<{
        folder: { id: string; name: string };
        requiredTuples: TupleSpec[];
        note: string;
        trace: FlowStep[];
      }>(config.apiUrl, '/folders', {
        method: 'POST',
        token,
        body: { name: newFolderName.trim(), description: '' },
      });
      appendTrace(data.trace);
      setNewFolderName('');
      setShowNewFolderForm(false);
      setCreatedTuplesNotice({ note: data.note, tuples: data.requiredTuples });
      void loadWorkspace();
    } catch (err) {
      if (err instanceof ApiRequestError) appendTrace(err.trace);
      setWorkspaceError(err instanceof Error ? err.message : 'Could not create folder.');
    }
  }

  async function handleCreateDocument(event: React.FormEvent) {
    event.preventDefault();
    if (!creatingDocFolderId || !newDocTitle.trim()) return;
    try {
      const token = await getToken();
      const { data } = await apiFetch<{
        document: { id: string; title: string };
        requiredTuples: TupleSpec[];
        note: string;
        trace: FlowStep[];
      }>(config.apiUrl, '/documents', {
        method: 'POST',
        token,
        body: {
          folder_id: creatingDocFolderId,
          title: newDocTitle.trim(),
          content: `# ${newDocTitle.trim()}\n\nDraft document inside folder:${creatingDocFolderId}.`,
        },
      });
      appendTrace(data.trace);
      setCreatingDocFolderId(null);
      setNewDocTitle('');
      setCreatedTuplesNotice({ note: data.note, tuples: data.requiredTuples });
      void loadWorkspace();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        appendTrace(err.trace);
      }
      setWorkspaceError(err instanceof Error ? err.message : 'Could not create document.');
    }
  }

  const currentUserId = String(user?.id ?? workspace?.caller?.sub ?? '');
  // Documents that were shared without their folder.
  const sharedDocs = (workspace?.documents ?? []).filter(
    (doc) => !workspace?.folders.some((folder) => folder.id === doc.folder_id),
  );
  const renderDocuments = (docs: DocumentSummary[]) => (
    <ul className="doc-list">
      {docs.map((doc) => (
        <li key={doc.id}>
          <button
            type="button"
            className={`doc-item-btn ${selectedDocId === doc.id ? 'active' : ''}`}
            onClick={() => setSelectedDocId(doc.id)}
          >
            <span className="row-wrap" style={{ minWidth: 0 }}>
              <FileText size={14} aria-hidden="true" />
              <span>{doc.title}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  const selectedSummary = workspace?.documents.find((d) => d.id === selectedDocId) ?? null;

  return (
    <>
      <AccountBar
        orgId={config.orgId}
        onRefresh={() => {
          void loadWorkspace();
          if (selectedDocId) void loadDocument(selectedDocId);
        }}
        refreshing={workspaceLoading}
        showHowThisWorks={showHowThisWorks}
        onToggleHowThisWorks={() => setShowHowThisWorks((v) => !v)}
        stepCount={traceSteps.length}
      />

      <main className="workspace-shell">
        {/* Left column: Folder tree */}
        <aside className="card">
          <div className="card-header">
            <h2 style={{ margin: 0, fontSize: '0.94rem' }}>Folders &amp; Documents</h2>
            {workspace?.canCreateFolders && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                title="New folder"
                onClick={() => setShowNewFolderForm((v) => !v)}
              >
                <FolderPlus size={15} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="card-body stack-sm">
            {workspaceError && (
              <div className="callout callout-err" role="alert">
                {workspaceError}
              </div>
            )}

            {showNewFolderForm && (
              <form onSubmit={handleCreateFolder} className="callout stack-sm">
                <div className="form-field" style={{ marginBottom: 0 }}>
                  <label htmlFor="new-folder-name">Folder name</label>
                  <input
                    id="new-folder-name"
                    placeholder="Product RFCs"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    required
                  />
                </div>
                <div className="row-wrap">
                  <button type="submit" className="btn btn-primary btn-sm">
                    Create
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setShowNewFolderForm(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {workspace?.folders.map((folder) => {
              const folderDocs = workspace.documents.filter((d) => d.folder_id === folder.id);
              return (
                <div key={folder.id} className="folder-group">
                  <div className="folder-row">
                    <div className="row-wrap" style={{ minWidth: 0 }}>
                      <Folder size={15} aria-hidden="true" />
                      <span>{folder.name}</span>
                      {folder.access.editor ? (
                        <span className="badge badge-ok">edit</span>
                      ) : (
                        <span className="badge badge-accent">view</span>
                      )}
                    </div>
                    <div className="row-wrap" style={{ gap: '0.2rem' }}>
                      {folder.access.editor && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: '0.2rem 0.35rem' }}
                          title="New document in folder"
                          onClick={() => setCreatingDocFolderId(folder.id)}
                        >
                          <Plus size={13} aria-hidden="true" />
                        </button>
                      )}
                      {folder.access.editor && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: '0.2rem 0.35rem' }}
                          title="Share folder"
                          onClick={() =>
                            setShareTarget({ namespace: 'folder', id: folder.id, name: folder.name })
                          }
                        >
                          <Share2 size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {creatingDocFolderId === folder.id && (
                    <form onSubmit={handleCreateDocument} className="callout stack-sm" style={{ margin: '0.35rem 0' }}>
                      <input
                        placeholder="Document title"
                        value={newDocTitle}
                        onChange={(e) => setNewDocTitle(e.target.value)}
                        required
                      />
                      <div className="row-wrap">
                        <button type="submit" className="btn btn-primary btn-sm">
                          Create doc
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setCreatingDocFolderId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {renderDocuments(folderDocs)}
                </div>
              );
            })}

            {sharedDocs.length > 0 && (
              <div className="folder-group">
                <div className="folder-row">
                  <div className="row-wrap">
                    <Share2 size={15} aria-hidden="true" />
                    <span>Shared with me</span>
                  </div>
                </div>
                {renderDocuments(sharedDocs)}
              </div>
            )}

            {workspace && (
              <div className="callout" style={{ fontSize: '0.78rem' }}>
                <strong>Signed in as:</strong> {user?.displayName || user?.email}
                <br />
                <span className="muted">
                  Group RBAC <code>papertrail.documents.comment</code>:{' '}
                  <strong>{workspace.canComment ? 'allowed' : 'not held'}</strong>
                </span>
              </div>
            )}
          </div>
        </aside>

        {/* Center column: Document viewer / editor + comments */}
        <section className="stack-md">
          {createdTuplesNotice && (
            <div className="callout callout-warn stack-sm">
              <div className="row-between">
                <strong>Add new Zanzibar tuples in the LumoAuth portal</strong>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setCreatedTuplesNotice(null)}
                >
                  Dismiss
                </button>
              </div>
              <p style={{ margin: 0, fontSize: '0.83rem' }}>{createdTuplesNotice.note}</p>
              {createdTuplesNotice.tuples.map((t) => (
                <code key={t.tuple} style={{ wordBreak: 'break-all' }}>
                  {t.tuple}
                </code>
              ))}
              {config.portalBase && (
                <a
                  href={`${config.portalBase}/zanzibar/tuples/create`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                  style={{ width: 'fit-content' }}
                >
                  Open LumoAuth Tuples →
                </a>
              )}
            </div>
          )}

          <article className="card">
            <div className="card-header">
              <div className="row-wrap">
                <h1 style={{ margin: 0, fontSize: '1.05rem' }}>
                  {docDetail?.document.title || selectedSummary?.title || 'Select a document'}
                </h1>
                {docDetail?.access.owner && <span className="badge badge-ok">owner</span>}
                {docDetail?.access.editor && !docDetail.access.owner && (
                  <span className="badge badge-ok">editor</span>
                )}
                {docDetail?.access.viewer && !docDetail.access.editor && (
                  <span className="badge badge-accent">viewer (read-only)</span>
                )}
              </div>

              {docDetail && (
                <div className="row-wrap">
                  {docDetail.access.owner && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setShareTarget({
                          namespace: 'document',
                          id: docDetail.document.id,
                          name: docDetail.document.title,
                        })
                      }
                    >
                      <Share2 size={14} aria-hidden="true" />
                      Share
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={saving}
                    onClick={() => void handleSaveDocument()}
                  >
                    <Save size={14} aria-hidden="true" />
                    {saving ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              )}
            </div>

            <div className="card-body stack-md">
              {docLoading && <p className="muted">Checking LumoAuth Zanzibar relationship…</p>}

              {docDenied && (
                <div className="callout callout-err stack-sm" role="alert">
                  <strong>403 Forbidden — blocked by LumoAuth Zanzibar</strong>
                  <p style={{ margin: 0 }}>{docDenied}</p>
                  <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                    LumoAuth found no relationship between you and this document. Ask its owner to
                    share the document or its folder with you.
                  </p>
                </div>
              )}

              {docDetail && (
                <>
                  <div className="muted" style={{ fontSize: '0.8rem' }}>
                    Folder: <code>folder:{docDetail.document.folder_id}</code> · Object:{' '}
                    <code>document:{docDetail.document.id}</code> · Updated{' '}
                    {new Date(docDetail.document.updated_at).toLocaleString()}
                  </div>

                  <input
                    className="editor-title-input"
                    aria-label="Document title"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    readOnly={!docDetail.access.editor}
                  />

                  <textarea
                    className="editor-textarea"
                    aria-label="Document body"
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    readOnly={!docDetail.access.editor}
                  />

                  {!docDetail.access.editor && (
                    <div className="callout" style={{ fontSize: '0.82rem' }}>
                      You hold <code>viewer</code> access only. Click <strong>Save changes</strong>{' '}
                      if you want to see the FastAPI server reject <code>PUT /documents/{docDetail.document.id}</code>{' '}
                      with <code>403 Forbidden</code> after checking LumoAuth.
                    </div>
                  )}

                  {saveBanner && (
                    <div
                      className={`callout ${saveBanner.startsWith('Denied') ? 'callout-err' : 'callout-ok'}`}
                    >
                      {saveBanner}
                    </div>
                  )}
                </>
              )}
            </div>
          </article>

          {docDetail && (
            <section className="card">
              <div className="card-header">
                <div className="row-wrap">
                  <MessageSquare size={15} aria-hidden="true" />
                  <h2 style={{ margin: 0, fontSize: '0.94rem' }}>
                    Review comments ({docDetail.comments.length})
                  </h2>
                </div>
                <span className="badge">ReBAC viewer + RBAC group role</span>
              </div>
              <div className="card-body stack-sm">
                {docDetail.comments.length === 0 ? (
                  <p className="muted" style={{ margin: 0, fontSize: '0.83rem' }}>
                    No comments yet. Members of <code>{workspace?.designGroupSlug}</code> inherit
                    the <code>papertrail.documents.comment</code> permission through their group
                    role.
                  </p>
                ) : (
                  docDetail.comments.map((cmt) => (
                    <div key={cmt.id} className="callout">
                      <div className="row-between" style={{ fontSize: '0.78rem' }}>
                        <strong>{cmt.author_email}</strong>
                        <span className="muted">{new Date(cmt.created_at).toLocaleTimeString()}</span>
                      </div>
                      <p style={{ margin: '0.3rem 0 0' }}>{cmt.body}</p>
                    </div>
                  ))
                )}

                <form onSubmit={handleAddComment} className="row-wrap">
                  <input
                    style={{
                      flex: 1,
                      minWidth: 200,
                      padding: '0.48rem 0.65rem',
                      borderRadius: 8,
                      border: '1px solid var(--border-strong)',
                    }}
                    placeholder="Add a review note…"
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                  />
                  <button type="submit" className="btn btn-sm">
                    Post comment
                  </button>
                </form>

                {commentError && (
                  <p role="alert" style={{ margin: 0, fontSize: '0.82rem', color: 'var(--err-fg)' }}>
                    {commentError}
                  </p>
                )}
              </div>
            </section>
          )}
        </section>

        {/* Right column: Relationship Panel + How this works */}
        <aside className="stack-md">
          {docDetail && currentUserId && workspace?.canComment && (
            <RelationshipPanel
              apiUrl={config.apiUrl}
              token={accessToken}
              documentId={docDetail.document.id}
              documentTitle={docDetail.document.title}
              currentUserId={currentUserId}
              people={workspace?.people ?? []}
              portalBase={config.portalBase}
              onTrace={appendTrace}
            />
          )}

          {showHowThisWorks && (
            <HowThisWorks
              steps={traceSteps}
              accessToken={accessToken}
              onClear={() => setTraceSteps([])}
            />
          )}
        </aside>
      </main>

      {shareTarget && (
        <ShareDialog
          apiUrl={config.apiUrl}
          token={accessToken}
          target={shareTarget}
          shares={
            shareTarget.namespace === 'folder'
              ? workspace?.folders.find((f) => f.id === shareTarget.id)?.shares ?? []
              : (docDetail?.shares ?? []).filter(
                  (s) => s.object_namespace === 'document' && s.object_id === shareTarget.id,
                )
          }
          people={workspace?.people ?? []}
          designGroupSlug={workspace?.designGroupSlug || 'design-team'}
          portalBase={config.portalBase}
          onClose={() => setShareTarget(null)}
          onTrace={appendTrace}
          onRefresh={() => {
            void loadWorkspace();
            if (selectedDocId) void loadDocument(selectedDocId);
          }}
        />
      )}
    </>
  );
}
