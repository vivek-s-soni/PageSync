import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SuperDoc } from 'superdoc';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Code2,
  CornerDownRight,
  Download,
  Edit3,
  MessageSquare,
  RotateCcw,
  Save,
  Send,
  User,
} from 'lucide-react';
import {
  fetchDocumentBlob,
  fetchDocumentMetadata,
  getDownloadUrl,
  saveDocumentBlob,
} from '../utils/api.js';
import AutumnForestBackground from './AutumnForestBackground.jsx';

function formatCommentTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildCommentThreads(items) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const byId = new Map();
  const roots = [];
  const repliesByParent = new Map();

  for (const item of items) {
    if (!item || item.trackedChange) continue;
    const id = item.commentId;
    if (!id) continue;
    byId.set(id, item);
  }

  for (const item of items) {
    if (!item || item.trackedChange) continue;
    const id = item.commentId;
    if (!id) continue;
    const parentId = item.parentCommentId || (item.rootCommentId && item.rootCommentId !== id ? item.rootCommentId : null);
    if (parentId && byId.has(parentId)) {
      const list = repliesByParent.get(parentId) || [];
      list.push(item);
      repliesByParent.set(parentId, list);
    } else {
      roots.push(item);
    }
  }

  return roots.map((root) => ({
    ...root,
    replies: repliesByParent.get(root.commentId) || [],
  }));
}

export default function DocumentPreview({
  documentId,
  initialDocument,
  onBack,
  onOpenEditor,
  onOpenXml,
}) {
  const [docMeta, setDocMeta] = useState(initialDocument || null);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [commentItems, setCommentItems] = useState([]);
  const [activeCommentId, setActiveCommentId] = useState(null);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [busyThreadId, setBusyThreadId] = useState(null);
  const [error, setError] = useState(null);
  const [saveNotice, setSaveNotice] = useState(null);
  const [reviewerName, setReviewerName] = useState('Preview Reviewer');

  // Dedicated empty DOM container owned exclusively by SuperDoc
  const editorHostRef = useRef(null);
  const superdocRef = useRef(null);
  const reviewerNameRef = useRef(reviewerName);
  reviewerNameRef.current = reviewerName;

  const threads = useMemo(() => buildCommentThreads(commentItems), [commentItems]);

  const refreshCommentList = useCallback((instance) => {
    const target = instance || superdocRef.current;
    if (!target?.ui?.comments?.list) return;
    try {
      const latest = target.ui.comments.list();
      if (Array.isArray(latest)) {
        setCommentItems(latest);
      }
    } catch {
      // ignore if editor is tearing down
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let stopCommentsObs = null;

    const editorEl = editorHostRef.current;

    async function mountPreview() {
      setLoading(true);
      setReady(false);
      setError(null);
      setHasUnsavedChanges(false);
      setSaveNotice(null);
      setCommentItems([]);
      setActiveCommentId(null);
      setReplyDrafts({});

      if (editorEl) editorEl.innerHTML = '';

      try {
        const [meta, blob] = await Promise.all([
          fetchDocumentMetadata(documentId),
          fetchDocumentBlob(documentId),
        ]);

        if (cancelled) return;
        setDocMeta(meta);

        if (!editorEl) return;

        const file = new File([blob], meta.name, {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });

        const name = reviewerNameRef.current.trim() || 'Preview Reviewer';
        const emailSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'reviewer';

        const instance = new SuperDoc({
          selector: editorEl,
          title: meta.name,
          document: file,
          documentMode: 'viewing',
          role: 'editor',
          user: {
            name,
            email: `${emailSlug}@example.com`,
          },
          comments: {
            visible: true,
          },
          ui: {
            toolbar: false,
            comments: {
              panel: false,
              highlights: true,
              layout: 'sidebar',
            },
            contextMenu: false,
            loading: false,
          },
          modules: {
            comments: {
              allowResolve: true,
              permissionResolver: ({ permission, defaultDecision }) => {
                const blocked = [
                  'COMMENTS_OVERFLOW',
                  'COMMENTS_OVERFLOW_OWN',
                  'COMMENTS_OVERFLOW_OTHER',
                  'COMMENTS_DELETE_OWN',
                  'COMMENTS_DELETE_OTHER',
                ];
                return blocked.includes(permission) ? false : defaultDecision;
              },
            },
          },
          disablePiniaDevtools: true,
          onReady: () => {
            if (cancelled) return;
            setReady(true);
            setLoading(false);

            if (instance.ui?.comments?.observe) {
              stopCommentsObs = instance.ui.comments.observe((snapshot) => {
                if (cancelled) return;
                if (Array.isArray(snapshot?.items)) {
                  setCommentItems(snapshot.items);
                }
              });
            }
            refreshCommentList(instance);
          },
          onCommentsUpdate: () => {
            if (!cancelled) {
              setHasUnsavedChanges(true);
              refreshCommentList(instance);
            }
          },
          onContentError: ({ error: contentErr }) => {
            if (!cancelled) {
              setError(
                contentErr?.message || 'Failed to render this DOCX file in SuperDoc preview.'
              );
              setLoading(false);
            }
          },
          onException: (payload) => {
            if (!cancelled && payload?.error) {
              console.warn('[SuperDoc Preview Exception]', payload.error);
            }
          },
        });

        if (cancelled) {
          try {
            instance.destroy();
          } catch {
            // ignore
          }
          return;
        }

        superdocRef.current = instance;
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Failed to load DOCX preview.');
          setLoading(false);
        }
      }
    }

    mountPreview();

    return () => {
      cancelled = true;
      try {
        stopCommentsObs?.();
      } catch {
        // ignore
      }

      const instance = superdocRef.current;
      superdocRef.current = null;
      if (instance) {
        try {
          instance.destroy();
        } catch {
          // ignore
        }
      }

      if (editorEl) editorEl.innerHTML = '';
    };
  }, [documentId, refreshCommentList]);

  const handleReviewerChange = async (e) => {
    const nextName = e.target.value;
    setReviewerName(nextName);
    const instance = superdocRef.current;
    if (instance && ready && nextName.trim()) {
      const slug = nextName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'reviewer';
      try {
        await instance.setUser({
          name: nextName.trim(),
          email: `${slug}@example.com`,
        });
      } catch {
        // ignore
      }
    }
  };

  const handleSelectThread = async (commentId) => {
    setActiveCommentId(commentId);
    const instance = superdocRef.current;
    if (!instance?.ui?.comments) return;
    try {
      instance.ui.comments.setActive(commentId);
      await instance.ui.comments.scrollTo(commentId);
    } catch {
      // ignore if anchor cannot scroll
    }
  };

  const handleReplySubmit = async (threadId, e) => {
    e?.preventDefault();
    const instance = superdocRef.current;
    const text = (replyDrafts[threadId] || '').trim();
    if (!instance?.ui?.comments || !text || busyThreadId) return;

    setBusyThreadId(threadId);
    setError(null);
    setSaveNotice(null);
    try {
      const name = reviewerName.trim() || 'Preview Reviewer';
      const emailSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'reviewer';
      await instance.setUser?.({
        name,
        email: `${emailSlug}@example.com`,
      });

      const receipt = await Promise.resolve(
        instance.ui.comments.reply(threadId, { text })
      );
      if (receipt && (receipt.success === false || receipt.ok === false)) {
        const msg =
          receipt.failure?.message ||
          receipt.reason ||
          'Failed to post comment reply.';
        throw new Error(msg);
      }

      setReplyDrafts((prev) => ({ ...prev, [threadId]: '' }));
      setHasUnsavedChanges(true);
      refreshCommentList(instance);
    } catch (err) {
      setError(err.message || 'Unable to post reply.');
    } finally {
      setBusyThreadId(null);
    }
  };

  const handleResolveToggle = async (thread) => {
    const instance = superdocRef.current;
    const threadId = thread.commentId;
    if (!instance?.ui?.comments || !threadId || busyThreadId) return;

    const isResolved = thread.status === 'resolved';
    setBusyThreadId(threadId);
    setError(null);
    setSaveNotice(null);
    try {
      const receipt = await Promise.resolve(
        isResolved
          ? instance.ui.comments.reopen(threadId)
          : instance.ui.comments.resolve(threadId)
      );
      if (receipt && (receipt.success === false || receipt.ok === false)) {
        const msg =
          receipt.failure?.message ||
          receipt.reason ||
          `Failed to ${isResolved ? 'reopen' : 'resolve'} comment.`;
        throw new Error(msg);
      }

      setHasUnsavedChanges(true);
      refreshCommentList(instance);
    } catch (err) {
      setError(err.message || 'Unable to update comment status.');
    } finally {
      setBusyThreadId(null);
    }
  };

  const handleSave = useCallback(async () => {
    const instance = superdocRef.current;
    if (!instance || !ready || saving) return;

    setSaving(true);
    setError(null);
    setSaveNotice(null);
    try {
      const exportedBlob = await instance.export({
        triggerDownload: false,
        commentsType: 'external',
        exportedName: docMeta?.name || 'edited.docx',
      });

      if (!exportedBlob || exportedBlob.size === 0) {
        throw new Error('SuperDoc exported an empty document.');
      }

      const result = await saveDocumentBlob(
        documentId,
        exportedBlob,
        docMeta?.name || 'edited.docx'
      );

      if (result.document) {
        setDocMeta(result.document);
      }
      setHasUnsavedChanges(false);
      setSaveNotice('Review changes saved to server.');
    } catch (err) {
      setError(err.message || 'Failed to save review updates.');
    } finally {
      setSaving(false);
    }
  }, [documentId, docMeta?.name, ready, saving]);

  return (
    <div className="preview-page">
      <AutumnForestBackground />
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft size={15} />
            Back to Dashboard
          </button>
          <div className="doc-title-bar">
            <span className="doc-title-name">{docMeta?.name || 'Document Preview'}</span>
            <span className="badge badge-preview">Read-Only Preview</span>
            {docMeta?.status && (
              <span
                className={`badge ${
                  docMeta.status === 'Edited' ? 'badge-edited' : 'badge-uploaded'
                }`}
              >
                {docMeta.status}
              </span>
            )}
            {hasUnsavedChanges && (
              <span className="badge badge-unsaved">
                Unsaved review updates
              </span>
            )}
          </div>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-success"
            onClick={handleSave}
            disabled={!ready || saving}
          >
            {saving ? (
              <>
                <span className="spinner spinner-sm" />
                Saving...
              </>
            ) : (
              <>
                <Save size={15} />
                Save Review
              </>
            )}
          </button>

          {docMeta && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onOpenEditor(docMeta)}
              >
                <Edit3 size={15} />
                Open in Editor
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onOpenXml(docMeta)}
              >
                <Code2 size={15} />
                View XML
              </button>
              <a
                className="btn btn-primary"
                href={getDownloadUrl(docMeta.id)}
                download={docMeta.name}
              >
                <Download size={15} />
                Download DOCX
              </a>
            </>
          )}
        </div>
      </header>

      <div className="editor-subbar">
        <div className="editor-subbar-left">
          <label className="author-input-group">
            <User size={14} />
            <span>Reviewer:</span>
            <input
              type="text"
              className="author-input"
              value={reviewerName}
              onChange={handleReviewerChange}
              placeholder="Your name"
            />
          </label>
          <span style={{ color: 'var(--text-muted)' }}>
            Document body is read-only. Reply to open threads or resolve/reopen comments.
          </span>
        </div>
        {saveNotice && (
          <span style={{ color: 'var(--success)', fontWeight: 500, fontSize: 12.5 }}>
            {saveNotice}
          </span>
        )}
      </div>

      {error && (
        <div className="alert-banner alert-error" style={{ margin: '8px 16px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={17} />
            <span>{error}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="editor-workspace">
        <div className="editor-document-pane">
          {loading && (
            <div
              className="loading-panel"
              style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(235, 226, 210, 0.9)',
                zIndex: 10,
              }}
            >
              <div className="spinner" />
              <span>Loading document in SuperDoc Preview...</span>
            </div>
          )}
          {/* Dedicated empty host for SuperDoc viewing mode */}
          <div ref={editorHostRef} className="superdoc-editor-host" />
        </div>

        <aside className="editor-comments-pane" aria-label="Preview Comments">
          <div className="comments-pane-header">
            <h3>
              <MessageSquare size={15} />
              Comments
              <span className="badge badge-neutral">{threads.length}</span>
            </h3>
          </div>
          <div className="comments-pane-tip">
            Replies and resolution are enabled. Comment editing, deletion, and creating new threads
            are disabled.
          </div>

          <div className="preview-comments-list">
            {ready && threads.length === 0 ? (
              <div style={{ padding: 16, fontSize: 13, color: 'var(--text-muted)' }}>
                No comments in this document yet.
              </div>
            ) : (
              threads.map((thread) => {
                const isResolved = thread.status === 'resolved';
                const isActive = activeCommentId === thread.commentId;
                const draft = replyDrafts[thread.commentId] || '';
                const isBusy = busyThreadId === thread.commentId;

                return (
                  <div
                    key={thread.commentId}
                    className={`preview-thread-card ${isActive ? 'active' : ''} ${
                      isResolved ? 'resolved' : ''
                    }`}
                    onClick={() => handleSelectThread(thread.commentId)}
                    data-thread-id={thread.commentId}
                  >
                    <div className="preview-thread-header">
                      <div>
                        <strong className="preview-thread-author">
                          {thread.creatorName || 'Reviewer'}
                        </strong>
                        {thread.createdTime && (
                          <span className="preview-thread-time">
                            {formatCommentTime(thread.createdTime)}
                          </span>
                        )}
                      </div>
                      <div className="preview-thread-actions" onClick={(e) => e.stopPropagation()}>
                        {isResolved && (
                          <span className="badge badge-edited" style={{ fontSize: 11 }}>
                            Resolved
                          </span>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleResolveToggle(thread)}
                          disabled={isBusy}
                          data-preview-action={isResolved ? 'reopen' : 'resolve'}
                          title={isResolved ? 'Reopen thread' : 'Resolve thread'}
                        >
                          {isResolved ? <RotateCcw size={13} /> : <CheckCircle2 size={13} />}
                          {isResolved ? 'Reopen' : 'Resolve'}
                        </button>
                      </div>
                    </div>

                    {thread.anchoredText && (
                      <div className="preview-comment-quote">&ldquo;{thread.anchoredText}&rdquo;</div>
                    )}

                    <div className="preview-comment-body">
                      {thread.text || '(empty comment)'}
                    </div>

                    {thread.replies.length > 0 && (
                      <div className="preview-replies-list">
                        {thread.replies.map((rep) => (
                          <div key={rep.commentId} className="preview-reply-item">
                            <div className="preview-reply-meta">
                              <CornerDownRight size={12} />
                              <strong>{rep.creatorName || 'Reviewer'}</strong>
                              {rep.createdTime && (
                                <span>{formatCommentTime(rep.createdTime)}</span>
                              )}
                            </div>
                            <div className="preview-reply-text">{rep.text}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {!isResolved && (
                      <form
                        className="preview-reply-form"
                        onSubmit={(e) => handleReplySubmit(thread.commentId, e)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <textarea
                          className="preview-reply-input"
                          rows={2}
                          placeholder="Write a reply..."
                          value={draft}
                          disabled={isBusy}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [thread.commentId]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleReplySubmit(thread.commentId, e);
                            }
                          }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={!draft.trim() || isBusy}
                            data-preview-action="reply-submit"
                          >
                            <Send size={13} />
                            {isBusy ? 'Replying...' : 'Reply'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
