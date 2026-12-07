/**
 * Dynamically extracts document section headings and maps SuperDoc comments
 * to their enclosing section based on ProseMirror / DOM anchor positions.
 */

function isHeadingNode(node) {
  if (!node || !node.type) return false;
  const typeName = node.type.name || '';
  if (typeName === 'heading') return true;

  const attrs = node.attrs || {};
  if (attrs.outlineLevel !== undefined && attrs.outlineLevel !== null) {
    return Number(attrs.outlineLevel) >= 0 && Number(attrs.outlineLevel) <= 8;
  }

  const styleId =
    attrs.styleId ||
    attrs.pStyle ||
    attrs.paragraphProperties?.pStyle ||
    attrs.paragraphProperties?.styleId ||
    '';
  if (typeof styleId === 'string' && /^(heading|title|subtitle)\s*\d*$/i.test(styleId.trim())) {
    return true;
  }
  if (typeof styleId === 'string' && /heading/i.test(styleId)) {
    return true;
  }

  return false;
}

function getHeadingLevel(node) {
  const attrs = node?.attrs || {};
  if (typeof attrs.level === 'number') return attrs.level;
  if (attrs.outlineLevel !== undefined && attrs.outlineLevel !== null) {
    return Number(attrs.outlineLevel) + 1;
  }
  const styleId = String(
    attrs.styleId || attrs.pStyle || attrs.paragraphProperties?.pStyle || ''
  );
  const match = styleId.match(/(\d+)/);
  return match ? Number(match[1]) : 1;
}

function collectCommentIdsFromMarks(marks) {
  const ids = [];
  if (!Array.isArray(marks)) return ids;
  for (const mark of marks) {
    const mName = mark?.type?.name || '';
    if (!/comment/i.test(mName)) continue;
    const attrs = mark.attrs || {};
    const single = attrs.commentId || attrs.id || attrs.comment_id || attrs.dataCommentId;
    if (single) ids.push(String(single));
    if (Array.isArray(attrs.commentIds)) {
      for (const cid of attrs.commentIds) {
        if (cid) ids.push(String(cid));
      }
    } else if (typeof attrs.commentIds === 'string') {
      for (const cid of attrs.commentIds.split(/[\s,]+/)) {
        if (cid) ids.push(cid.trim());
      }
    }
  }
  return ids;
}

/**
 * Extracts ordered headings and a Map<commentId, anchorPos> from SuperDoc's
 * ProseMirror document (with DOM fallback if ProseMirror is unavailable).
 */
export function extractDocumentSectionsAndAnchors(instance, editorHostEl = null) {
  const headings = [];
  const blockPositions = new Map();
  const commentPositions = new Map();

  const recordCommentPos = (cid, pos) => {
    if (!cid || typeof pos !== 'number') return;
    const key = String(cid);
    const existing = commentPositions.get(key);
    if (existing === undefined || pos < existing) {
      commentPositions.set(key, pos);
    }
  };

  const pmDoc = instance?.activeEditor?.state?.doc;
  if (pmDoc && typeof pmDoc.descendants === 'function') {
    pmDoc.descendants((node, pos) => {
      const attrs = node.attrs || {};
      const blockId = attrs.blockId || attrs.id || attrs.paraId;
      if (blockId) {
        blockPositions.set(String(blockId), pos);
      }

      if (isHeadingNode(node)) {
        const title = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (title) {
          headings.push({
            key: `sec:${headings.length}:${pos}`,
            title,
            level: getHeadingLevel(node),
            pos,
            blockId: blockId ? String(blockId) : null,
          });
        }
      }

      // Comment anchor nodes (e.g. commentRangeStart)
      const nodeName = node.type?.name || '';
      if (/comment/i.test(nodeName)) {
        const cid = attrs.commentId || attrs.id || attrs.comment_id;
        if (cid) recordCommentPos(cid, pos);
        if (Array.isArray(attrs.commentIds)) {
          for (const idItem of attrs.commentIds) {
            if (idItem) recordCommentPos(idItem, pos);
          }
        }
      }

      // Comment anchor marks on text/inline nodes
      if (node.marks && node.marks.length > 0) {
        const cids = collectCommentIdsFromMarks(node.marks);
        for (const cid of cids) {
          recordCommentPos(cid, pos);
        }
      }
    });
  }

  // Extract rendered SuperDoc comment anchor positions (data-comment-ids & data-pm-start)
  if (editorHostEl) {
    const anchorEls = editorHostEl.querySelectorAll('[data-comment-ids], [data-comment-id]');
    anchorEls.forEach((el) => {
      const rawIds = el.getAttribute('data-comment-ids') || el.getAttribute('data-comment-id') || '';
      const pmStartAttr = el.getAttribute('data-pm-start');
      const pmStart = pmStartAttr !== null ? Number(pmStartAttr) : NaN;
      if (!Number.isNaN(pmStart)) {
        for (const cid of rawIds.split(/[\s,]+/)) {
          if (cid.trim()) recordCommentPos(cid.trim(), pmStart);
        }
      }
    });
  }

  // DOM fallback if ProseMirror headings or comment marks weren't found
  if (editorHostEl && headings.length === 0) {
    const domHeadings = editorHostEl.querySelectorAll(
      'h1, h2, h3, h4, h5, h6, [data-outline-level], [data-style-id*="Heading" i]'
    );
    domHeadings.forEach((el, idx) => {
      const title = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (title) {
        headings.push({
          key: `dom-sec:${idx}`,
          title,
          level: Number(el.tagName?.replace(/[^\d]/g, '')) || 1,
          pos: idx * 1000,
          domEl: el,
        });
      }
    });
  }

  return { headings, blockPositions, commentPositions };
}

/**
 * Resolves the document position of a comment using ProseMirror anchor marks,
 * blockId target mapping, or DOM element order.
 */
function resolveCommentAnchorPosition(thread, { headings, blockPositions, commentPositions }, editorHostEl) {
  const candidateIds = [thread.commentId, thread.importedId, thread.rawOoxmlId].filter(Boolean);

  for (const cid of candidateIds) {
    const pos = commentPositions.get(String(cid));
    if (typeof pos === 'number') return pos;
  }

  const targetBlockId =
    thread.target?.blockId ||
    thread.address?.blockId ||
    thread.target?.start?.blockId;
  if (targetBlockId && blockPositions.has(String(targetBlockId))) {
    return blockPositions.get(String(targetBlockId));
  }

  // DOM position fallback if needed
  if (editorHostEl && headings.length > 0) {
    for (const cid of candidateIds) {
      const markEl = editorHostEl.querySelector(
        `[data-comment-id="${CSS.escape(String(cid))}"], [data-id="${CSS.escape(String(cid))}"]`
      );
      if (markEl) {
        let lastBefore = null;
        for (const h of headings) {
          if (h.domEl) {
            const rel = h.domEl.compareDocumentPosition(markEl);
            if (rel & Node.DOCUMENT_POSITION_FOLLOWING || rel === 0) {
              lastBefore = h.pos;
            }
          }
        }
        if (lastBefore !== null) return lastBefore;
      }
    }
  }

  return null;
}

/**
 * Groups top-level comment threads by their enclosing section heading,
 * preserving document heading order and sorting threads newest-first within each section.
 */
export function groupCommentsBySection(threads, instance, editorHostEl = null) {
  const { headings, blockPositions, commentPositions } = extractDocumentSectionsAndAnchors(
    instance,
    editorHostEl
  );

  const sectionBuckets = new Map();
  for (const h of headings) {
    sectionBuckets.set(h.key, {
      sectionKey: h.key,
      title: h.title,
      level: h.level,
      pos: h.pos,
      threads: [],
    });
  }

  const preambleThreads = [];
  const unanchoredThreads = [];

  for (const thread of threads) {
    const anchorPos = resolveCommentAnchorPosition(
      thread,
      { headings, blockPositions, commentPositions },
      editorHostEl
    );

    if (anchorPos === null) {
      unanchoredThreads.push(thread);
      continue;
    }

    let matchedHeading = null;
    for (const h of headings) {
      if (h.pos <= anchorPos) {
        matchedHeading = h;
      } else {
        break;
      }
    }

    if (matchedHeading) {
      sectionBuckets.get(matchedHeading.key).threads.push(thread);
    } else {
      preambleThreads.push(thread);
    }
  }

  const sortNewestFirst = (a, b) => {
    const ta = typeof a.createdTime === 'number' ? a.createdTime : Date.parse(a.createdTime || '') || 0;
    const tb = typeof b.createdTime === 'number' ? b.createdTime : Date.parse(b.createdTime || '') || 0;
    return tb - ta;
  };

  const groups = [];
  if (preambleThreads.length > 0 || headings.length === 0) {
    groups.push({
      sectionKey: '__preamble__',
      title: headings.length === 0 ? 'Document Comments' : 'Document Preamble',
      level: 1,
      threads: [...preambleThreads].sort(sortNewestFirst),
    });
  }

  for (const bucket of sectionBuckets.values()) {
    groups.push({
      ...bucket,
      threads: [...bucket.threads].sort(sortNewestFirst),
    });
  }

  if (unanchoredThreads.length > 0) {
    groups.push({
      sectionKey: '__unanchored__',
      title: 'Unanchored Comments',
      level: 1,
      threads: [...unanchoredThreads].sort(sortNewestFirst),
    });
  }

  return groups;
}
