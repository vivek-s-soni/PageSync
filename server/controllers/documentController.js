import path from 'node:path';
import * as documentService from '../services/documentService.js';

function getUploadedFile(req) {
  if (req.file) return req.file;
  if (Array.isArray(req.files) && req.files.length > 0) return req.files[0];
  return null;
}

export async function uploadDocument(req, res, next) {
  try {
    const file = getUploadedFile(req);
    if (!file) {
      return res.status(400).json({ error: 'No file uploaded. Please select a .docx file.' });
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.docx') {
      return res.status(400).json({
        error: `Invalid file type "${ext || 'unknown'}". Only .docx Microsoft Word documents are supported.`,
      });
    }

    const metadata = await documentService.createDocument({
      originalName: file.originalname,
      buffer: file.buffer,
    });

    return res.status(201).json({ document: metadata });
  } catch (err) {
    return next(err);
  }
}

export async function listDocuments(_req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const documents = await documentService.listDocuments();
    return res.json({ documents });
  } catch (err) {
    return next(err);
  }
}

export async function getDocument(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const document = await documentService.getDocumentMetadata(req.params.id);
    return res.json({ document });
  } catch (err) {
    return next(err);
  }
}

export async function getDocumentFile(req, res, next) {
  try {
    const variant = req.query.variant === 'original' ? 'original' : 'edited';
    const { filePath, metadata } = await documentService.getDocumentFileInfo(req.params.id, variant);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `inline; filename="${encodeURIComponent(metadata.name)}"`,
      'Cache-Control': 'no-store',
    });
    return res.sendFile(filePath);
  } catch (err) {
    return next(err);
  }
}

export async function downloadDocument(req, res, next) {
  try {
    const { filePath, metadata } = await documentService.getDocumentFileInfo(req.params.id);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Cache-Control': 'no-store',
    });
    return res.download(filePath, metadata.name);
  } catch (err) {
    return next(err);
  }
}

export async function saveDocument(req, res, next) {
  try {
    const file = getUploadedFile(req);
    let buffer = file?.buffer;

    if (!buffer && Buffer.isBuffer(req.body) && req.body.length > 0) {
      buffer = req.body;
    }

    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ error: 'No document payload received for save.' });
    }

    const updated = await documentService.saveEditedDocument(req.params.id, buffer);
    return res.json({
      message: 'Document saved successfully.',
      document: updated,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listXmlFiles(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const data = await documentService.listDocumentXmlFiles(req.params.id);
    return res.json(data);
  } catch (err) {
    return next(err);
  }
}

export async function getXmlFile(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const filename = req.params[0] || req.params.filename || req.query.file;
    const data = await documentService.getDocumentXmlContent(req.params.id, filename);
    return res.json(data);
  } catch (err) {
    return next(err);
  }
}

export async function downloadXmlFile(req, res, next) {
  try {
    const filename = req.params[0] || req.params.filename || req.query.file;
    const data = await documentService.getDocumentXmlContent(req.params.id, filename);
    const baseName = path.basename(data.filename) || 'document.xml';
    res.set({
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(baseName)}"`,
      'Cache-Control': 'no-store',
    });
    return res.send(data.content);
  } catch (err) {
    return next(err);
  }
}

export async function deleteDocument(req, res, next) {
  try {
    const removed = await documentService.deleteDocument(req.params.id);
    return res.json({
      message: 'Document deleted successfully.',
      document: removed,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getRevisions(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const revisions = await documentService.getDocumentRevisions(req.params.id);
    return res.json({ revisions });
  } catch (err) {
    return next(err);
  }
}

export async function syncRevisions(req, res, next) {
  try {
    const incoming = Array.isArray(req.body?.revisions) ? req.body.revisions : [];
    const revisions = await documentService.syncDocumentRevisions(req.params.id, incoming);
    return res.json({ revisions });
  } catch (err) {
    return next(err);
  }
}

export async function updateRevisionStatus(req, res, next) {
  try {
    const { status, resolvedBy } = req.body || {};
    const revisions = await documentService.updateRevisionStatus(
      req.params.id,
      req.params.revisionId,
      { status, resolvedBy }
    );
    return res.json({ revisions });
  } catch (err) {
    return next(err);
  }
}

export async function bulkUpdateRevisions(req, res, next) {
  try {
    const { status, resolvedBy } = req.body || {};
    const revisions = await documentService.bulkUpdateRevisionStatus(req.params.id, {
      status,
      resolvedBy,
    });
    return res.json({ revisions });
  } catch (err) {
    return next(err);
  }
}
