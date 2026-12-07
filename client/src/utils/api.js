/**
 * Safely parses a Fetch API response without blindly calling response.json().
 * Prevents "Unexpected end of JSON input" on empty or non-JSON error bodies.
 */
async function safeParseResponse(response) {
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    throw new Error(`Failed to read server response (HTTP ${response.status}).`);
  }

  let data = null;
  if (rawText && rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const serverMsg =
      (data && (data.error || data.message)) ||
      (rawText && rawText.trim() && !rawText.trim().startsWith('<') ? rawText.trim().slice(0, 240) : '') ||
      `Request failed with HTTP ${response.status} ${response.statusText || ''}`.trim();
    throw new Error(serverMsg);
  }

  if (data === null && rawText.trim().length > 0) {
    throw new Error('Server returned an unexpected non-JSON response.');
  }

  return data ?? {};
}

async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      cache: 'no-store',
      ...options,
    });
  } catch {
    throw new Error('Network error: unable to reach the backend server. Please ensure it is running.');
  }
  return safeParseResponse(response);
}

export async function fetchDocuments() {
  const data = await request('/api/documents');
  return data.documents || [];
}

export async function fetchDocumentMetadata(id) {
  const data = await request(`/api/documents/${encodeURIComponent(id)}`);
  return data.document;
}

export async function uploadDocument(file) {
  const formData = new FormData();
  formData.append('file', file);
  const data = await request('/api/documents/upload', {
    method: 'POST',
    body: formData,
  });
  return data.document;
}

export async function fetchDocumentBlob(id, variant = 'edited') {
  let response;
  const variantQuery = variant === 'original' ? '&variant=original' : '';
  try {
    response = await fetch(
      `/api/documents/${encodeURIComponent(id)}/file?t=${Date.now()}${variantQuery}`,
      {
        cache: 'no-store',
      }
    );
  } catch {
    throw new Error('Network error while loading document file from server.');
  }

  if (!response.ok) {
    await safeParseResponse(response);
  }

  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error('Received empty DOCX file from server.');
  }
  return blob;
}

export async function saveDocumentBlob(id, blob, filename = 'edited.docx') {
  const formData = new FormData();
  formData.append('file', blob, filename);
  const data = await request(`/api/documents/${encodeURIComponent(id)}/save`, {
    method: 'PUT',
    body: formData,
  });
  return data;
}

export async function deleteDocument(id) {
  return request(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function fetchXmlFileList(id) {
  return request(`/api/documents/${encodeURIComponent(id)}/xml`);
}

export async function fetchXmlFileContent(id, filepath) {
  const encoded = filepath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return request(`/api/documents/${encodeURIComponent(id)}/xml/${encoded}`);
}

export function getDownloadUrl(id) {
  return `/api/documents/${encodeURIComponent(id)}/download`;
}

export function getXmlDownloadUrl(id, filepath) {
  const encoded = filepath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `/api/documents/${encodeURIComponent(id)}/xml-download/${encoded}`;
}

export async function fetchRevisions(id) {
  const data = await request(`/api/documents/${encodeURIComponent(id)}/revisions`);
  return data.revisions || [];
}

export async function syncRevisions(id, revisions) {
  const data = await request(`/api/documents/${encodeURIComponent(id)}/revisions/sync`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revisions }),
  });
  return data.revisions || [];
}

export async function updateRevisionStatus(id, revisionId, status, resolvedBy) {
  const data = await request(
    `/api/documents/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revisionId)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, resolvedBy }),
    }
  );
  return data.revisions || [];
}

export async function bulkUpdateRevisions(id, status, resolvedBy) {
  const data = await request(`/api/documents/${encodeURIComponent(id)}/revisions/bulk-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, resolvedBy }),
  });
  return data.revisions || [];
}
