import React from 'react';
import {
  Code2,
  Download,
  Edit3,
  Eye,
  FileText,
  MessageSquare,
  Trash2,
} from 'lucide-react';
import { getDownloadUrl } from '../utils/api.js';

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || Number.isNaN(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DocumentCard({
  doc,
  onOpenEditor,
  onOpenPreview,
  onOpenXml,
  onRequestDelete,
}) {
  const isEdited = doc.status === 'Edited';

  return (
    <article className="doc-card" data-testid={`doc-card-${doc.id}`}>
      <div className="doc-card-head">
        <div className="doc-card-title-wrap">
          <div className="doc-file-icon" aria-hidden="true">
            <FileText size={20} />
          </div>
          <div>
            <h3 className="doc-card-name">{doc.name}</h3>
            <div className="doc-card-id" title={doc.id}>
              ID: {doc.id.slice(0, 8)}...
            </div>
          </div>
        </div>
        <span className={`badge ${isEdited ? 'badge-edited' : 'badge-uploaded'}`}>
          {doc.status || 'Uploaded'}
        </span>
      </div>

      <div className="doc-card-details">
        <div className="doc-card-details-inner">
          <div className="doc-meta-grid">
            <div>
              <span className="doc-meta-label">Uploaded</span>
              <span className="doc-meta-value">{formatDate(doc.uploadDate)}</span>
            </div>
            <div>
              <span className="doc-meta-label">Last Modified</span>
              <span className="doc-meta-value">{formatDate(doc.lastModified)}</span>
            </div>
            <div>
              <span className="doc-meta-label">File Size</span>
              <span className="doc-meta-value">{formatBytes(doc.fileSize)}</span>
            </div>
            <div>
              <span className="doc-meta-label">Comments</span>
              <span className="doc-meta-value" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MessageSquare size={13} />
                {doc.commentCount ?? 0}
              </span>
            </div>
          </div>

          <div className="doc-card-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenEditor(doc)}
            >
              <Edit3 size={14} />
              Open / Edit
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onOpenPreview(doc)}
            >
              <Eye size={14} />
              Preview
            </button>

            <a
              className="btn btn-secondary btn-sm"
              href={getDownloadUrl(doc.id)}
              download={doc.name}
            >
              <Download size={14} />
              Download
            </a>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onOpenXml(doc)}
            >
              <Code2 size={14} />
              View XML
            </button>

            <button
              type="button"
              className="btn btn-danger-outline btn-sm"
              onClick={() => onRequestDelete(doc)}
            >
              <Trash2 size={14} />
              Delete
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
