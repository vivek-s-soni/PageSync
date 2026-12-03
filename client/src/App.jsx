import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import AuthPage from './components/AuthPage.jsx';
import Dashboard from './components/Dashboard.jsx';
import DocumentEditor from './components/DocumentEditor.jsx';
import DocumentPreview from './components/DocumentPreview.jsx';
import XMLViewer from './components/XMLViewer.jsx';
import {
  deleteDocument,
  fetchDocuments,
  uploadDocument,
} from './utils/api.js';

const SESSION_STORAGE_KEY = 'pagesync_session_v1';

function readStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function parseHashRoute() {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash || hash === '/') return { view: 'dashboard', documentId: null };
  const [route, id] = hash.split('/');
  if ((route === 'edit' || route === 'preview' || route === 'xml') && id) {
    return {
      view: route === 'edit' ? 'editor' : route,
      documentId: decodeURIComponent(id),
    };
  }
  return { view: 'dashboard', documentId: null };
}

export default function App() {
  const initialRoute = parseHashRoute();
  const [currentUser, setCurrentUser] = useState(readStoredSession);
  const [view, setView] = useState(initialRoute.view);
  const [activeDocId, setActiveDocId] = useState(initialRoute.documentId);
  const [activeDoc, setActiveDoc] = useState(null);

  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((type, message) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = (id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchDocuments();
      setDocuments(list);
    } catch (err) {
      setError(err.message || 'Failed to load saved documents.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  // Keep state synchronized with browser Back / Forward buttons
  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute();
      setView(parsed.view);
      setActiveDocId(parsed.documentId);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateTo = useCallback((nextView, doc = null) => {
    setError(null);
    if (nextView === 'dashboard' || !doc?.id) {
      window.location.hash = '';
      setView('dashboard');
      setActiveDocId(null);
      setActiveDoc(null);
      return;
    }

    const hashPrefix = nextView === 'editor' ? 'edit' : nextView;
    window.location.hash = `${hashPrefix}/${encodeURIComponent(doc.id)}`;
    setActiveDoc(doc);
    setActiveDocId(doc.id);
    setView(nextView);
  }, []);

  const handleBackToDashboard = useCallback(() => {
    navigateTo('dashboard');
    loadDocuments();
  }, [loadDocuments, navigateTo]);

  const handleUploadFile = async (file) => {
    if (!file.name.toLowerCase().endsWith('.docx')) {
      const msg = 'Invalid file type. Please select a Microsoft Word (.docx) file.';
      setError(msg);
      notify('error', msg);
      return;
    }

    setUploading(true);
    setError(null);
    try {
      const created = await uploadDocument(file);
      setDocuments((prev) => [created, ...prev]);
      notify('success', `Uploaded "${created.name}" successfully.`);
      navigateTo('editor', created);
    } catch (err) {
      const msg = err.message || 'Upload failed.';
      setError(msg);
      notify('error', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDocument = async (doc) => {
    try {
      await deleteDocument(doc.id);
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      notify('success', `Deleted "${doc.name}".`);
    } catch (err) {
      const msg = err.message || 'Failed to delete document.';
      setError(msg);
      notify('error', msg);
    }
  };

  const handleDocumentUpdated = useCallback((updatedDoc) => {
    setActiveDoc(updatedDoc);
    setDocuments((prev) =>
      prev.map((item) => (item.id === updatedDoc.id ? updatedDoc : item))
    );
  }, []);

  const handleAuthenticated = useCallback((user) => {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(user));
    setCurrentUser(user);
    notify('success', `Signed in as ${user.name}.`);
  }, [notify]);

  const handleLogout = useCallback(() => {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    window.location.hash = '';
    setView('dashboard');
    setActiveDocId(null);
    setActiveDoc(null);
    setCurrentUser(null);
  }, []);

  const resolvedDoc =
    activeDoc && activeDoc.id === activeDocId
      ? activeDoc
      : documents.find((d) => d.id === activeDocId) || null;

  if (!currentUser) {
    return <AuthPage onAuthenticated={handleAuthenticated} />;
  }

  return (
    <>
      {view === 'editor' && activeDocId ? (
        <DocumentEditor
          key={`editor-${activeDocId}`}
          documentId={activeDocId}
          initialDocument={resolvedDoc}
          onBack={handleBackToDashboard}
          onOpenPreview={(doc) => navigateTo('preview', doc)}
          onOpenXml={(doc) => navigateTo('xml', doc)}
          onDocumentUpdated={handleDocumentUpdated}
          notify={notify}
        />
      ) : view === 'preview' && activeDocId ? (
        <DocumentPreview
          key={`preview-${activeDocId}`}
          documentId={activeDocId}
          initialDocument={resolvedDoc}
          onBack={handleBackToDashboard}
          onOpenEditor={(doc) => navigateTo('editor', doc)}
          onOpenXml={(doc) => navigateTo('xml', doc)}
        />
      ) : view === 'xml' && activeDocId ? (
        <XMLViewer
          key={`xml-${activeDocId}`}
          documentId={activeDocId}
          initialDocument={resolvedDoc}
          onBack={handleBackToDashboard}
          onOpenEditor={(doc) => navigateTo('editor', doc)}
        />
      ) : (
        <Dashboard
          currentUser={currentUser}
          onLogout={handleLogout}
          documents={documents}
          loading={loading}
          uploading={uploading}
          error={error}
          onClearError={() => setError(null)}
          onRefresh={loadDocuments}
          onUploadFile={handleUploadFile}
          onOpenEditor={(doc) => navigateTo('editor', doc)}
          onOpenPreview={(doc) => navigateTo('preview', doc)}
          onOpenXml={(doc) => navigateTo('xml', doc)}
          onDeleteDocument={handleDeleteDocument}
        />
      )}

      {toasts.length > 0 && (
        <div className="toast-container" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast toast-${toast.type}`}>
              {toast.type === 'success' ? (
                <CheckCircle2 size={18} color="#059669" style={{ flexShrink: 0 }} />
              ) : toast.type === 'error' ? (
                <XCircle size={18} color="#dc2626" style={{ flexShrink: 0 }} />
              ) : (
                <Info size={18} color="#2563eb" style={{ flexShrink: 0 }} />
              )}
              <span>{toast.message}</span>
              <button
                type="button"
                className="toast-close"
                onClick={() => dismissToast(toast.id)}
                aria-label="Close notification"
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
