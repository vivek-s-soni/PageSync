import React, { useEffect, useRef, useState } from 'react';
import { renderAsync } from 'docx-preview';
import {
  AlertCircle,
  ArrowLeft,
  Code2,
  Download,
  Edit3,
  MessageSquare,
} from 'lucide-react';
import {
  fetchDocumentBlob,
  fetchDocumentMetadata,
  fetchXmlFileList,
  getDownloadUrl,
} from '../utils/api.js';

/**
 * Wraps text nodes sitting between docx-preview's comment range markers
 * (<!-- start of comment #id --> ... <!-- end of comment #id -->)
 * in <mark class="preview-comment-highlight"> so commented text stays
 * visibly highlighted and clickable across all browsers.
 */
function applyCommentHighlightsToPreviewDom(rootEl) {
  if (!rootEl) return {};

  const commentWalker = document.createTreeWalker(rootEl, NodeFilter.SHOW_COMMENT);
  const starts = new Map();
  const pairs = [];

  let current;
  while ((current = commentWalker.nextNode())) {
    const val = current.nodeValue || '';
    const startMatch = /^start of comment #(.+)$/.exec(val);
    if (startMatch) {
      starts.set(startMatch[1], current);
      continue;
    }
    const endMatch = /^end of comment #(.+)$/.exec(val);
    if (endMatch) {
      const id = endMatch[1];
      const startNode = starts.get(id);
      if (startNode) {
        pairs.push({ id, startNode, endNode: current });
      }
    }
  }

  const quotedTextById = {};

  for (const { id, startNode, endNode } of pairs) {
    const range = document.createRange();
    try {
      range.setStartAfter(startNode);
      range.setEndBefore(endNode);
    } catch {
      continue;
    }

    const textNodes = [];
    const textWalker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    let tNode;
    while ((tNode = textWalker.nextNode())) {
      if (!tNode.nodeValue || !tNode.nodeValue.trim()) continue;
      if (tNode.parentElement?.closest('.docx-comment-popover')) continue;
      if (tNode.parentElement?.closest('.docx-comment-ref')) continue;
      try {
        if (range.intersectsNode(tNode)) {
          textNodes.push(tNode);
        }
      } catch {
        // ignore detached nodes
      }
    }

    const snippetParts = [];
    for (const node of textNodes) {
      snippetParts.push(node.nodeValue);
      const existingMark = node.parentElement?.closest('mark.preview-comment-highlight');
      if (existingMark) {
        const existingIds = (existingMark.getAttribute('data-comment-ids') || '').split(',');
        if (!existingIds.includes(id)) {
          existingMark.setAttribute('data-comment-ids', [...existingIds, id].filter(Boolean).join(','));
        }
        continue;
      }

      const mark = document.createElement('mark');
      mark.className = 'preview-comment-highlight';
      mark.setAttribute('data-comment-ids', id);
      node.parentNode?.insertBefore(mark, node);
      mark.appendChild(node);
    }

    quotedTextById[id] = snippetParts.join('').trim();
  }

  return quotedTextById;
}

export default function DocumentPreview({
  documentId,
  initialDocument,
  onBack,
  onOpenEditor,
  onOpenXml,
}) {
  const [docMeta, setDocMeta] = useState(initialDocument || null);
  const [comments, setComments] = useState([]);
  const [quotedByCommentId, setQuotedByCommentId] = useState({});
  const [activeCommentId, setActiveCommentId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const previewContainerRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const hostEl = previewContainerRef.current;

    async function loadAndRender() {
      setLoading(true);
      setError(null);
      setActiveCommentId(null);
      if (hostEl) {
        hostEl.innerHTML = '';
      }
      globalThis.CSS?.highlights?.delete?.('docx-comments');

      try {
        const [meta, blob, xmlInfo] = await Promise.all([
          fetchDocumentMetadata(documentId),
          fetchDocumentBlob(documentId),
          fetchXmlFileList(documentId).catch(() => ({ comments: [] })),
        ]);

        if (cancelled) return;
        setDocMeta(meta);
        setComments(xmlInfo?.comments || []);

        if (!hostEl) return;
        await renderAsync(blob, hostEl, null, {
          className: 'docx',
          inWrapper: true,
          hideWrapperOnPrint: false,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          ignoreLastRenderedPageBreak: true,
          experimental: false,
          trimXmlDeclaration: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          renderComments: true,
          debug: false,
        });

        if (cancelled) return;
        const quotedMap = applyCommentHighlightsToPreviewDom(hostEl);
        setQuotedByCommentId(quotedMap);
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Failed to render DOCX preview.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadAndRender();

    return () => {
      cancelled = true;
      globalThis.CSS?.highlights?.delete?.('docx-comments');
      if (hostEl) {
        hostEl.innerHTML = '';
      }
    };
  }, [documentId]);

  const handleFocusComment = (commentId) => {
    setActiveCommentId(commentId);
    const hostEl = previewContainerRef.current;
    if (!hostEl) return;

    // Clear previous active marks
    hostEl.querySelectorAll('mark.preview-comment-highlight.is-active').forEach((el) => {
      el.classList.remove('is-active');
    });

    const marks = Array.from(hostEl.querySelectorAll('mark.preview-comment-highlight')).filter((el) =>
      (el.getAttribute('data-comment-ids') || '').split(',').includes(String(commentId))
    );

    marks.forEach((el) => el.classList.add('is-active'));
    if (marks[0]) {
      marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div className="preview-page">
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft size={15} />
            Back to Dashboard
          </button>
          <div className="doc-title-bar">
            <span className="doc-title-name">{docMeta?.name || 'Document Preview'}</span>
            <span className="badge badge-neutral">Read-Only Preview</span>
            {docMeta?.status && (
              <span
                className={`badge ${
                  docMeta.status === 'Edited' ? 'badge-edited' : 'badge-uploaded'
                }`}
              >
                {docMeta.status}
              </span>
            )}
          </div>
        </div>

        <div className="topbar-actions">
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

      <div className="preview-workspace">
        <div className="preview-canvas">
          {loading && (
            <div className="loading-panel">
              <div className="spinner" />
              <span>Rendering saved DOCX with docx-preview...</span>
            </div>
          )}

          {error && (
            <div className="alert-banner alert-error" style={{ maxWidth: 720, margin: '24px auto' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={18} />
                <span>{error}</span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
                Return to Dashboard
              </button>
            </div>
          )}

          {/* Dedicated empty container managed exclusively by docx-preview */}
          <div ref={previewContainerRef} className="preview-container" />
        </div>

        {comments.length > 0 && (
          <aside className="preview-comments-pane" aria-label="Preview Comments">
            <div className="comments-pane-header">
              <h3>
                <MessageSquare size={15} />
                Comments
                <span className="badge badge-neutral">{comments.length}</span>
              </h3>
            </div>
            <div className="preview-comments-list">
              {comments.map((comment, idx) => {
                const isActive = String(activeCommentId) === String(comment.id);
                const quoted = quotedByCommentId[comment.id];
                return (
                  <button
                    key={`${comment.id}-${idx}`}
                    type="button"
                    className={`preview-comment-card ${isActive ? 'active' : ''}`}
                    onClick={() => handleFocusComment(comment.id)}
                  >
                    <div className="preview-comment-head">
                      <strong>{comment.author || 'Reviewer'}</strong>
                      {comment.date && (
                        <span>
                          {new Date(comment.date).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                    {quoted && (
                      <div className="preview-comment-quote">&ldquo;{quoted}&rdquo;</div>
                    )}
                    <div className="preview-comment-body">
                      {comment.text || '(empty comment)'}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
