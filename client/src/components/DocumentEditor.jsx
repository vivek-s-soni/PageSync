import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SuperDoc } from 'superdoc';
import 'superdoc/style.css';
import {
  AlertCircle,
  ArrowLeft,
  Code2,
  Download,
  Eye,
  MessageSquarePlus,
  Save,
  User,
} from 'lucide-react';
import {
  fetchDocumentBlob,
  fetchDocumentMetadata,
  getDownloadUrl,
  saveDocumentBlob,
} from '../utils/api.js';
import AutumnForestBackground from './AutumnForestBackground.jsx';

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
  const [hasSelection, setHasSelection] = useState(false);
  const [reviewerName, setReviewerName] = useState('Document Reviewer');

  // Dedicated empty DOM containers owned exclusively by SuperDoc (no React children)
  const toolbarHostRef = useRef(null);
  const editorHostRef = useRef(null);
  const commentsHostRef = useRef(null);

  const superdocRef = useRef(null);
  const reviewerNameRef = useRef(reviewerName);
  reviewerNameRef.current = reviewerName;

  useEffect(() => {
    let cancelled = false;
    let stopCommentsObs = null;
    let stopSelectionObs = null;

    const toolbarEl = toolbarHostRef.current;
    const editorEl = editorHostRef.current;
    const commentsEl = commentsHostRef.current;

    async function mountEditor() {
      setLoading(true);
      setEditorReady(false);
      setError(null);
      setHasUnsavedChanges(false);

      // Clear any leftover third-party DOM nodes before mounting
      if (toolbarEl) toolbarEl.innerHTML = '';
      if (editorEl) editorEl.innerHTML = '';
      if (commentsEl) commentsEl.innerHTML = '';

      try {
        const [meta, blob] = await Promise.all([
          fetchDocumentMetadata(documentId),
          fetchDocumentBlob(documentId),
        ]);

        if (cancelled) return;
        setDocMeta(meta);
        setCommentCount(meta.commentCount ?? 0);

        if (!editorEl || !toolbarEl || !commentsEl) return;

        const file = new File([blob], meta.name, {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });

        const name = reviewerNameRef.current.trim() || 'Document Reviewer';
        const emailSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'reviewer';

        const instance = new SuperDoc({
          selector: editorEl,
          title: meta.name,
          document: file,
          documentMode: 'editing',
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

            // Mount SuperDoc's built-in Comments List into our dedicated sidebar container
            instance.addCommentsList(commentsEl);

            if (instance.ui?.comments?.observe) {
              stopCommentsObs = instance.ui.comments.observe((snapshot) => {
                if (cancelled) return;
                if (Array.isArray(snapshot?.items)) {
                  setCommentCount(snapshot.items.length);
                }
              });
            }

            if (instance.ui?.selection?.observe) {
              stopSelectionObs = instance.ui.selection.observe((snapshot) => {
                if (cancelled) return;
                setHasSelection(Boolean(snapshot && !snapshot.empty));
              });
            }
          },
          onEditorUpdate: () => {
            if (!cancelled) {
              setHasUnsavedChanges(true);
            }
          },
          onCommentsUpdate: () => {
            if (!cancelled) {
              setHasUnsavedChanges(true);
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
      if (commentsEl) commentsEl.innerHTML = '';
    };
  }, [documentId]);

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
          <button type="button" className="btn btn-secondary" onClick={onBack}>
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
            onClick={() => onOpenPreview({ id: documentId, ...(docMeta || {}) })}
          >
            <Eye size={15} />
            Preview
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onOpenXml({ id: documentId, ...(docMeta || {}) })}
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
          <span style={{ color: 'var(--text-muted)' }}>
            Tip: Highlight text in the document and click <strong>Add Comment</strong> (or
            right-click &rarr; Comment). Press <code>Ctrl+S</code> to save.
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
            Select text to attach a comment. Reply to threads or mark comments resolved directly
            below.
          </div>
          {/* Dedicated empty host for SuperDoc comments sidebar */}
          <div ref={commentsHostRef} className="superdoc-comments-host" />
        </aside>
      </div>
    </div>
  );
}
