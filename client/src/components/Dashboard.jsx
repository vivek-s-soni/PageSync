import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  FileText,
  FolderOpen,
  LogOut,
  RefreshCw,
  Search,
  Upload,
  User,
} from 'lucide-react';
import DocumentCard from './DocumentCard.jsx';
import AutumnForestBackground from './AutumnForestBackground.jsx';

export default function Dashboard({
  currentUser,
  onLogout,
  documents,
  loading,
  uploading,
  error,
  onClearError,
  onRefresh,
  onUploadFile,
  onOpenEditor,
  onOpenPreview,
  onOpenXml,
  onDeleteDocument,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const fileInputRef = useRef(null);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter(
      (doc) =>
        (doc.name || '').toLowerCase().includes(q) ||
        (doc.id || '').toLowerCase().includes(q) ||
        (doc.status || '').toLowerCase().includes(q)
    );
  }, [documents, searchQuery]);

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    // Reset input so the same file can be re-selected if needed
    event.target.value = '';
    if (!file) return;
    await onUploadFile(file);
  };

  const triggerUploadPicker = () => {
    fileInputRef.current?.click();
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await onDeleteDocument(pendingDelete);
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="app-shell">
      <AutumnForestBackground />
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <span className="logo-mark" aria-hidden="true">
              P
            </span>
            <div className="brand-text-group">
              <span className="brand-name">PageSync</span>
              <span className="brand-subtitle">DOCX Editing, Review &amp; XML Inspection</span>
            </div>
          </div>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? 'spinner-icon' : ''} />
            Refresh
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={triggerUploadPicker}
            disabled={uploading}
          >
            {uploading ? (
              <>
                <span className="spinner spinner-sm" />
                Uploading...
              </>
            ) : (
              <>
                <Upload size={15} />
                Upload New DOCX
              </>
            )}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={handleFileChange}
            style={{ display: 'none' }}
            aria-label="Upload DOCX file"
          />

          {currentUser && (
            <div className="user-session-chip">
              <User size={14} />
              <span>{currentUser.name}</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onLogout}
                title="Sign out"
                aria-label="Sign out"
                style={{ padding: '4px 7px' }}
              >
                <LogOut size={14} />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="dashboard-main">
        <section className="editorial-hero" aria-label="Workspace overview">
          <p className="eyebrow">
            <span className="dot" aria-hidden="true" />
            PageSync Studio · Live OOXML Workspace
          </p>
          <div className="dashboard-header-row">
            <div>
              <h1 className="dashboard-title">
                Crafted <em>Document</em> Library
              </h1>
              <p className="dashboard-desc">
                Upload Word (.docx) documents, edit content and comments with SuperDoc, preview
                saved versions, and inspect extracted OOXML files.
              </p>
            </div>
            <div className="hero-stats-pill">
              <span>
                <strong>{documents.length}</strong>{' '}
                {documents.length === 1 ? 'document' : 'documents'}
              </span>
            </div>
          </div>
        </section>

        <div className="marquee" aria-hidden="true">
          <div className="marquee-track">
            <span>Word (.docx) Editing</span>
            <span className="marquee-sep">✦</span>
            <span>Read-Only Comment Review</span>
            <span className="marquee-sep">✦</span>
            <span>Thread Replies &amp; Resolve</span>
            <span className="marquee-sep">✦</span>
            <span>OOXML Source Inspection</span>
            <span className="marquee-sep">✦</span>
            <span>Word (.docx) Editing</span>
            <span className="marquee-sep">✦</span>
            <span>Read-Only Comment Review</span>
            <span className="marquee-sep">✦</span>
            <span>Thread Replies &amp; Resolve</span>
            <span className="marquee-sep">✦</span>
            <span>OOXML Source Inspection</span>
            <span className="marquee-sep">✦</span>
          </div>
        </div>

        {error && (
          <div className="alert-banner alert-error" role="alert">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={17} />
              <span>{error}</span>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClearError}>
              Dismiss
            </button>
          </div>
        )}

        <div className="toolbar-row">
          <div className="search-box">
            <Search size={16} className="search-icon" />
            <input
              type="search"
              className="search-input"
              placeholder="Search saved documents by name, status, or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="stats-summary">
            Showing {filteredDocuments.length} of {documents.length}{' '}
            {documents.length === 1 ? 'document' : 'documents'}
          </div>
        </div>

        {loading && documents.length === 0 ? (
          <div className="loading-panel">
            <div className="spinner" />
            <span>Loading saved documents from server...</span>
          </div>
        ) : documents.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <FolderOpen size={26} />
            </div>
            <h3>No saved documents yet</h3>
            <p>
              Upload a Microsoft Word <code>.docx</code> file to create a persistent workspace with
              revision history, comments, Word-layout preview, and XML inspection.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={triggerUploadPicker}
              disabled={uploading}
            >
              <Upload size={16} />
              Upload DOCX Document
            </button>
          </div>
        ) : filteredDocuments.length === 0 ? (
          <div className="empty-state">
            <h3>No matching documents</h3>
            <p>No saved documents matched &ldquo;{searchQuery}&rdquo;.</p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setSearchQuery('')}
            >
              Clear Search
            </button>
          </div>
        ) : (
          <div className="doc-grid">
            {filteredDocuments.map((doc) => (
              <DocumentCard
                key={doc.id}
                doc={doc}
                onOpenEditor={onOpenEditor}
                onOpenPreview={onOpenPreview}
                onOpenXml={onOpenXml}
                onRequestDelete={setPendingDelete}
              />
            ))}
          </div>
        )}
      </main>

      {pendingDelete && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <h3>Delete Document?</h3>
            <p>
              This will permanently remove <strong>{pendingDelete.name}</strong> and its entire
              storage folder (including original, edited DOCX, and extracted XML files) from the
              server.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPendingDelete(null)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                style={{ background: '#dc2626', color: '#fff', borderColor: '#dc2626' }}
                onClick={confirmDelete}
                disabled={deleting}
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
