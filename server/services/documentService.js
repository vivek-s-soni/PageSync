import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { v4 as uuidv4 } from 'uuid';
import {
  extractXmlEntries,
  parseCommentsSummary,
  sanitizeFilename,
  validateDocxBuffer,
} from '../utils/docxUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STORAGE_DIR = path.resolve(__dirname, '..', '..', 'saved-documents');

export function getStorageDir() {
  return process.env.STORAGE_DIR
    ? path.resolve(process.cwd(), process.env.STORAGE_DIR)
    : DEFAULT_STORAGE_DIR;
}

async function ensureStorageRoot() {
  const root = getStorageDir();
  await fs.mkdir(root, { recursive: true });
  return root;
}

/**
 * Resolves and validates a document directory path, blocking path traversal.
 */
function resolveDocumentDir(id) {
  if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    const err = new Error('Invalid document ID.');
    err.status = 400;
    throw err;
  }
  const root = getStorageDir();
  const docDir = path.resolve(root, id);
  if (!docDir.startsWith(root + path.sep)) {
    const err = new Error('Invalid document path.');
    err.status = 400;
    throw err;
  }
  return docDir;
}

async function readMetadataFile(docDir) {
  const metaPath = path.join(docDir, 'metadata.json');
  try {
    const raw = await fs.readFile(metaPath, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

/**
 * Writes extracted XML files to the document folder:
 * - top-level document.xml and comments.xml (if present)
 * - full extracted XML tree under xml/
 */
async function syncExtractedXml(docDir, xmlEntries) {
  const xmlRoot = path.join(docDir, 'xml');
  await fs.rm(xmlRoot, { recursive: true, force: true });
  await fs.mkdir(xmlRoot, { recursive: true });

  for (const [archivePath, content] of Object.entries(xmlEntries)) {
    const targetPath = path.resolve(xmlRoot, archivePath);
    if (!targetPath.startsWith(xmlRoot + path.sep)) {
      continue;
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, content, 'utf-8');
  }

  // Keep top-level document.xml and comments.xml per storage structure specification
  if (xmlEntries['word/document.xml']) {
    await fs.writeFile(path.join(docDir, 'document.xml'), xmlEntries['word/document.xml'], 'utf-8');
  }

  const topCommentsPath = path.join(docDir, 'comments.xml');
  if (xmlEntries['word/comments.xml']) {
    await fs.writeFile(topCommentsPath, xmlEntries['word/comments.xml'], 'utf-8');
  } else {
    await fs.rm(topCommentsPath, { force: true });
  }
}

/**
 * Creates a new persistently stored document from an uploaded DOCX buffer.
 */
export async function createDocument({ originalName, buffer }) {
  const zip = await validateDocxBuffer(buffer);
  const xmlEntries = await extractXmlEntries(zip);
  const comments = parseCommentsSummary(xmlEntries['word/comments.xml']);

  await ensureStorageRoot();
  const id = uuidv4();
  const docDir = resolveDocumentDir(id);
  await fs.mkdir(docDir, { recursive: true });

  const safeName = sanitizeFilename(originalName);
  const now = new Date().toISOString();

  await fs.writeFile(path.join(docDir, 'original.docx'), buffer);
  await fs.writeFile(path.join(docDir, 'edited.docx'), buffer);
  await syncExtractedXml(docDir, xmlEntries);

  const metadata = {
    id,
    name: safeName,
    originalName: safeName,
    uploadDate: now,
    lastModified: now,
    fileSize: buffer.length,
    status: 'Uploaded',
    hasComments: comments.length > 0,
    commentCount: comments.length,
    xmlFiles: Object.keys(xmlEntries),
    version: 1,
  };

  await fs.writeFile(path.join(docDir, 'metadata.json'), JSON.stringify(metadata, null, 2), 'utf-8');
  return metadata;
}

/**
 * Lists all saved documents sorted by most recently modified.
 */
export async function listDocuments() {
  const root = await ensureStorageRoot();
  const entries = await fs.readdir(root, { withFileTypes: true });
  const docs = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const docDir = path.join(root, entry.name);
    const metadata = await readMetadataFile(docDir);
    if (metadata) {
      docs.push(metadata);
    }
  }

  docs.sort((a, b) => new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime());
  return docs;
}

/**
 * Fetches metadata for a single document by ID.
 */
export async function getDocumentMetadata(id) {
  const docDir = resolveDocumentDir(id);
  const metadata = await readMetadataFile(docDir);
  if (!metadata) {
    const err = new Error('Document not found.');
    err.status = 404;
    throw err;
  }
  return metadata;
}

/**
 * Returns the path and filename for the latest saved DOCX file.
 */
export async function getDocumentFileInfo(id) {
  const metadata = await getDocumentMetadata(id);
  const docDir = resolveDocumentDir(id);
  const editedPath = path.join(docDir, 'edited.docx');
  const originalPath = path.join(docDir, 'original.docx');

  try {
    await fs.access(editedPath);
    return { filePath: editedPath, metadata };
  } catch {
    try {
      await fs.access(originalPath);
      return { filePath: originalPath, metadata };
    } catch {
      const err = new Error('Saved DOCX file is missing on server.');
      err.status = 404;
      throw err;
    }
  }
}

/**
 * Saves an edited DOCX buffer over edited.docx, re-extracts XML, and updates metadata.
 */
export async function saveEditedDocument(id, buffer) {
  const existing = await getDocumentMetadata(id);
  const docDir = resolveDocumentDir(id);

  const zip = await validateDocxBuffer(buffer);
  const xmlEntries = await extractXmlEntries(zip);
  const comments = parseCommentsSummary(xmlEntries['word/comments.xml']);

  // Write atomically via temp file before renaming to edited.docx
  const editedPath = path.join(docDir, 'edited.docx');
  const tempPath = path.join(docDir, `edited.${Date.now()}.tmp.docx`);
  await fs.writeFile(tempPath, buffer);
  await fs.rename(tempPath, editedPath);

  await syncExtractedXml(docDir, xmlEntries);

  const updated = {
    ...existing,
    lastModified: new Date().toISOString(),
    fileSize: buffer.length,
    status: 'Edited',
    hasComments: comments.length > 0,
    commentCount: comments.length,
    xmlFiles: Object.keys(xmlEntries),
    version: (existing.version || 1) + 1,
  };

  await fs.writeFile(path.join(docDir, 'metadata.json'), JSON.stringify(updated, null, 2), 'utf-8');
  return updated;
}

/**
 * Lists extracted XML files and parsed comments summary for a document.
 */
export async function listDocumentXmlFiles(id) {
  const metadata = await getDocumentMetadata(id);
  const docDir = resolveDocumentDir(id);
  const xmlRoot = path.join(docDir, 'xml');

  const files = [];
  async function walk(dir, prefix = '') {
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), rel);
      } else {
        const stat = await fs.stat(path.join(dir, entry.name));
        files.push({ path: rel, size: stat.size });
      }
    }
  }

  await walk(xmlRoot);

  // If xml/ folder was somehow missing (e.g. legacy folder), extract on the fly from edited.docx
  if (files.length === 0) {
    const { filePath } = await getDocumentFileInfo(id);
    const buffer = await fs.readFile(filePath);
    const zip = await validateDocxBuffer(buffer);
    const xmlEntries = await extractXmlEntries(zip);
    await syncExtractedXml(docDir, xmlEntries);
    for (const [rel, content] of Object.entries(xmlEntries)) {
      files.push({ path: rel, size: Buffer.byteLength(content, 'utf-8') });
    }
  }

  // Prioritize common WordprocessingML files first
  const priority = [
    'word/document.xml',
    'word/comments.xml',
    'word/styles.xml',
    'word/numbering.xml',
    'word/settings.xml',
    'word/_rels/document.xml.rels',
    '[Content_Types].xml',
    '_rels/.rels',
  ];

  files.sort((a, b) => {
    const idxA = priority.indexOf(a.path);
    const idxB = priority.indexOf(b.path);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.path.localeCompare(b.path);
  });

  // Read comments summary if word/comments.xml exists
  let comments = [];
  const commentsPath = path.join(docDir, 'xml', 'word', 'comments.xml');
  try {
    const commentsXml = await fs.readFile(commentsPath, 'utf-8');
    comments = parseCommentsSummary(commentsXml);
  } catch {
    comments = [];
  }

  return {
    documentId: metadata.id,
    documentName: metadata.name,
    files,
    comments,
  };
}

/**
 * Reads a specific extracted XML file from a document's xml/ directory.
 */
export async function getDocumentXmlContent(id, requestedPath) {
  await getDocumentMetadata(id);
  const docDir = resolveDocumentDir(id);
  const xmlRoot = path.join(docDir, 'xml');

  const decoded = decodeURIComponent(requestedPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!decoded || decoded.includes('..') || decoded.includes('\0')) {
    const err = new Error('Invalid XML filename.');
    err.status = 400;
    throw err;
  }

  // Allow shorthand 'document.xml' or 'comments.xml' as aliases for word/*.xml
  const candidatePaths = [decoded];
  if (!decoded.includes('/')) {
    candidatePaths.push(`word/${decoded}`);
  }

  for (const candidate of candidatePaths) {
    const targetPath = path.resolve(xmlRoot, candidate);
    if (!targetPath.startsWith(xmlRoot + path.sep)) continue;
    try {
      const content = await fs.readFile(targetPath, 'utf-8');
      return { filename: candidate, content };
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  const err = new Error(`XML file "${decoded}" not found in this document.`);
  err.status = 404;
  throw err;
}

/**
 * Permanently deletes a document and its dedicated storage folder.
 */
export async function deleteDocument(id) {
  const metadata = await getDocumentMetadata(id);
  const docDir = resolveDocumentDir(id);
  await fs.rm(docDir, { recursive: true, force: true });
  return metadata;
}
