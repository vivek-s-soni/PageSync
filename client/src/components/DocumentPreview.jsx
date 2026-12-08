import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SuperDoc } from 'superdoc';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  CornerDownRight,
  Download,
  Edit3,
  GitCompare,
  History,
  MessageSquare,
  MessageSquarePlus,
  RotateCcw,
  Save,
  Send,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  bulkUpdateRevisions,
  fetchDocumentBlob,
  fetchDocumentMetadata,
  fetchRevisions,
  fetchXmlFileContent,
  saveDocumentBlob,
  syncRevisions,
  updateRevisionStatus,
} from '../utils/api.js';
import { groupCommentsBySection, parseXmlBookmarks } from '../utils/sectionComments.js';
import AutumnForestBackground from './AutumnForestBackground.jsx';

function buildTrackedPayload(instance, commentsList = []) {
  const tcList = instance?.ui?.trackChanges?.list?.() || [];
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
      if (linked) commentId = linked.commentId || linked.id;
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
      author: tc.author || 'Document Reviewer',
      timestamp: tc.date || new Date().toISOString(),
    };
  });
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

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
  const [viewingMode, setViewingMode] = useState('markup'); // 'original' | 'markup' | 'final'
  const [sidebarTab, setSidebarTab] = useState('comments'); // 'changes' | 'comments'
  const [revisions, setRevisions] = useState([]);
  const [activeChangeId, setActiveChangeId] = useState(null);
  const [busyChangeId, setBusyChangeId] = useState(null);
  const [exportingKind, setExportingKind] = useState(null);
  const [collapsedSections, setCollapsedSections] = useState({});
  const [docStructureTick, setDocStructureTick] = useState(0);
  const [structureCatalog, setStructureCatalog] = useState({ bookmarks: [], blocks: [] });
  const [hasPreviewSelection, setHasPreviewSelection] = useState(false);
  const [newCommentText, setNewCommentText] = useState('');
  const [creatingComment, setCreatingComment] = useState(false);

  // Dedicated empty DOM container owned exclusively by SuperDoc
  const editorHostRef = useRef(null);
  const superdocRef = useRef(null);
  const reviewerNameRef = useRef(reviewerName);
  reviewerNameRef.current = reviewerName;
  const decisionInFlightRef = useRef(false);
  const selectionCaptureRef = useRef(null);
  const xmlBookmarksRef = useRef([]);

  const threads = useMemo(() => buildCommentThreads(commentItems), [commentItems]);
  const sectionGroups = useMemo(
    () =>
      groupCommentsBySection(
        threads,
        superdocRef.current,
        editorHostRef.current,
        structureCatalog,
        xmlBookmarksRef.current
      ),
    [threads, docStructureTick, structureCatalog]
  );
  const pendingRevisions = useMemo(
    () => revisions.filter((r) => r.status === 'pending'),
    [revisions]
  );
  const historicalRevisions = useMemo(
    () => revisions.filter((r) => r.status !== 'pending'),
    [revisions]
  );

  const refreshStructureCatalog = useCallback(async (instance) => {
    const target = instance || superdocRef.current;
    const doc = target?.activeEditor?.doc;
    if (!doc) return;
    try {
      const [bmRes, blkRes] = await Promise.all([
        doc.bookmarks?.list ? Promise.resolve(doc.bookmarks.list({ limit: 500 })).catch(() => null) : null,
        doc.blocks?.list
          ? Promise.resolve(doc.blocks.list({ includeText: true, limit: 1000 })).catch(() => null)
          : null,
      ]);
      const bookmarks = Array.isArray(bmRes?.items)
        ? bmRes.items
        : Array.isArray(bmRes)
          ? bmRes
          : [];
      const blocks = Array.isArray(blkRes?.blocks)
        ? blkRes.blocks
        : Array.isArray(blkRes?.items)
          ? blkRes.items
          : [];
      setStructureCatalog({ bookmarks, blocks });
    } catch {
      // ignore if worker document API is unavailable
    }
  }, []);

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
    let stopTrackChangesObs = null;
    let stopSelectionObs = null;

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
        const [meta, blob, serverRevisions, docXmlData] = await Promise.all([
          fetchDocumentMetadata(documentId),
          fetchDocumentBlob(documentId),
          fetchRevisions(documentId).catch(() => []),
          fetchXmlFileContent(documentId, 'word/document.xml').catch(() => null),
        ]);

        if (cancelled) return;
        xmlBookmarksRef.current = parseXmlBookmarks(docXmlData?.content || '');
        setDocMeta(meta);
        setRevisions(serverRevisions);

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
          viewing: {
            comments: true,
            trackedChanges: 'markup',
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
                const nonEmpty = Boolean(snapshot && !snapshot.empty);
                setHasPreviewSelection(nonEmpty);
                if (nonEmpty && instance.ui?.selection?.capture) {
                  try {
                    const captured = instance.ui.selection.capture();
                    if (captured) selectionCaptureRef.current = captured;
                  } catch {
                    // ignore capture failure
                  }
                }
              });
            }

            const syncFromInstance = async () => {
              if (cancelled || decisionInFlightRef.current) return;
              const liveComments = instance.ui?.comments?.list?.() || [];
              const pendingPayload = buildTrackedPayload(instance, liveComments);
              try {
                const merged = await syncRevisions(documentId, pendingPayload);
                if (!cancelled && !decisionInFlightRef.current) setRevisions(merged);
              } catch {
                // ignore network hiccup on passive sync
              }
            };

            if (instance.ui?.trackChanges?.observe) {
              stopTrackChangesObs = instance.ui.trackChanges.observe(() => {
                if (!cancelled) syncFromInstance();
              });
            }
            syncFromInstance();
          },
          onCommentsUpdate: () => {
            if (!cancelled) {
              setHasUnsavedChanges(true);
              refreshCommentList(instance);
              refreshStructureCatalog(instance);
              setDocStructureTick((t) => t + 1);
            }
          },
          onEditorUpdate: () => {
            if (!cancelled) {
              refreshStructureCatalog(instance);
              setDocStructureTick((t) => t + 1);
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
      try {
        stopTrackChangesObs?.();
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

  const handleViewingModeChange = (nextMode) => {
    setViewingMode(nextMode);
    const instance = superdocRef.current;
    if (!instance || !ready) return;
    try {
      instance.setViewingOptions({
        comments: nextMode !== 'final',
        trackedChanges: nextMode,
      });
    } catch {
      // ignore if instance is not ready
    }
  };

  const persistAfterDecision = async (instance) => {
    const exportedBlob = await instance.export({
      triggerDownload: false,
      commentsType: 'external',
      isFinalDoc: false,
      exportedName: docMeta?.name || 'edited.docx',
    });
    if (exportedBlob && exportedBlob.size > 0) {
      const result = await saveDocumentBlob(
        documentId,
        exportedBlob,
        docMeta?.name || 'edited.docx'
      );
      if (result.document) {
        setDocMeta(result.document);
      }
    }
  };

  const handleSelectChange = async (rev) => {
    const tcId = rev.trackedChangeId;
    setActiveChangeId(rev.revisionId);
    const instance = superdocRef.current;
    if (!instance || !ready || !tcId || rev.status !== 'pending') return;
    try {
      instance.ui?.trackChanges?.setActive?.(tcId);
      await instance.ui?.trackChanges?.scrollTo?.(tcId);
    } catch {
      // ignore scroll errors for resolved changes
    }
  };

  const handleDecisionChange = async (rev, decision) => {
    const instance = superdocRef.current;
    if (!instance || !ready || busyChangeId) return;
    setBusyChangeId(rev.revisionId);
    decisionInFlightRef.current = true;
    setError(null);
    setSaveNotice(null);

    try {
      const updatedRevs = await updateRevisionStatus(
        documentId,
        rev.revisionId,
        decision,
        reviewerName
      );
      setRevisions(updatedRevs);

      const prevMode = instance.documentMode || 'viewing';
      if (prevMode === 'viewing') {
        instance.setDocumentMode('suggesting');
      }
      if (decision === 'accepted') {
        await instance.ui?.trackChanges?.acceptAsync?.(rev.trackedChangeId);
      } else {
        await instance.ui?.trackChanges?.rejectAsync?.(rev.trackedChangeId);
      }
      if (prevMode === 'viewing') {
        instance.setDocumentMode('viewing');
        instance.setViewingOptions({
          comments: viewingMode !== 'final',
          trackedChanges: viewingMode,
        });
      }

      await persistAfterDecision(instance);
      setSaveNotice(`Change ${decision} and saved to server.`);
    } catch (err) {
      setError(err.message || `Failed to ${decision === 'accepted' ? 'accept' : 'reject'} change.`);
    } finally {
      decisionInFlightRef.current = false;
      setBusyChangeId(null);
    }
  };

  const handleBulkDecision = async (decision) => {
    const instance = superdocRef.current;
    if (!instance || !ready || busyChangeId || pendingRevisions.length === 0) return;
    setBusyChangeId('bulk');
    decisionInFlightRef.current = true;
    setError(null);
    setSaveNotice(null);

    try {
      const updatedRevs = await bulkUpdateRevisions(documentId, decision, reviewerName);
      setRevisions(updatedRevs);

      const prevMode = instance.documentMode || 'viewing';
      if (prevMode === 'viewing') {
        instance.setDocumentMode('suggesting');
      }
      if (decision === 'accepted') {
        await instance.ui?.trackChanges?.acceptAllAsync?.();
      } else {
        await instance.ui?.trackChanges?.rejectAllAsync?.();
      }
      if (prevMode === 'viewing') {
        instance.setDocumentMode('viewing');
        instance.setViewingOptions({
          comments: viewingMode !== 'final',
          trackedChanges: viewingMode,
        });
      }

      await persistAfterDecision(instance);
      setSaveNotice(`All pending changes ${decision} and saved.`);
    } catch (err) {
      setError(err.message || `Failed to ${decision === 'accepted' ? 'accept' : 'reject'} all changes.`);
    } finally {
      decisionInFlightRef.current = false;
      setBusyChangeId(null);
    }
  };

  const handleExportDocx = async (kind) => {
    const instance = superdocRef.current;
    if (!instance || !ready || exportingKind) return;
    setExportingKind(kind);
    setError(null);

    try {
      const baseName = (docMeta?.name || 'document.docx').replace(/\.docx$/i, '');
      const isFinal = kind === 'final';
      const exportedBlob = await instance.export({
        triggerDownload: false,
        isFinalDoc: isFinal,
        commentsType: isFinal ? 'clean' : 'external',
        exportedName: `${baseName}-${isFinal ? 'final' : 'tracked-changes'}.docx`,
      });
      if (!exportedBlob || exportedBlob.size === 0) {
        throw new Error('Exported DOCX is empty.');
      }
      triggerBlobDownload(
        exportedBlob,
        `${baseName}-${isFinal ? 'final' : 'tracked-changes'}.docx`
      );
      setSaveNotice(
        isFinal ? 'Downloaded clean Final DOCX.' : 'Downloaded DOCX with Track Changes.'
      );
    } catch (err) {
      setError(err.message || 'Failed to export DOCX.');
    } finally {
      setExportingKind(null);
    }
  };

  const toggleSection = (sectionKey) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionKey]: !prev[sectionKey],
    }));
  };

  const handleCreatePreviewComment = async (e) => {
    e?.preventDefault?.();
    const instance = superdocRef.current;
    const text = newCommentText.trim();
    if (!instance || !ready || !text || creatingComment) return;

    setCreatingComment(true);
    setError(null);
    setSaveNotice(null);

    try {
      const capture = selectionCaptureRef.current;
      const prevMode = instance.documentMode || 'viewing';
      if (prevMode === 'viewing') {
        instance.setDocumentMode('suggesting');
      }

      let receipt = null;
      if (capture) {
        receipt = instance.ui?.comments?.createFromCapture?.(capture, { text });
      }
      if (!receipt || receipt.ok === false) {
        receipt = instance.ui?.comments?.createFromSelection?.({ text });
      }

      if (prevMode === 'viewing') {
        instance.setDocumentMode('viewing');
        instance.setViewingOptions({
          comments: viewingMode !== 'final',
          trackedChanges: viewingMode,
        });
      }

      if (receipt && receipt.ok === false) {
        throw new Error(
          receipt.reason === 'NO_SELECTION'
            ? 'Select text in the document first, then enter your comment.'
            : `Unable to create comment (${receipt.reason || 'failed'}).`
        );
      }

      setNewCommentText('');
      selectionCaptureRef.current = null;
      setHasPreviewSelection(false);
      setHasUnsavedChanges(true);
      refreshCommentList(instance);
      refreshStructureCatalog(instance);
      setDocStructureTick((t) => t + 1);
      setSaveNotice('Comment added. Click Save Review to persist to server.');
    } catch (err) {
      setError(err.message || 'Failed to add comment in preview.');
    } finally {
      setCreatingComment(false);
    }
  };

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
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleExportDocx('tracked')}
                disabled={!ready || Boolean(exportingKind)}
              >
                <Download size={15} />
                {exportingKind === 'tracked' ? 'Exporting...' : 'Download With Track Changes'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleExportDocx('final')}
                disabled={!ready || Boolean(exportingKind)}
              >
                <Download size={15} />
                {exportingKind === 'final' ? 'Exporting...' : 'Download Final DOCX'}
              </button>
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
          <div className="mode-pill-group" role="group" aria-label="Preview viewing mode">
            <button
              type="button"
              className={`mode-pill-btn ${viewingMode === 'original' ? 'active' : ''}`}
              onClick={() => handleViewingModeChange('original')}
              disabled={!ready}
            >
              Original Version
            </button>
            <button
              type="button"
              className={`mode-pill-btn ${viewingMode === 'markup' ? 'active' : ''}`}
              onClick={() => handleViewingModeChange('markup')}
              disabled={!ready}
            >
              Changes Preview
            </button>
            <button
              type="button"
              className={`mode-pill-btn ${viewingMode === 'final' ? 'active' : ''}`}
              onClick={() => handleViewingModeChange('final')}
              disabled={!ready}
            >
              Final Version
            </button>
          </div>
          <span style={{ color: 'var(--text-muted)' }}>
            Read-only review. Switching preview modes does not modify the document.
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

        <aside className="editor-comments-pane" aria-label="Review & Comments">
          <div className="comments-pane-header">
            <div className="sidebar-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'changes'}
                className={`sidebar-tab-btn ${sidebarTab === 'changes' ? 'active' : ''}`}
                onClick={() => setSidebarTab('changes')}
              >
                <GitCompare size={14} />
                Changes
                <span className="badge badge-neutral">{pendingRevisions.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'comments'}
                className={`sidebar-tab-btn ${sidebarTab === 'comments' ? 'active' : ''}`}
                onClick={() => setSidebarTab('comments')}
              >
                <MessageSquare size={14} />
                Comments
                <span className="badge badge-neutral">{threads.length}</span>
              </button>
            </div>
          </div>

          {sidebarTab === 'changes' ? (
            <>
              <div className="comments-pane-tip review-bulk-bar">
                <span>
                  {pendingRevisions.length} pending &middot; {historicalRevisions.length} history
                </span>
                {pendingRevisions.length > 0 && (
                  <div className="review-bulk-actions">
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      onClick={() => handleBulkDecision('accepted')}
                      disabled={!ready || Boolean(busyChangeId)}
                    >
                      <CheckCheck size={13} />
                      Accept All
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() => handleBulkDecision('rejected')}
                      disabled={!ready || Boolean(busyChangeId)}
                    >
                      <XCircle size={13} />
                      Reject All
                    </button>
                  </div>
                )}
              </div>

              <div className="preview-comments-list">
                {pendingRevisions.length === 0 && historicalRevisions.length === 0 ? (
                  <div style={{ padding: 16, fontSize: 13, color: 'var(--text-muted)' }}>
                    No tracked changes recorded yet. Edit text in Track Changes mode in the Editor
                    to track revisions.
                  </div>
                ) : (
                  <>
                    {pendingRevisions.map((rev, idx) => {
                      const isActive = activeChangeId === rev.revisionId;
                      const isBusy = busyChangeId === rev.revisionId || busyChangeId === 'bulk';
                      return (
                        <div
                          key={rev.revisionId}
                          className={`preview-thread-card revision-card ${isActive ? 'active' : ''}`}
                          onClick={() => handleSelectChange(rev)}
                        >
                          <div className="preview-thread-header">
                            <div>
                              <strong className="preview-thread-author">
                                Change #{idx + 1} &middot; {rev.modificationType}
                              </strong>
                              <span className="preview-thread-time">
                                {rev.author} &middot; {formatCommentTime(rev.timestamp)}
                              </span>
                            </div>
                            <span className="badge badge-unsaved">Pending</span>
                          </div>

                          <div className="revision-diff-box">
                            {rev.originalContent && (
                              <div className="revision-del-text">
                                &minus; {rev.originalContent}
                              </div>
                            )}
                            {rev.updatedContent && (
                              <div className="revision-ins-text">
                                + {rev.updatedContent}
                              </div>
                            )}
                          </div>

                          {rev.commentText && (
                            <div className="preview-comment-quote">
                              Comment: &ldquo;{rev.commentText}&rdquo;
                            </div>
                          )}

                          <div
                            className="revision-card-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="btn btn-success btn-sm"
                              onClick={() => handleDecisionChange(rev, 'accepted')}
                              disabled={isBusy}
                            >
                              <Check size={13} />
                              Accept
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-outline btn-sm"
                              onClick={() => handleDecisionChange(rev, 'rejected')}
                              disabled={isBusy}
                            >
                              <X size={13} />
                              Reject
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {historicalRevisions.length > 0 && (
                      <div className="revision-history-section">
                        <div className="revision-history-heading">
                          <History size={13} />
                          <span>Revision History ({historicalRevisions.length})</span>
                        </div>
                        {historicalRevisions.map((rev, idx) => (
                          <div key={rev.revisionId} className="preview-thread-card resolved">
                            <div className="preview-thread-header">
                              <div>
                                <strong className="preview-thread-author">
                                  #{idx + 1} &middot; {rev.modificationType}
                                </strong>
                                <span className="preview-thread-time">
                                  {rev.author} &middot; {formatCommentTime(rev.timestamp)}
                                </span>
                              </div>
                              <span
                                className={`badge ${
                                  rev.status === 'accepted' ? 'badge-edited' : 'badge-preview'
                                }`}
                              >
                                {rev.status === 'accepted' ? 'Accepted' : 'Rejected'}
                              </span>
                            </div>
                            <div className="revision-diff-box">
                              {rev.originalContent && (
                                <div className="revision-del-text">
                                  &minus; {rev.originalContent}
                                </div>
                              )}
                              {rev.updatedContent && (
                                <div className="revision-ins-text">
                                  + {rev.updatedContent}
                                </div>
                              )}
                            </div>
                            {rev.commentText && (
                              <div className="preview-comment-quote">
                                Comment: &ldquo;{rev.commentText}&rdquo;
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="comments-pane-tip">
                Comments are organized by document section (newest first). Select text in the
                preview to add a new comment, reply, or resolve/reopen threads.
              </div>

              <form className="preview-new-comment-box" onSubmit={handleCreatePreviewComment}>
                <div className="preview-new-comment-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <MessageSquarePlus size={14} />
                    Add Comment
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {hasPreviewSelection ? 'Text selected' : 'Select text in document'}
                  </span>
                </div>
                <div className="preview-reply-form" style={{ marginTop: 6 }}>
                  <input
                    type="text"
                    className="preview-reply-input"
                    placeholder={
                      hasPreviewSelection
                        ? 'Comment on selected text...'
                        : 'Select text in preview first...'
                    }
                    value={newCommentText}
                    onChange={(e) => setNewCommentText(e.target.value)}
                    disabled={!ready || creatingComment}
                    data-preview-action="new-comment-input"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={!ready || !newCommentText.trim() || creatingComment}
                    data-preview-action="new-comment-submit"
                  >
                    <Send size={13} />
                    {creatingComment ? 'Adding...' : 'Comment'}
                  </button>
                </div>
              </form>

              <div className="preview-comments-list">
                {ready && sectionGroups.length === 0 ? (
                  <div style={{ padding: 16, fontSize: 13, color: 'var(--text-muted)' }}>
                    No sections or comments found in this document yet.
                  </div>
                ) : (
                  sectionGroups.map((group) => {
                    const isCollapsed = Boolean(collapsedSections[group.sectionKey]);
                    return (
                      <section
                        key={group.sectionKey}
                        className="section-group"
                        data-section-title={group.title}
                      >
                        <button
                          type="button"
                          className="section-header-btn"
                          onClick={() => toggleSection(group.sectionKey)}
                          aria-expanded={!isCollapsed}
                        >
                          <span className="section-header-left">
                            {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                            <span className="section-header-title">{group.title}</span>
                          </span>
                          <span className="badge badge-neutral">{group.threads.length}</span>
                        </button>

                        {!isCollapsed && (
                          <div className="section-threads-stack">
                            {group.threads.length === 0 ? (
                              <div className="section-empty-note">
                                No comments in this section yet.
                              </div>
                            ) : (
                              group.threads.map((thread) => {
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
                                      <div
                                        className="preview-thread-actions"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        {thread.replies.length > 0 && (
                                          <span
                                            className="badge badge-neutral"
                                            style={{ fontSize: 10.5 }}
                                            title={`${thread.replies.length} replies`}
                                          >
                                            {thread.replies.length}{' '}
                                            {thread.replies.length === 1 ? 'reply' : 'replies'}
                                          </span>
                                        )}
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
                                          {isResolved ? (
                                            <RotateCcw size={13} />
                                          ) : (
                                            <CheckCircle2 size={13} />
                                          )}
                                          {isResolved ? 'Reopen' : 'Resolve'}
                                        </button>
                                      </div>
                                    </div>

                                    {thread.anchoredText && (
                                      <div className="preview-comment-quote">
                                        &ldquo;{thread.anchoredText}&rdquo;
                                      </div>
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
                        )}
                      </section>
                    );
                  })
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
