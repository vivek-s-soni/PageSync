import JSZip from 'jszip';

/**
 * Validates that a buffer is a valid DOCX archive containing word/document.xml.
 * Returns the parsed JSZip instance if valid; throws a descriptive error otherwise.
 */
export async function validateDocxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    const err = new Error('Uploaded file is empty or unreadable.');
    err.status = 400;
    throw err;
  }

  // Check ZIP local file header signature (PK\x03\x04)
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    const err = new Error('Invalid file format: file is not a valid DOCX/ZIP archive.');
    err.status = 400;
    throw err;
  }

  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (cause) {
    const err = new Error(`Corrupted DOCX archive: ${cause.message}`);
    err.status = 400;
    throw err;
  }

  const documentXml = zip.file('word/document.xml');
  if (!documentXml) {
    const err = new Error('Invalid DOCX structure: missing required word/document.xml entry.');
    err.status = 400;
    throw err;
  }

  // Verify word/document.xml is readable UTF-8 XML
  const docContent = await documentXml.async('string');
  if (!docContent || !docContent.includes('<w:document')) {
    const err = new Error('Corrupted DOCX content: word/document.xml is not valid WordprocessingML.');
    err.status = 400;
    throw err;
  }

  return zip;
}

/**
 * Extracts all XML and .rels files from a validated JSZip DOCX archive.
 * Returns a map of archivePath -> UTF-8 string content.
 */
export async function extractXmlEntries(zip) {
  const entries = {};
  const filenames = Object.keys(zip.files).sort();

  for (const name of filenames) {
    const entry = zip.files[name];
    if (entry.dir) continue;
    const lower = name.toLowerCase();
    if (lower.endsWith('.xml') || lower.endsWith('.rels')) {
      entries[name] = await entry.async('string');
    }
  }

  return entries;
}

/**
 * Parses basic comment metadata from word/comments.xml if present.
 */
export function parseCommentsSummary(commentsXml) {
  if (!commentsXml) return [];

  const comments = [];
  const commentRegex = /<w:comment\b([^>]*)>([\s\S]*?)<\/w:comment>/g;
  let match;

  while ((match = commentRegex.exec(commentsXml)) !== null) {
    const attrs = match[1];
    const inner = match[2];

    const idMatch = /\bw:id="([^"]*)"/.exec(attrs);
    const authorMatch = /\bw:author="([^"]*)"/.exec(attrs);
    const dateMatch = /\bw:date="([^"]*)"/.exec(attrs);
    const initialsMatch = /\bw:initials="([^"]*)"/.exec(attrs);

    // Extract text runs inside the comment
    const textParts = [];
    const textRegex = /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let tMatch;
    while ((tMatch = textRegex.exec(inner)) !== null) {
      textParts.push(decodeXmlEntities(tMatch[1]));
    }

    comments.push({
      id: idMatch ? idMatch[1] : '',
      author: authorMatch ? decodeXmlEntities(authorMatch[1]) : 'Unknown',
      initials: initialsMatch ? decodeXmlEntities(initialsMatch[1]) : '',
      date: dateMatch ? dateMatch[1] : null,
      text: textParts.join(''),
    });
  }

  return comments;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Sanitizes an uploaded filename while preserving its .docx extension.
 */
export function sanitizeFilename(name) {
  const base = (name || 'document.docx').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  if (!base) return 'document.docx';
  return base.toLowerCase().endsWith('.docx') ? base : `${base}.docx`;
}
