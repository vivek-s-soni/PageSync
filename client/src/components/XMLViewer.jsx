import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  Edit3,
  FileCode2,
  MessageSquare,
} from 'lucide-react';
import {
  fetchXmlFileContent,
  fetchXmlFileList,
  getXmlDownloadUrl,
} from '../utils/api.js';

function formatBytes(bytes) {
  if (typeof bytes !== 'number') return '';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * Indents compact single-line OOXML into readable multi-line XML.
 */
function formatXml(xmlString) {
  if (!xmlString) return '';
  const cleaned = xmlString.replace(/>\s+</g, '><').trim();
  const tokens = cleaned.replace(/(>)(<)(\/*)/g, '$1\n$2$3').split('\n');
  let indent = 0;
  const lines = [];

  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    if (/^<\/\w/.test(trimmed)) {
      indent = Math.max(0, indent - 1);
    }

    lines.push(`${'  '.repeat(indent)}${trimmed}`);

    if (
      /^<\w[^>]*[^/]?>$/.test(trimmed) &&
      !trimmed.startsWith('<?') &&
      !trimmed.startsWith('<!') &&
      !trimmed.includes('</')
    ) {
      indent += 1;
    }
  }

  return lines.join('\n');
}

/**
 * Renders syntax-highlighted XML tokens safely as React elements.
 */
function HighlightedXml({ xml }) {
  const elements = useMemo(() => {
    const nodes = [];
    const tokenRegex = /(<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<\/?[A-Za-z0-9_:-]+(?:\s+[^<>]*?)?\/?>)/g;
    let lastIndex = 0;
    let match;
    let key = 0;

    while ((match = tokenRegex.exec(xml)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(xml.slice(lastIndex, match.index));
      }
      const part = match[0];
      if (part.startsWith('<?')) {
        nodes.push(
          <span key={key++} className="xml-decl">
            {part}
          </span>
        );
      } else if (part.startsWith('<!--')) {
        nodes.push(
          <span key={key++} className="xml-comment">
            {part}
          </span>
        );
      } else {
        // Highlight tag name and attributes
        const tagMatch = /^(<\/?[A-Za-z0-9_:-]+)([\s\S]*?)(\/?>)$/.exec(part);
        if (!tagMatch) {
          nodes.push(
            <span key={key++} className="xml-tag">
              {part}
            </span>
          );
        } else {
          const [, openTag, attrsRaw, closeBracket] = tagMatch;
          const attrNodes = [];
          const attrRegex = /(\s+[A-Za-z0-9_:-]+)(=)("[^"]*"|'[^']*')/g;
          let attrLast = 0;
          let aMatch;
          let aKey = 0;

          while ((aMatch = attrRegex.exec(attrsRaw)) !== null) {
            if (aMatch.index > attrLast) {
              attrNodes.push(attrsRaw.slice(attrLast, aMatch.index));
            }
            attrNodes.push(
              <span key={`an-${aKey}`} className="xml-attr-name">
                {aMatch[1]}
              </span>,
              aMatch[2],
              <span key={`av-${aKey}`} className="xml-attr-val">
                {aMatch[3]}
              </span>
            );
            aKey += 1;
            attrLast = aMatch.index + aMatch[0].length;
          }
          if (attrLast < attrsRaw.length) {
            attrNodes.push(attrsRaw.slice(attrLast));
          }

          nodes.push(
            <span key={key++}>
              <span className="xml-tag">{openTag}</span>
              {attrNodes}
              <span className="xml-tag">{closeBracket}</span>
            </span>
          );
        }
      }
      lastIndex = match.index + part.length;
    }

    if (lastIndex < xml.length) {
      nodes.push(xml.slice(lastIndex));
    }

    return nodes;
  }, [xml]);

  return <pre className="xml-code-pre">{elements}</pre>;
}

export default function XMLViewer({ documentId, initialDocument, onBack, onOpenEditor }) {
  const [docName, setDocName] = useState(initialDocument?.name || 'Document XML');
  const [files, setFiles] = useState([]);
  const [comments, setComments] = useState([]);
  const [selectedFile, setSelectedFile] = useState('');
  const [xmlContent, setXmlContent] = useState('');
  const [prettyPrint, setPrettyPrint] = useState(true);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingContent, setLoadingContent] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadList() {
      setLoadingList(true);
      setError(null);
      try {
        const data = await fetchXmlFileList(documentId);
        if (cancelled) return;
        setDocName(data.documentName || initialDocument?.name || 'Document XML');
        setFiles(data.files || []);
        setComments(data.comments || []);

        const defaultFile =
          data.files?.find((f) => f.path === 'word/document.xml')?.path ||
          data.files?.[0]?.path ||
          '';
        setSelectedFile(defaultFile);
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Failed to load XML file list.');
        }
      } finally {
        if (!cancelled) {
          setLoadingList(false);
        }
      }
    }

    loadList();
    return () => {
      cancelled = true;
    };
  }, [documentId, initialDocument?.name]);

  useEffect(() => {
    if (!selectedFile) {
      setXmlContent('');
      return;
    }

    let cancelled = false;
    async function loadFile() {
      setLoadingContent(true);
      setError(null);
      try {
        const data = await fetchXmlFileContent(documentId, selectedFile);
        if (!cancelled) {
          setXmlContent(data.content || '');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || `Failed to load ${selectedFile}`);
        }
      } finally {
        if (!cancelled) {
          setLoadingContent(false);
        }
      }
    }

    loadFile();
    return () => {
      cancelled = true;
    };
  }, [documentId, selectedFile]);

  const displayedXml = useMemo(() => {
    if (!xmlContent) return '';
    return prettyPrint ? formatXml(xmlContent) : xmlContent;
  }, [xmlContent, prettyPrint]);

  const handleCopy = async () => {
    if (!displayedXml) return;
    try {
      await navigator.clipboard.writeText(displayedXml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Could not copy XML to clipboard.');
    }
  };

  const hasCommentsXml = files.some((f) => f.path === 'word/comments.xml');

  return (
    <div className="xml-page">
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft size={15} />
            Back to Dashboard
          </button>
          <div className="doc-title-bar">
            <span className="doc-title-name">{docName}</span>
            <span className="badge badge-neutral">
              <Code2 size={12} />
              XML Inspector
            </span>
          </div>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onOpenEditor({ id: documentId, name: docName })}
          >
            <Edit3 size={15} />
            Open in Editor
          </button>
        </div>
      </header>

      {error && (
        <div className="alert-banner alert-error" style={{ margin: '12px 16px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="xml-layout">
        <aside className="xml-sidebar">
          <div className="xml-sidebar-section">
            Extracted DOCX Parts ({files.length})
          </div>

          {loadingList ? (
            <div className="loading-panel" style={{ padding: 24 }}>
              <div className="spinner" />
              <span>Loading XML parts...</span>
            </div>
          ) : (
            <div className="xml-file-list">
              {files.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  className={`xml-file-btn ${selectedFile === file.path ? 'active' : ''}`}
                  onClick={() => setSelectedFile(file.path)}
                  title={file.path}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <FileCode2 size={14} style={{ flexShrink: 0 }} />
                    <span className="xml-file-path">{file.path}</span>
                  </span>
                  <span className="xml-file-size">{formatBytes(file.size)}</span>
                </button>
              ))}
            </div>
          )}

          <div className="xml-comments-summary">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <strong style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <MessageSquare size={13} />
                Comments in XML ({comments.length})
              </strong>
              {hasCommentsXml && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ padding: '3px 8px', fontSize: 11.5 }}
                  onClick={() => setSelectedFile('word/comments.xml')}
                >
                  Open comments.xml
                </button>
              )}
            </div>

            {comments.length === 0 ? (
              <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                No comments stored in <code>word/comments.xml</code> yet.
              </p>
            ) : (
              comments.map((c, idx) => (
                <div key={`${c.id}-${idx}`} className="xml-comment-item">
                  <div className="xml-comment-meta">
                    <span>
                      <strong>#{c.id}</strong> · {c.author}
                    </span>
                    {c.date && <span>{new Date(c.date).toLocaleDateString()}</span>}
                  </div>
                  <div style={{ color: 'var(--text-primary)' }}>{c.text || '(empty comment)'}</div>
                </div>
              ))
            )}
          </div>
        </aside>

        <section className="xml-main">
          <div className="xml-main-header">
            <span className="xml-main-filename">{selectedFile || 'Select an XML file'}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setPrettyPrint((p) => !p)}
                disabled={!xmlContent}
              >
                {prettyPrint ? 'Raw XML' : 'Format XML'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleCopy}
                disabled={!displayedXml}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied!' : 'Copy XML'}
              </button>
              {selectedFile && (
                <a
                  className="btn btn-primary btn-sm"
                  href={getXmlDownloadUrl(documentId, selectedFile)}
                  download={selectedFile.split('/').pop()}
                >
                  <Download size={14} />
                  Download XML
                </a>
              )}
            </div>
          </div>

          <div className="xml-code-scroll">
            {loadingContent ? (
              <div className="loading-panel" style={{ color: '#cbd5e1' }}>
                <div className="spinner" />
                <span>Loading {selectedFile}...</span>
              </div>
            ) : displayedXml ? (
              <HighlightedXml xml={displayedXml} />
            ) : (
              <div style={{ color: '#94a3b8', fontSize: 13 }}>
                Select an XML file from the left sidebar to inspect its contents.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
