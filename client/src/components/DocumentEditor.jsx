import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SuperDoc } from 'superdoc';
import 'superdoc/style.css';
import {
  AlertCircle,
  ArrowLeft,
  Code2,
  Download,
  Eye,
  GitCompare,
  MessageSquarePlus,
  Save,
  User,
} from 'lucide-react';
import {
  fetchDocumentBlob,
  fetchDocumentMetadata,
  fetchXmlFileContent,
  getDownloadUrl,
  saveDocumentBlob,
  syncRevisions,
} from '../utils/api.js';
import {
  buildCommentThreads,
  groupCommentsBySection,
  parseXmlBookmarks,
  parseXmlCommentAnchors,
} from '../utils/sectionComments.js';
import AutumnForestBackground from './AutumnForestBackground.jsx';
import SectionCommentsList from './SectionCommentsList.jsx';

function buildPendingRevisions(instance, fallbackAuthor) {
  const tcList = instance?.ui?.trackChanges?.list?.() || [];
  const commentsList = instance?.ui?.comments?.list?.() || [];
  const activeCommentId = instance?.ui?.comments?.getSnapshot?.()?.activeId || null;

  const commentsById = new Map();
  for (const c of commentsList) {
    const cid = c.commentId || c.id;
    if (cid) commentsById.set(cid, c);
  }

  return tcList.map((tc) => {
    const originalContent = tc.deletedText ?? tc.before?.text ?? '';
    const updatedContent = tc.insertedText ?? tc.after?.text ?? '';
    let commentId = tc.linkedComments?.commentIds?.[0] || null;

    if (!commentId) {
      const linked = commentsList.find(
        (c) =>
          c.trackedChangeParentId === tc.id ||
          c.trackedChangeThreadParentId === tc.id ||
          (c.anchoredText &&
            ((originalContent && c.anchoredText.includes(originalContent.trim())) ||
              (updatedContent && c.anchoredText.includes(updatedContent.trim()))))
      );
      if (linked) {
        commentId = linked.commentId || linked.id;
      } else if (activeCommentId && commentsById.has(activeCommentId)) {
        commentId = activeCommentId;
      }
    }

    const matchedComment = commentId ? commentsById.get(commentId) : null;
    const modType =
      originalContent && updatedContent
        ? 'replacement'
        : updatedContent
          ? 'insertion'
          : tc.type || 'deletion';

    return {
      trackedChangeId: tc.id,
      commentId,
      commentText: matchedComment?.text || matchedComment?.commentText || '',
      originalContent,
      updatedContent,
      modificationType: modType,
      author: tc.author || fallbackAuthor || 'Document Reviewer',
      timestamp: tc.date || new Date().toISOString(),
    };
  });
}

export default function DocumentEditor({
  documentId,
  initialDocument,
  onBack,
  onOpenPreview,
  onOpenXml,
  onDocumentUpdated,
  notify,
}) {
  const [docMeta, setDocMeta] = useState(initialDocument || null);
  const [loading, setLoading] = useState(true);
  const [editorReady, setEditorReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [commentCount, setCommentCount] = useState(initialDocument?.commentCount ?? 0);
  const [commentItems, setCommentItems] = useState([]);
  const [activeCommentId, setActiveCommentId] = useState(null);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [busyThreadId, setBusyThreadId] = useState(null);
  const [collapsedSections, setCollapsedSections] = useState({});
  const [docStructureTick, setDocStructureTick] = useState(0);
  const [structureCatalog, setStructureCatalog] = useState({ bookmarks: [], blocks: [] });
  const [trackedCount, setTrackedCount] = useState(initialDocument?.pendingRevisionCount ?? 0);
  const [editorMode, setEditorMode] = useState('suggesting');
  const [hasSelection, setHasSelection] = useState(false);
  const [reviewerName, setReviewerName] = useState('Document Reviewer');

  // Dedicated empty DOM containers owned exclusively by SuperDoc (no React children)
  const toolbarHostRef = useRef(null);
  const editorHostRef = useRef(null);

  const superdocRef = useRef(null);
  const reviewerNameRef = useRef(reviewerName);
  reviewerNameRef.current = reviewerName;
  const syncTimerRef = useRef(null);
  const xmlBookmarksRef = useRef([]);
  const xmlCommentAnchorsRef = useRef(null);

  const threads = useMemo(() => buildCommentThreads(commentItems), [commentItems]);
  const sectionGroups = useMemo(
    () =>
      groupCommentsBySection(
        threads,
        superdocRef.current,
        editorHostRef.current,
        structureCatalog,
        xmlBookmarksRef.current,
        xmlCommentAnchorsRef.current
      ),
    [threads, docStructureTick, structureCatalog]
  );

  const refreshStructureCatalog = useCallback(async (instance) => {
    const target = instance || superdocRef.current;
    const doc = target?.activeEditor?.doc;
    if (!doc) return;
    try {
      const [bmRes, blkRes] = await Promise.all([
        doc.bookmarks?.list?.().catch(() => null),
        doc.blocks?.list?.({ includeText: true }).catch(() => null),
      ]);
      setStructureCatalog({
        bookmarks: Array.isArray(bmRes?.items) ? bmRes.items : [],
        blocks: Array.isArray(blkRes?.blocks) ? blkRes.blocks : [],
      });
    } catch {
      // ignore if editor is tearing down
    }
  }, []);

  const refreshCommentList = useCallback((instance) => {
    const target = instance || superdocRef.current;
    if (!target?.ui?.comments?.list) return;
    try {
      const latest = target.ui.comments.list();
      if (Array.isArray(latest)) {
        setCommentItems(latest);
        setCommentCount(latest.filter((c) => c && !c.trackedChange && !c.parentCommentId).length);
      }
    } catch {
      // ignore if editor is tearing down
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let stopCommentsObs = null;
    let stopSelectionObs = null;
    let stopTrackChangesObs = null;

    const toolbarEl = toolbarHostRef.current;
    const editorEl = editorHostRef.current;

    async function mountEditor() {
      setLoading(true);
      setEditorReady(false);
      setError(null);
      setHasUnsavedChanges(false);
      setCommentItems([]);
      setActiveCommentId(null);
      setReplyDrafts({});

      // Clear any leftover third-party DOM nodes before mounting
      if (toolbarEl) toolbarEl.innerHTML = '';
      if (editorEl) editorEl.innerHTML = '';

      try {
        const [meta, blob, docXmlData] = await Promise.all([
          fetchDocumentMetadata(documentId),
          fetchDocumentBlob(documentId),
          fetchXmlFileContent(documentId, 'word/document.xml').catch(() => null),
        ]);

        if (cancelled) return;
        xmlBookmarksRef.current = parseXmlBookmarks(docXmlData?.content || '');
        xmlCommentAnchorsRef.current = parseXmlCommentAnchors(docXmlData?.content || '');
        setDocMeta(meta);
        setCommentCount(meta.commentCount ?? 0);

        if (!editorEl || !toolbarEl) return;

        const file = new File([blob], meta.name, {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });

        const name = reviewerNameRef.current.trim() || 'Document Reviewer';
        const emailSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'reviewer';

        const instance = new SuperDoc({
          selector: editorEl,
          title: meta.name,
          document: file,
          documentMode: 'suggesting',
          role: 'editor',
          user: {
            name,
            email: `${emailSlug}@example.com`,
          },
          ui: {
            toolbar: {
              container: toolbarEl,
              responsiveTo: 'container',
            },
            comments: {
              panel: true,
              highlights: true,
              layout: 'sidebar',
            },
            contextMenu: true,
            loading: false,
          },
          interaction: {
            comments: {
              level: 'resolve',
            },
          },
          disablePiniaDevtools: true,
          onReady: () => {
            if (cancelled) return;
            setEditorReady(true);
            setLoading(false);

            if (instance.ui?.comments?.observe) {
              stopCommentsObs = instance.ui.comments.observe((snapshot) => {
                if (cancelled) return;
                if (Array.isArray(snapshot?.items)) {
                  setCommentItems(snapshot.items);
                  setCommentCount(
                    snapshot.items.filter((c) => c && !c.trackedChange && !c.parentCommentId).length
                  );
                  setDocStructureTick((t) => t + 1);
                }
              });
            }
            refreshCommentList(instance);
            refreshStructureCatalog(instance);
            setDocStructureTick((t) => t + 1);

            if (instance.ui?.selection?.observe) {
              stopSelectionObs = instance.ui.selection.observe((snapshot) => {
                if (cancelled) return;
                setHasSelection(Boolean(snapshot && !snapshot.empty));
              });
            }

            if (instance.ui?.trackChanges?.observe) {
              stopTrackChangesObs = instance.ui.trackChanges.observe(() => {
                if (cancelled) return;
                const pending = buildPendingRevisions(instance, reviewerNameRef.current);
                setTrackedCount(pending.length);
                clearTimeout(syncTimerRef.current);
                syncTimerRef.current = setTimeout(() => {
                  if (!cancelled) {
                    syncRevisions(documentId, pending).catch(() => {});
                  }
                }, 450);
              });
            }
          },
          onEditorUpdate: () => {
            if (!cancelled) {
              setHasUnsavedChanges(true);
              refreshStructureCatalog(instance);
              setDocStructureTick((t) => t + 1);
            }
          },
          onCommentsUpdate: () => {
            if (!cancelled) {
              setHasUnsavedChanges(true);
              refreshCommentList(instance);
              refreshStructureCatalog(instance);
              setDocStructureTick((t) => t + 1);
            }
          },
          onContentError: ({ error: contentErr }) => {
            if (!cancelled) {
              setError(
                contentErr?.message || 'Failed to parse or render this DOCX file in SuperDoc.'
              );
              setLoading(false);
            }
          },
          onException: (payload) => {
            if (!cancelled && payload?.error) {
              console.warn('[SuperDoc Exception]', payload.error);
            }
          },
        });

        if (cancelled) {
          try {
            instance.removeCommentsList();
            instance.destroy();
          } catch {
            // ignore cleanup errors during cancelled mount
          }
          return;
        }

        superdocRef.current = instance;
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Failed to open document in editor.');
          setLoading(false);
        }
      }
    }

    mountEditor();

    return () => {
      cancelled = true;
      clearTimeout(syncTimerRef.current);
      try {
        stopCommentsObs?.();
      } catch {
        // ignore
      }
      try {
        stopSelectionObs?.();
      } catch {
        // ignore
      }
      try {
        stopTrackChangesObs?.();
      } catch {
        // ignore
      }

      const instance = superdocRef.current;
      superdocRef.current = null;
      if (instance) {
        try {
          instance.removeCommentsList();
        } catch {
          // ignore
        }
        try {
          instance.destroy();
        } catch {
          // ignore
        }
      }

      if (toolbarEl) toolbarEl.innerHTML = '';
      if (editorEl) editorEl.innerHTML = '';
    };
  }, [documentId, refreshCommentList, refreshStructureCatalog]);

  const handleReviewerChange = async (e) => {
    const nextName = e.target.value;
    setReviewerName(nextName);
    const instance = superdocRef.current;
    if (instance && editorReady && nextName.trim()) {
      const slug = nextName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'reviewer';
      try {
        await instance.setUser({
          name: nextName.trim(),
          email: `${slug}@example.com`,
        });
      } catch {
        // ignore if user update occurs before ready
      }
    }
  };

  const handleSave = useCallback(async () => {
    const instance = superdocRef.current;
    if (!instance || !editorReady || saving) return;

    setSaving(true);
    setError(null);
    try {
      // Export DOCX bytes without triggering browser download, preserving comments
      const exportedBlob = await instance.export({
        triggerDownload: false,
        commentsType: 'external',
        exportedName: docMeta?.name || 'edited.docx',
      });

      if (!exportedBlob || exportedBlob.size === 0) {
        throw new Error('SuperDoc exported an empty document.');
      }

      const pending = buildPendingRevisions(instance, reviewerNameRef.current);
      setTrackedCount(pending.length);
      await syncRevisions(documentId, pending).catch(() => {});

      const result = await saveDocumentBlob(
        documentId,
        exportedBlob,
        docMeta?.name || 'edited.docx'
      );

      if (result.document) {
        setDocMeta(result.document);
        onDocumentUpdated?.(result.document);
      }
      setHasUnsavedChanges(false);
      notify?.('success', 'Changes and comments saved to server.');
    } catch (err) {
      const msg = err.message || 'Failed to save document to server.';
      setError(msg);
      notify?.('error', msg);
    } finally {
      setSaving(false);
    }
  }, [documentId, docMeta?.name, editorReady, notify, onDocumentUpdated, saving]);

  // Ctrl+S / Cmd+S keyboard shortcut
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  const navigateWithAutoSave = async (action) => {
    if (hasUnsavedChanges && editorReady && !saving) {
      await handleSave();
    }
    action();
  };

  const handleToggleEditorMode = (nextMode) => {
    const instance = superdocRef.current;
    setEditorMode(nextMode);
    if (instance && editorReady) {
      try {
        instance.setDocumentMode(nextMode);
      } catch {
        // ignore if mode switch fails before ready
      }
    }
  };

  const toggleSection = (sectionKey) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionKey]: !prev[sectionKey],
    }));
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
    try {
      const name = reviewerName.trim() || 'Document Reviewer';
      const emailSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'reviewer';
      await instance.setUser?.({
        name,
        email: `${emailSlug}@example.com`,
      });

      const receipt = await Promise.resolve(instance.ui.comments.reply(threadId, { text }));
      if (receipt && (receipt.success === false || receipt.ok === false)) {
        throw new Error(receipt.failure?.message || receipt.reason || 'Failed to post reply.');
      }

      setReplyDrafts((prev) => ({ ...prev, [threadId]: '' }));
      setHasUnsavedChanges(true);
      refreshCommentList(instance);
    } catch (err) {
      notify?.('error', err.message || 'Unable to post reply.');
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
    try {
      const receipt = await Promise.resolve(
        isResolved ? instance.ui.comments.reopen(threadId) : instance.ui.comments.resolve(threadId)
      );
      if (receipt && (receipt.success === false || receipt.ok === false)) {
        throw new Error(
          receipt.failure?.message ||
            receipt.reason ||
            `Failed to ${isResolved ? 'reopen' : 'resolve'} comment.`
        );
      }

      setHasUnsavedChanges(true);
      refreshCommentList(instance);
    } catch (err) {
      notify?.('error', err.message || 'Unable to update comment status.');
    } finally {
      setBusyThreadId(null);
    }
  };

  const handleDeleteThread = async (thread) => {
    const instance = superdocRef.current;
    const threadId = thread.commentId;
    if (!instance?.ui?.comments || !threadId || busyThreadId) return;

    setBusyThreadId(threadId);
    setError(null);
    try {
      const receipt = await Promise.resolve(
        instance.ui.comments.delete?.(threadId) ?? instance.ui.comments.remove?.(threadId)
      );
      if (receipt && (receipt.success === false || receipt.ok === false)) {
        throw new Error(receipt.failure?.message || receipt.reason || 'Failed to delete comment.');
      }

      if (activeCommentId === threadId) setActiveCommentId(null);
      setHasUnsavedChanges(true);
      refreshCommentList(instance);
    } catch (err) {
      notify?.('error', err.message || 'Unable to delete comment.');
    } finally {
      setBusyThreadId(null);
    }
  };

  const handleAddComment = async () => {
    const instance = superdocRef.current;
    if (!instance || !editorReady) return;

    try {
      const res = await instance.ui?.comments?.openComposer?.();
      if (res && !res.ok) {
        if (res.reason === 'range-selection-required') {
          notify?.(
            'info',
            'Select text in the document first, then click "Add Comment" or right-click the selection.'
          );
        } else {
          notify?.('error', `Unable to open comment composer (${res.reason}).`);
        }
      }
    } catch (err) {
      notify?.('error', err.message || 'Failed to open comment composer.');
    }
  };

  return (
    <div className="editor-page">
      <AutumnForestBackground />
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="btn btn-secondary" onClick={() => navigateWithAutoSave(onBack)}>
            <ArrowLeft size={15} />
            Back to Dashboard
          </button>

          <div className="doc-title-bar">
            <span className="doc-title-name">{docMeta?.name || 'Loading document...'}</span>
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
                Unsaved edits
              </span>
            )}
          </div>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-success"
            onClick={handleSave}
            disabled={!editorReady || saving}
          >
            {saving ? (
              <>
                <span className="spinner spinner-sm" />
                Saving...
              </>
            ) : (
              <>
                <Save size={15} />
                Save Changes
              </>
            )}
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => navigateWithAutoSave(() => onOpenPreview({ id: documentId, ...(docMeta || {}) }))}
          >
            <GitCompare size={15} />
            Review Changes{trackedCount > 0 ? ` (${trackedCount})` : ''}
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => navigateWithAutoSave(() => onOpenPreview({ id: documentId, ...(docMeta || {}) }))}
          >
            <Eye size={15} />
            Preview
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => navigateWithAutoSave(() => onOpenXml({ id: documentId, ...(docMeta || {}) }))}
          >
            <Code2 size={15} />
            Inspect XML
          </button>

          <a
            className="btn btn-secondary"
            href={getDownloadUrl(documentId)}
            download={docMeta?.name || 'document.docx'}
          >
            <Download size={15} />
            Download
          </a>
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
          <div className="mode-pill-group" role="group" aria-label="Editing mode">
            <button
              type="button"
              className={`mode-pill-btn ${editorMode === 'suggesting' ? 'active' : ''}`}
              onClick={() => handleToggleEditorMode('suggesting')}
              disabled={!editorReady}
            >
              Track Changes
            </button>
            <button
              type="button"
              className={`mode-pill-btn ${editorMode === 'editing' ? 'active' : ''}`}
              onClick={() => handleToggleEditorMode('editing')}
              disabled={!editorReady}
            >
              Direct Edit
            </button>
          </div>
          <span style={{ color: 'var(--text-muted)' }}>
            Tip: Highlight text and click <strong>Add Comment</strong>. Edits in Track Changes mode
            are recorded automatically. Press <code>Ctrl+S</code> to save.
          </span>
        </div>
        {docMeta?.lastModified && (
          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
            Last saved: {new Date(docMeta.lastModified).toLocaleString()} (v{docMeta.version || 1})
          </span>
        )}
      </div>

      {error && (
        <div className="alert-banner alert-error" style={{ margin: '8px 16px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Dedicated empty host for SuperDoc toolbar */}
      <div ref={toolbarHostRef} className="superdoc-toolbar-host" />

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
              <span>Loading DOCX document in SuperDoc...</span>
            </div>
          )}
          {/* Dedicated empty host for SuperDoc editor */}
          <div ref={editorHostRef} className="superdoc-editor-host" />
        </div>

        <aside className="editor-comments-pane" aria-label="Document Comments">
          <div className="comments-pane-header">
            <h3>
              Comments
              <span className="badge badge-neutral">{commentCount}</span>
            </h3>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleAddComment}
              disabled={!editorReady}
              title={
                hasSelection
                  ? 'Add a comment to the selected text'
                  : 'Select text in the document to add a comment'
              }
            >
              <MessageSquarePlus size={14} />
              Add Comment
            </button>
          </div>
          <div className="comments-pane-tip">
            Select text to attach a comment. Comments are grouped by document section below.
          </div>
          <div className="superdoc-comments-host" style={{ overflowY: 'auto' }}>
            <SectionCommentsList
              ready={editorReady}
              sectionGroups={sectionGroups}
              collapsedSections={collapsedSections}
              onToggleSection={toggleSection}
              activeCommentId={activeCommentId}
              replyDrafts={replyDrafts}
              busyThreadId={busyThreadId}
              onSelectThread={handleSelectThread}
              onResolveToggle={handleResolveToggle}
              onDeleteThread={handleDeleteThread}
              onReplySubmit={handleReplySubmit}
              onReplyDraftChange={(threadId, value) =>
                setReplyDrafts((prev) => ({ ...prev, [threadId]: value }))
              }
            />
          </div>
        </aside>
      </div>
    </div>
  );
}
