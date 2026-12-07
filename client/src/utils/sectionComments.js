/**
 * Dynamically extracts document sections and maps SuperDoc comments
 * to their enclosing section based on ProseMirror / DOM anchor positions.
 *
 * Strict priority:
 * 1. If valid section bookmarks exist, use ONLY bookmark-based sections.
 * 2. Otherwise, fall back to semantic heading-based sections.
 */

const INTERNAL_BOOKMARK_PREFIXES = ['_'];

function isValidSectionBookmarkName(name) {
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (INTERNAL_BOOKMARK_PREFIXES.some((p) => trimmed.startsWith(p))) return false;
  return true;
}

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

function collectBookmarkNamesFromNode(node) {
  const names = [];
  if (!node) return names;
  const nodeName = node.type?.name || '';
  const attrs = node.attrs || {};

  if (/bookmark/i.test(nodeName) && !/end/i.test(nodeName)) {
    const candidate = attrs.name || attrs.bookmarkName || attrs.title;
    if (isValidSectionBookmarkName(candidate)) {
      names.push(candidate.trim());
    }
  }

  if (Array.isArray(attrs.bookmarks)) {
    for (const bm of attrs.bookmarks) {
      const candidate = typeof bm === 'string' ? bm : bm?.name || bm?.bookmarkName;
      if (isValidSectionBookmarkName(candidate)) {
        names.push(candidate.trim());
      }
    }
  }

  if (Array.isArray(node.marks)) {
    for (const mark of node.marks) {
      if (!/bookmark/i.test(mark?.type?.name || '')) continue;
      const candidate = mark.attrs?.name || mark.attrs?.bookmarkName;
      if (isValidSectionBookmarkName(candidate)) {
        names.push(candidate.trim());
      }
    }
  }

  return names;
}

function resolveBookmarkDisplayTitle(pmDoc, pos, fallbackName, textblocks) {
  // 1. Try enclosing textblock at pos
  if (pmDoc && typeof pmDoc.resolve === 'function') {
    try {
      const resolved = pmDoc.resolve(Math.min(pos, pmDoc.content.size));
      for (let depth = resolved.depth; depth >= 1; depth--) {
        const ancestor = resolved.node(depth);
        if (ancestor?.isTextblock) {
          const txt = (ancestor.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt && txt.length <= 160) return txt;
          break;
        }
      }
    } catch {
      // ignore invalid pos
    }
  }

  // 2. Fallback to nearest textblock at or immediately after pos
  for (const tb of textblocks) {
    if (tb.pos >= pos && tb.pos - pos <= 250 && tb.text && tb.text.length <= 160) {
      return tb.text;
    }
  }

  return fallbackName;
}

function buildSectionsFromBookmarks(bookmarks, pmDoc, textblocks) {
  const seen = new Set();
  const sections = [];
  const sorted = [...bookmarks].sort((a, b) => a.pos - b.pos);

  for (const bm of sorted) {
    const norm = bm.name.trim();
    if (seen.has(norm)) continue;
    seen.add(norm);

    const title = bm.domTitle || resolveBookmarkDisplayTitle(pmDoc, bm.pos, norm, textblocks);
    sections.push({
      key: `bm:${norm}`,
      bookmarkName: norm,
      title: title || norm,
      level: 1,
      pos: bm.pos,
      domEl: bm.domEl || null,
    });
  }

  return sections;
}

function buildSectionsFromHeadings(headings) {
  return headings.map((h) => ({ ...h }));
}

/**
 * Extracts ordered sections (bookmarks first, headings fallback) and
 * Map<commentId, anchorPos> from SuperDoc's ProseMirror document + DOM.
 */
export function extractDocumentSectionsAndAnchors(instance, editorHostEl = null) {
  const rawBookmarks = [];
  const rawHeadings = [];
  const textblocks = [];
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

      if (node.isTextblock) {
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (text) {
          textblocks.push({ pos, text });
        }
      }

      const bmNames = collectBookmarkNamesFromNode(node);
      for (const name of bmNames) {
        rawBookmarks.push({ name, pos });
      }

      if (isHeadingNode(node)) {
        const title = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (title) {
          rawHeadings.push({
            key: `sec:${rawHeadings.length}:${pos}`,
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

  // DOM bookmark fallback if ProseMirror didn't expose bookmark nodes directly
  if (editorHostEl && rawBookmarks.length === 0) {
    const domBookmarks = editorHostEl.querySelectorAll(
      '[data-bookmark-name], [data-bookmark], .superdoc-bookmark, a[data-name]'
    );
    domBookmarks.forEach((el, idx) => {
      const name =
        el.getAttribute('data-bookmark-name') ||
        el.getAttribute('data-bookmark') ||
        el.getAttribute('data-name') ||
        el.getAttribute('name') ||
        '';
      if (isValidSectionBookmarkName(name)) {
        const pmStartAttr = el.getAttribute('data-pm-start');
        const pmStart = pmStartAttr !== null ? Number(pmStartAttr) : NaN;
        const blockEl = el.closest('h1, h2, h3, h4, h5, h6, p, [data-block-id]');
        const domTitle = (blockEl?.textContent || '').replace(/\s+/g, ' ').trim();
        rawBookmarks.push({
          name: name.trim(),
          pos: !Number.isNaN(pmStart) ? pmStart : idx * 1000,
          domTitle: domTitle && domTitle.length <= 160 ? domTitle : null,
          domEl: el,
        });
      }
    });
  }

  // DOM heading fallback if neither bookmarks nor ProseMirror headings were found
  if (editorHostEl && rawBookmarks.length === 0 && rawHeadings.length === 0) {
    const domHeadings = editorHostEl.querySelectorAll(
      'h1, h2, h3, h4, h5, h6, [data-outline-level], [data-style-id*="Heading" i]'
    );
    domHeadings.forEach((el, idx) => {
      const title = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (title) {
        rawHeadings.push({
          key: `dom-sec:${idx}`,
          title,
          level: Number(el.tagName?.replace(/[^\d]/g, '')) || 1,
          pos: idx * 1000,
          domEl: el,
        });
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

  // Strict priority: Bookmarks first, headings fallback only when no valid bookmarks exist
  const sections =
    rawBookmarks.length > 0
      ? buildSectionsFromBookmarks(rawBookmarks, pmDoc, textblocks)
      : buildSectionsFromHeadings(rawHeadings);

  return {
    sections,
    detectionMode: rawBookmarks.length > 0 ? 'bookmarks' : 'headings',
    blockPositions,
    commentPositions,
  };
}

/**
 * Resolves the document position of a comment using ProseMirror anchor marks,
 * blockId target mapping, or DOM element order.
 */
function resolveCommentAnchorPosition(
  thread,
  { sections, blockPositions, commentPositions },
  editorHostEl
) {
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

  if (editorHostEl && sections.length > 0) {
    for (const cid of candidateIds) {
      const markEl = editorHostEl.querySelector(
        `[data-comment-id="${CSS.escape(String(cid))}"], [data-id="${CSS.escape(String(cid))}"]`
      );
      if (markEl) {
        let lastBefore = null;
        for (const sec of sections) {
          if (sec.domEl) {
            const rel = sec.domEl.compareDocumentPosition(markEl);
            if (rel & Node.DOCUMENT_POSITION_FOLLOWING || rel === 0) {
              lastBefore = sec.pos;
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
 * Groups top-level comment threads by their enclosing section (bookmark-based if
 * valid bookmarks exist, otherwise heading-based), sorting threads newest-first.
 */
export function groupCommentsBySection(threads, instance, editorHostEl = null) {
  const { sections, detectionMode, blockPositions, commentPositions } =
    extractDocumentSectionsAndAnchors(instance, editorHostEl);

  const sectionBuckets = new Map();
  for (const sec of sections) {
    sectionBuckets.set(sec.key, {
      sectionKey: sec.key,
      title: sec.title,
      bookmarkName: sec.bookmarkName || null,
      detectionMode,
      level: sec.level,
      pos: sec.pos,
      threads: [],
    });
  }

  const preambleThreads = [];
  const unanchoredThreads = [];

  for (const thread of threads) {
    const anchorPos = resolveCommentAnchorPosition(
      thread,
      { sections, blockPositions, commentPositions },
      editorHostEl
    );

    if (anchorPos === null) {
      unanchoredThreads.push(thread);
      continue;
    }

    let matchedSection = null;
    for (const sec of sections) {
      if (sec.pos <= anchorPos) {
        matchedSection = sec;
      } else {
        break;
      }
    }

    if (matchedSection) {
      sectionBuckets.get(matchedSection.key).threads.push(thread);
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
  if (preambleThreads.length > 0 || sections.length === 0) {
    groups.push({
      sectionKey: '__preamble__',
      title: sections.length === 0 ? 'Document Comments' : 'Document Preamble',
      detectionMode,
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
      detectionMode,
      level: 1,
      threads: [...unanchoredThreads].sort(sortNewestFirst),
    });
  }

  return groups;
}
