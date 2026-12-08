import React from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import { formatCommentTime } from '../utils/sectionComments.js';

/**
 * Shared section-wise comments list used in both DocumentPreview and DocumentEditor.
 */
export default function SectionCommentsList({
  ready,
  sectionGroups,
  collapsedSections,
  onToggleSection,
  activeCommentId,
  replyDrafts,
  busyThreadId,
  onSelectThread,
  onResolveToggle,
  onDeleteThread,
  onReplySubmit,
  onReplyDraftChange,
}) {
  return (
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
                onClick={() => onToggleSection(group.sectionKey)}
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
                    <div className="section-empty-note">No comments in this section yet.</div>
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
                          onClick={() => onSelectThread(thread.commentId)}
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
                                onClick={() => onResolveToggle(thread)}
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
                              {onDeleteThread && (
                                <button
                                  type="button"
                                  className="btn btn-danger-outline btn-sm"
                                  onClick={() => onDeleteThread(thread)}
                                  disabled={isBusy}
                                  data-preview-action="delete"
                                  title="Delete comment"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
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
                              onSubmit={(e) => onReplySubmit(thread.commentId, e)}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <textarea
                                className="preview-reply-input"
                                rows={2}
                                placeholder="Write a reply..."
                                value={draft}
                                disabled={isBusy}
                                onChange={(e) =>
                                  onReplyDraftChange(thread.commentId, e.target.value)
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    onReplySubmit(thread.commentId, e);
                                  }
                                }}
                              />
                              <button
                                type="submit"
                                className="btn btn-primary btn-sm"
                                disabled={isBusy || !draft.trim()}
                                data-preview-action="reply-submit"
                              >
                                <Send size={13} />
                                Reply
                              </button>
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
  );
}
