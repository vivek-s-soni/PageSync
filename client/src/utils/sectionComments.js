/**
 * Intelligent Section-Wise Comment Grouping using Word Bookmarks (priority 1)
 * and Semantic Headings (fallback only when no valid section bookmarks exist).
 *
 * Unified Coordinate System:
 * - Primary: SuperDoc Document API block `ordinal` (`doc.blocks.list()`) * 1,000,000 + offset.
 *   Both `doc.bookmarks.list()` (`range.from/to = { blockId, offset }`) and `ui.comments.list()`
 *   (`target.segments[0] = { blockId, range: { start } }`) share `blockId` + local `offset`.
 * - Secondary (e.g. table-cell paragraphs or unindexed nodes): rendered DOM document order
 *   (`data-run-id="<blockId>:..."` and `[data-comment-ids]`) in `.superdoc-editor-host`.
 * - Note: Do NOT use `data-pm-start` as a global coordinate, because SuperDoc emits
 *   block-local/resetting offsets on rendered runs.
 */

const SYSTEM_BOOKMARK_PATTERNS = [
  /^_/, // _GoBack, _Toc..., _Ref..., _Hlk..., _MailAutoSig
  /^OLE_LINK\d*$/i,
  /^(Toc|Ref|Hlk|Bmk)\d+$/i,
  /^__RefHeading/i,
];

const EXPLICIT_SECTION_BOOKMARK_PATTERNS = [
  /^(sec|section|chap|chapter|part|clause|art|article|app|appendix|mod|module|step|stage)[_-]?\d+/i,
  /^(sec|section|intro|introduction|scope|summary|conclusion|references|appendix)[_-]?[a-z0-9_]*$/i,
];

function isSystemBookmarkName(name) {
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  return SYSTEM_BOOKMARK_PATTERNS.some((re) => re.test(trimmed));
}

function matchesExplicitSectionName(name) {
  const trimmed = (name || '').trim();
  return EXPLICIT_SECTION_BOOKMARK_PATTERNS.some((re) => re.test(trimmed));
}

function looksLikeHeadingText(text) {
  if (!text || text.length > 140) return false;
  if (/^\d+(\.\d+)*\.?\s+\S/.test(text)) return true;
  if (/^(chapter|section|part|appendix)\s+[a-z0-9]/i.test(text)) return true;
  return text.length <= 90 && !/[.!?]\s+[A-Z]/.test(text);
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

function collectBookmarkNamesFromNode(node) {
  const names = [];
  if (!node) return names;
  const nodeName = node.type?.name || '';
  const attrs = node.attrs || {};

  if (/bookmark/i.test(nodeName) && !/end/i.test(nodeName)) {
    const candidate = attrs.name || attrs.bookmarkName || attrs.title;
    if (candidate && !isSystemBookmarkName(candidate)) {
      names.push({ name: candidate.trim(), offset: 0 });
    }
  }

  if (Array.isArray(attrs.bookmarks)) {
    for (const bm of attrs.bookmarks) {
      const candidate = typeof bm === 'string' ? bm : bm?.name || bm?.bookmarkName;
      if (candidate && !isSystemBookmarkName(candidate)) {
        names.push({ name: candidate.trim(), offset: bm?.offset ?? 0 });
      }
    }
  }

  if (Array.isArray(node.marks)) {
    for (const mark of node.marks) {
      if (!/bookmark/i.test(mark?.type?.name || '')) continue;
      const candidate = mark.attrs?.name || mark.attrs?.bookmarkName;
      if (candidate && !isSystemBookmarkName(candidate)) {
        names.push({ name: candidate.trim(), offset: 0 });
      }
    }
  }

  return names;
}

/**
 * Parses bookmarks from OOXML word/document.xml, associating each bookmarkStart
 * with its enclosing or next paragraph's w14:paraId so it maps into SuperDoc's
 * block coordinates.
 */
export function parseXmlBookmarks(documentXml) {
  if (!documentXml || typeof documentXml !== 'string') return [];

  const results = [];
  const openById = new Map();
  const tokenRegex =
    /<w:p\b([^>]*)>|<\/w:p>|<w:bookmarkStart\b([^>]*)\/?>|<w:bookmarkEnd\b([^>]*)\/?>|<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g;

  let currentParaId = null;
  let currentParaText = [];
  const pendingBookmarksForPara = [];
  let seqIndex = 0;

  let m;
  while ((m = tokenRegex.exec(documentXml)) !== null) {
    if (m[0].startsWith('<w:p')) {
      const attrs = m[1] || '';
      const paraMatch = /\bw14:paraId="([^"]*)"/.exec(attrs) || /\bw:rsidR="([^"]*)"/.exec(attrs);
      currentParaId = paraMatch ? paraMatch[1] : null;
      currentParaText = [];

      while (pendingBookmarksForPara.length > 0) {
        const pending = pendingBookmarksForPara.shift();
        pending.startBlockId = currentParaId;
      }
    } else if (m[0] === '</w:p>') {
      const txt = currentParaText
        .join('')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      for (const bm of results) {
        if (bm._awaitingText && (!bm.startBlockId || bm.startBlockId === currentParaId)) {
          if (txt && !bm.xmlTitle) {
            bm.xmlTitle = txt;
          }
          if (!bm.startBlockId && currentParaId) {
            bm.startBlockId = currentParaId;
          }
          bm._awaitingText = false;
        }
      }
      currentParaId = null;
      currentParaText = [];
    } else if (m[0].startsWith('<w:bookmarkStart')) {
      const attrs = m[2] || '';
      const idMatch = /\bw:id="([^"]*)"/.exec(attrs);
      const nameMatch = /\bw:name="([^"]*)"/.exec(attrs);
      const name = nameMatch ? nameMatch[1].trim() : '';
      const id = idMatch ? idMatch[1] : '';
      if (!name || isSystemBookmarkName(name)) continue;

      const entry = {
        id,
        name,
        order: seqIndex++,
        startBlockId: currentParaId,
        endBlockId: null,
        xmlTitle: null,
        _awaitingText: true,
      };
      if (id) openById.set(id, entry);
      if (!currentParaId) {
        pendingBookmarksForPara.push(entry);
      }
      results.push(entry);
    } else if (m[0].startsWith('<w:bookmarkEnd')) {
      const attrs = m[3] || '';
      const idMatch = /\bw:id="([^"]*)"/.exec(attrs);
      const id = idMatch ? idMatch[1] : '';
      const open = id ? openById.get(id) : null;
      if (open) {
        open.endBlockId = currentParaId || open.startBlockId;
        openById.delete(id);
      }
    } else if (m[4] !== undefined && currentParaId !== null) {
      currentParaText.push(
        m[4]
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
      );
    }
  }

  return results;
}

/**
 * Extracts comment anchor paragraph IDs (`w:commentRangeStart` / `w:commentReference` -> `w14:paraId`)
 * from `word/document.xml` as a fallback when SuperDoc's live target/DOM omits an anchor.
 */
export function parseXmlCommentAnchors(documentXml) {
  const byId = new Map();
  const seqById = new Map();
  const paragraphs = [];
  if (!documentXml || typeof documentXml !== 'string') {
    return { byId, seqById, paragraphs };
  }

  const tokenRegex = /<w:p(?:\s+([^>]*))?>|<\/w:p>|<w:commentRangeStart\s+([^>]*)\/?>|<w:commentReference\s+([^>]*)\/?>/g;
  let currentParaId = null;
  let currentParaSeq = -1;
  let nextParaSeq = 0;
  const pendingIds = [];

  let m;
  while ((m = tokenRegex.exec(documentXml)) !== null) {
    if (m[0].startsWith('<w:p')) {
      const attrs = m[1] || '';
      const paraMatch = /\bw14:paraId="([^"]*)"/.exec(attrs) || /\bw:rsidR="([^"]*)"/.exec(attrs);
      currentParaId = paraMatch ? paraMatch[1] : null;
      currentParaSeq = nextParaSeq++;
      paragraphs.push({ seq: currentParaSeq, paraId: currentParaId });

      while (pendingIds.length > 0) {
        const cid = pendingIds.shift();
        if (currentParaId && !byId.has(cid)) byId.set(cid, currentParaId);
        if (!seqById.has(cid)) seqById.set(cid, currentParaSeq);
      }
    } else if (m[0] === '</w:p>') {
      currentParaId = null;
      currentParaSeq = -1;
    } else {
      const attrs = m[2] || m[3] || '';
      const idMatch = /\bw:id="([^"]*)"/.exec(attrs);
      const cid = idMatch ? idMatch[1].trim() : '';
      if (!cid) continue;
      if (currentParaSeq >= 0) {
        if (currentParaId && !byId.has(cid)) byId.set(cid, currentParaId);
        if (!seqById.has(cid)) seqById.set(cid, currentParaSeq);
      } else {
        pendingIds.push(cid);
      }
    }
  }

  return { byId, seqById, paragraphs };
}

function resolveBookmarkTitle(blockId, ordinal, blockInfoById, orderedBlocks) {
  if (blockId && blockInfoById.has(String(blockId))) {
    const info = blockInfoById.get(String(blockId));
    const txt = (info.text || info.textPreview || '').replace(/\s+/g, ' ').trim();
    if (txt && txt.length <= 140) return txt;
  }

  if (typeof ordinal === 'number') {
    for (let i = ordinal; i < Math.min(ordinal + 3, orderedBlocks.length); i++) {
      const txt = (orderedBlocks[i].text || orderedBlocks[i].textPreview || '').replace(/\s+/g, ' ').trim();
      if (txt && txt.length <= 140) return txt;
    }
  }

  return null;
}

/**
 * Filters raw bookmark candidates to retain only valid section bookmarks
 * and exclude unrelated inline link / cross-reference bookmarks.
 */
function selectValidSectionBookmarks(candidates, blockInfoById) {
  if (candidates.length === 0) return [];

  const nonSystem = candidates.filter((bm) => bm.name && !isSystemBookmarkName(bm.name));
  if (nonSystem.length === 0) return [];

  const hasExplicit = nonSystem.some((bm) => matchesExplicitSectionName(bm.name));

  return nonSystem.filter((bm) => {
    if (matchesExplicitSectionName(bm.name)) return true;

    const block = bm.blockId ? blockInfoById.get(String(bm.blockId)) : null;
    const isHeadingBlock = Boolean(
      block && (block.nodeType === 'heading' || block.headingLevel || /heading/i.test(block.styleId || ''))
    );
    const title = bm.resolvedTitle || '';
    const atBlockStart = (bm.offset ?? 0) <= 4;

    if (hasExplicit) {
      return isHeadingBlock && atBlockStart;
    }

    if (isHeadingBlock) return true;
    if (atBlockStart && looksLikeHeadingText(title)) return true;
    return false;
  });
}

function buildSectionsFromBookmarks(validBookmarks) {
  const seen = new Set();
  const sorted = [...validBookmarks].sort((a, b) => a.pos - b.pos);
  const sections = [];

  for (const bm of sorted) {
    const norm = bm.name.trim();
    if (seen.has(norm)) continue;
    seen.add(norm);

    sections.push({
      key: `bm:${norm}`,
      bookmarkName: norm,
      title: bm.resolvedTitle || norm,
      level: 1,
      pos: bm.pos,
      endPos: typeof bm.endPos === 'number' && bm.endPos > bm.pos ? bm.endPos : bm.pos,
      blockId: bm.blockId || null,
      domEl: bm.domEl || null,
    });
  }

  // Genuine spanning bookmarks span at least 2 full blocks (~2,000,000 coordinate units)
  const multiBlockSpans = sections.filter((s, idx) => {
    const nextPos = idx + 1 < sections.length ? sections[idx + 1].pos : Infinity;
    const spanGap = s.endPos - s.pos;
    return spanGap >= 1_500_000 && (nextPos === Infinity || nextPos - s.endPos <= 1_100_000);
  });
  const isSpanningMode = sections.length > 0 && multiBlockSpans.length >= Math.ceil(sections.length / 2);

  return sections.map((sec, idx) => {
    const nextStart = idx + 1 < sections.length ? sections[idx + 1].pos : Infinity;
    return {
      ...sec,
      boundaryMode: isSpanningMode ? 'spanning' : 'markers',
      endBoundary: isSpanningMode ? Math.max(sec.endPos, sec.pos) : nextStart,
    };
  });
}

const ORDINAL_STRIDE = 1_000_000;

/**
 * Extracts unified document coordinates, valid section bookmarks (priority 1) or
 * semantic headings (fallback), and every comment's start anchor position.
 */
export function extractDocumentSectionsAndAnchors(
  instance,
  editorHostEl = null,
  superdocCatalog = null,
  xmlBookmarks = null,
  xmlCommentAnchors = null
) {
  const pmDoc = instance?.activeEditor?.state?.doc || null;
  const orderedBlocks = [];
  const blockInfoById = new Map();
  const blockOrdinalMap = new Map();
  const domRunOrderByBlock = new Map();
  const domCommentFirstRun = new Map();
  const pmCommentPos = new Map();
  const pmRawBookmarks = [];
  const pmHeadings = [];

  // 1. Traverse ProseMirror document in true linear order first so top-level paragraphs,
  //    headings, tables, and table-cell paragraphs all share one monotonic ordinal scale.
  const catalogById = new Map();
  const catalogBlocks = Array.isArray(superdocCatalog?.blocks) ? superdocCatalog.blocks : [];
  for (const blk of catalogBlocks) {
    const bid = blk.nodeId || blk.blockId || blk.id;
    if (bid) catalogById.set(String(bid), blk);
  }

  let pmSeqOrd = 0;
  let lastBlockOrd = 0;
  const recordPmCommentId = (rawCid, ord) => {
    if (!rawCid) return;
    const clean = String(rawCid).trim();
    if (clean && !pmCommentPos.has(clean)) {
      pmCommentPos.set(clean, ord * ORDINAL_STRIDE);
    }
  };

  if (pmDoc && typeof pmDoc.descendants === 'function') {
    pmDoc.descendants((node) => {
      const attrs = node.attrs || {};
      const blockId = attrs.blockId || attrs.id || attrs.paraId;
      const sid = blockId ? String(blockId) : null;

      if (!node.isTextblock) {
        if (sid && !blockOrdinalMap.has(sid)) {
          blockOrdinalMap.set(sid, pmSeqOrd);
        }
        // Check inline comment nodes (e.g. comment anchors/references)
        if (/comment/i.test(node.type?.name || '')) {
          recordPmCommentId(attrs.commentId || attrs.id, lastBlockOrd);
          if (Array.isArray(attrs.commentIds)) {
            attrs.commentIds.forEach((cid) => recordPmCommentId(cid, lastBlockOrd));
          }
        }
        return;
      }

      const ord = pmSeqOrd++;
      lastBlockOrd = ord;
      const cat = sid ? catalogById.get(sid) : null;
      const text = (node.textContent || cat?.text || cat?.textPreview || '').replace(/\s+/g, ' ').trim();

      if (sid) {
        blockOrdinalMap.set(sid, ord);
        const entry = {
          nodeId: sid,
          ordinal: ord,
          nodeType: cat?.nodeType || node.type?.name || 'paragraph',
          styleId: cat?.styleId || attrs.styleId || attrs.pStyle || null,
          headingLevel: cat?.headingLevel ?? (isHeadingNode(node) ? getHeadingLevel(node) : undefined),
          text,
        };
        blockInfoById.set(sid, entry);
        orderedBlocks.push(entry);
      }

      for (const bm of collectBookmarkNamesFromNode(node)) {
        pmRawBookmarks.push({
          name: bm.name,
          pos: ord * ORDINAL_STRIDE + (bm.offset ?? 0),
          endPos: ord * ORDINAL_STRIDE + (bm.offset ?? 0),
          ordinal: ord,
          blockId: sid,
          offset: bm.offset ?? 0,
        });
      }

      if ((isHeadingNode(node) || cat?.headingLevel || /heading/i.test(cat?.styleId || '')) && text) {
        pmHeadings.push({
          key: `sec:${pmHeadings.length}:${ord}`,
          title: text,
          level: cat?.headingLevel || getHeadingLevel(node),
          pos: ord * ORDINAL_STRIDE,
          blockId: sid,
        });
      }

      // Scan child inline nodes & marks inside this textblock for comment marks
      if (typeof node.descendants === 'function') {
        node.descendants((child) => {
          if (/comment/i.test(child.type?.name || '')) {
            const cAttrs = child.attrs || {};
            recordPmCommentId(cAttrs.commentId || cAttrs.id, ord);
            if (Array.isArray(cAttrs.commentIds)) {
              cAttrs.commentIds.forEach((cid) => recordPmCommentId(cid, ord));
            }
          }
          if (Array.isArray(child.marks)) {
            for (const mark of child.marks) {
              const mName = mark.type?.name || '';
              const mAttrs = mark.attrs || {};
              if (/comment/i.test(mName) || mAttrs.commentId || mAttrs.commentIds) {
                recordPmCommentId(mAttrs.commentId || mAttrs.id, ord);
                if (Array.isArray(mAttrs.commentIds)) {
                  mAttrs.commentIds.forEach((cid) => recordPmCommentId(cid, ord));
                } else if (typeof mAttrs.commentIds === 'string') {
                  mAttrs.commentIds.split(/[\s,]+/).forEach((cid) => recordPmCommentId(cid, ord));
                }
              }
            }
          }
        });
      }
    });
  }

  // 2. Fallback to SuperDoc Document API (`blocks.list`) only when ProseMirror blocks are unavailable
  if (orderedBlocks.length === 0) {
    catalogBlocks.forEach((blk, idx) => {
      const bid = blk.nodeId || blk.blockId || blk.id;
      const ord = typeof blk.ordinal === 'number' ? blk.ordinal : idx;
      const entry = { ...blk, nodeId: bid ? String(bid) : `blk-${ord}`, ordinal: ord };
      orderedBlocks.push(entry);
      if (bid) {
        blockInfoById.set(String(bid), entry);
        blockOrdinalMap.set(String(bid), ord);
      }
    });
  }

  // 2b. Index every XML paragraph (including table-cell paragraphs on unrendered pages)
  //     onto the unified monotonic ordinal scale using known top-level block anchors.
  const xmlSeqPosMap = new Map();
  if (Array.isArray(xmlCommentAnchors?.paragraphs)) {
    let lastKnownOrd = 0;
    let subIdx = 0;
    for (const xp of xmlCommentAnchors.paragraphs) {
      if (xp.paraId && blockOrdinalMap.has(xp.paraId)) {
        lastKnownOrd = blockOrdinalMap.get(xp.paraId);
        subIdx = 0;
        xmlSeqPosMap.set(xp.seq, lastKnownOrd * ORDINAL_STRIDE);
      } else {
        const approxOrd = lastKnownOrd + (++subIdx) / 100000;
        xmlSeqPosMap.set(xp.seq, approxOrd * ORDINAL_STRIDE);
        if (xp.paraId && !blockOrdinalMap.has(xp.paraId)) {
          blockOrdinalMap.set(xp.paraId, approxOrd);
        }
      }
    }
  }

  // 3. Scan rendered DOM in document order for table-cell / fallback block & comment positions
  if (editorHostEl) {
    const domNodes = editorHostEl.querySelectorAll(
      '[data-run-id], [data-comment-ids], [data-comment-id]'
    );
    let lastTopOrdinal = 0;
    domNodes.forEach((el, domIdx) => {
      const runId = el.getAttribute('data-run-id') || '';
      const bid = runId ? runId.split(':')[0] : '';
      if (bid) {
        if (blockOrdinalMap.has(bid)) {
          lastTopOrdinal = blockOrdinalMap.get(bid);
        } else {
          // Map nested/table block to the preceding top-level ordinal + small fractional DOM index
          blockOrdinalMap.set(bid, lastTopOrdinal + (domIdx + 1) / 100000);
        }
        if (!domRunOrderByBlock.has(bid)) {
          domRunOrderByBlock.set(bid, { el, domIdx, approxOrd: blockOrdinalMap.get(bid) });
        }
      }

      const rawCids = el.getAttribute('data-comment-ids') || el.getAttribute('data-comment-id') || '';
      if (rawCids) {
        let resolvedBid = bid;
        if (!resolvedBid) {
          const ancestorRun = el.closest('[data-run-id], [data-block-id]');
          if (ancestorRun) {
            resolvedBid =
              (ancestorRun.getAttribute('data-run-id') || '').split(':')[0] ||
              ancestorRun.getAttribute('data-block-id') ||
              '';
          }
        }
        const approxOrd =
          resolvedBid && blockOrdinalMap.has(resolvedBid)
            ? blockOrdinalMap.get(resolvedBid)
            : lastTopOrdinal;
        const coord = approxOrd * ORDINAL_STRIDE;
        for (const cid of rawCids.split(/[\s,]+/)) {
          const clean = cid.trim();
          if (clean && !domCommentFirstRun.has(clean)) {
            domCommentFirstRun.set(clean, { coord, domIdx, el });
          }
        }
      }
    });
  }

  const toUnifiedPos = (blockId, offset = 0) => {
    if (blockId && blockOrdinalMap.has(String(blockId))) {
      return blockOrdinalMap.get(String(blockId)) * ORDINAL_STRIDE + (offset || 0);
    }
    return null;
  };

  // 4. Merge bookmark sources:
  //    a) SuperDoc `doc.bookmarks.list()` catalog (authoritative body coordinates)
  //    b) ProseMirror bookmark nodes/marks
  //    c) XML `word/document.xml` `w:bookmarkStart` (`w14:paraId` -> `blockOrdinalMap`)
  const candidateBookmarks = [];
  const seenNames = new Set();

  const pushCandidate = (cand) => {
    if (!cand || !cand.name || isSystemBookmarkName(cand.name)) return;
    if (seenNames.has(cand.name)) return;
    if (typeof cand.pos !== 'number' || Number.isNaN(cand.pos)) return;
    seenNames.add(cand.name);
    const ord = cand.ordinal ?? (cand.blockId && blockOrdinalMap.has(cand.blockId) ? Math.floor(blockOrdinalMap.get(cand.blockId)) : undefined);
    candidateBookmarks.push({
      ...cand,
      resolvedTitle:
        cand.resolvedTitle ||
        resolveBookmarkTitle(cand.blockId, ord, blockInfoById, orderedBlocks) ||
        cand.xmlTitle ||
        cand.name,
    });
  };

  const catalogBookmarks = Array.isArray(superdocCatalog?.bookmarks)
    ? superdocCatalog.bookmarks
    : [];
  for (const bm of catalogBookmarks) {
    if (bm?.address?.story && bm.address.story.storyType !== 'body') continue;
    if (bm?.tableColumn) continue;
    const fromBid = bm?.range?.from?.blockId || null;
    const fromOff = bm?.range?.from?.offset ?? 0;
    const toBid = bm?.range?.to?.blockId || fromBid;
    const toOff = bm?.range?.to?.offset ?? fromOff;
    const pos = toUnifiedPos(fromBid, fromOff);
    const endPos = toUnifiedPos(toBid, toOff);
    if (pos !== null) {
      pushCandidate({
        name: bm.name?.trim(),
        pos,
        endPos: endPos !== null ? endPos : pos,
        blockId: fromBid ? String(fromBid) : null,
        offset: fromOff,
      });
    }
  }

  for (const bm of pmRawBookmarks) {
    pushCandidate(bm);
  }

  if (Array.isArray(xmlBookmarks)) {
    for (const xbm of xmlBookmarks) {
      if (seenNames.has(xbm.name)) continue;
      const pos = toUnifiedPos(xbm.startBlockId, 0);
      const endPos = toUnifiedPos(xbm.endBlockId || xbm.startBlockId, 0);
      if (pos !== null) {
        pushCandidate({
          name: xbm.name,
          pos,
          endPos: endPos !== null ? endPos : pos,
          blockId: xbm.startBlockId,
          offset: 0,
          xmlTitle: xbm.xmlTitle,
        });
      }
    }
  }

  const validSectionBookmarks = selectValidSectionBookmarks(candidateBookmarks, blockInfoById);

  // 5. Semantic headings fallback (only used when validSectionBookmarks.length === 0)
  let documentHeadings = [];
  if (validSectionBookmarks.length === 0) {
    if (orderedBlocks.length > 0) {
      documentHeadings = orderedBlocks
        .filter(
          (b) =>
            (b.nodeType === 'heading' || b.headingLevel || /heading/i.test(b.styleId || '')) &&
            (b.text || b.textPreview || '').trim()
        )
        .map((b, idx) => ({
          key: `cat-sec:${idx}:${b.nodeId}`,
          title: (b.text || b.textPreview).replace(/\s+/g, ' ').trim(),
          level: b.headingLevel || 1,
          pos: b.ordinal * ORDINAL_STRIDE,
          blockId: b.nodeId,
        }));
    }

    if (documentHeadings.length === 0 && pmHeadings.length > 0) {
      documentHeadings = pmHeadings;
    }

    if (documentHeadings.length === 0 && editorHostEl) {
      const domHeadings = editorHostEl.querySelectorAll(
        'h1, h2, h3, h4, h5, h6, [data-outline-level], [data-style-id*="Heading" i]'
      );
      domHeadings.forEach((el, idx) => {
        const title = (el.textContent || '').replace(/\s+/g, ' ').trim();
        const runEl = el.querySelector('[data-run-id]') || (el.hasAttribute('data-run-id') ? el : null);
        const bid = runEl ? runEl.getAttribute('data-run-id').split(':')[0] : null;
        const pos = bid ? toUnifiedPos(bid, 0) : idx * ORDINAL_STRIDE;
        if (title) {
          documentHeadings.push({
            key: `dom-sec:${idx}`,
            title,
            level: Number(el.tagName?.replace(/[^\d]/g, '')) || 1,
            pos: pos ?? idx * ORDINAL_STRIDE,
            blockId: bid,
            domEl: el,
          });
        }
      });
    }
  }

  const sortedHeadings = [...documentHeadings]
    .sort((a, b) => a.pos - b.pos)
    .map((h, idx, arr) => ({
      ...h,
      boundaryMode: 'markers',
      endBoundary: idx + 1 < arr.length ? arr[idx + 1].pos : Infinity,
    }));

  // Strict priority rule: Bookmarks ONLY when valid section bookmarks exist, else headings ONLY
  const sections =
    validSectionBookmarks.length > 0
      ? buildSectionsFromBookmarks(validSectionBookmarks)
      : sortedHeadings;

  const detectionMode =
    validSectionBookmarks.length > 0
      ? 'bookmarks'
      : sortedHeadings.length > 0
        ? 'headings'
        : 'none';

  return {
    sections,
    detectionMode,
    blockOrdinalMap,
    domCommentFirstRun,
    pmCommentPos,
    xmlCommentAnchors,
    xmlSeqPosMap,
    toUnifiedPos,
  };
}

/**
 * Resolves the start coordinate of a comment anchor in the unified coordinate space.
 */
function resolveCommentAnchorPosition(
  thread,
  { domCommentFirstRun, pmCommentPos, xmlCommentAnchors, xmlSeqPosMap, toUnifiedPos }
) {
  // 1. Authoritative SuperDoc CommentInfo TextTarget (first segment = start of comment anchor)
  const firstSeg = thread.target?.segments?.[0];
  if (firstSeg?.blockId) {
    const pos = toUnifiedPos(firstSeg.blockId, firstSeg.range?.start ?? 0);
    if (typeof pos === 'number') return pos;
  }

  const targetBlockId =
    thread.target?.blockId ||
    thread.address?.blockId ||
    thread.target?.start?.blockId;
  if (targetBlockId) {
    const pos = toUnifiedPos(targetBlockId, thread.target?.range?.start ?? 0);
    if (typeof pos === 'number') return pos;
  }

  const candidateIds = [
    thread.commentId,
    thread.importedId,
    thread.rawOoxmlId,
    thread.id,
    thread.rootCommentId,
  ].filter(Boolean);

  // 2. In-memory ProseMirror comment marks / inline comment nodes (covers unrendered pages)
  if (pmCommentPos) {
    for (const cid of candidateIds) {
      const pos = pmCommentPos.get(String(cid));
      if (typeof pos === 'number') return pos;
    }
  }

  // 3. Fallback to rendered highlight DOM order mapped through blockOrdinalMap
  for (const cid of candidateIds) {
    const domHit = domCommentFirstRun.get(String(cid));
    if (domHit && typeof domHit.coord === 'number') {
      return domHit.coord;
    }
  }

  // 4. OOXML <w:commentRangeStart> -> enclosing w14:paraId / XML paragraph sequence fallback
  if (xmlCommentAnchors?.byId) {
    for (const cid of candidateIds) {
      const paraId = xmlCommentAnchors.byId.get(String(cid));
      if (paraId) {
        const pos = toUnifiedPos(paraId, 0);
        if (typeof pos === 'number') return pos;
      }
    }
  }
  if (xmlCommentAnchors?.seqById && xmlSeqPosMap) {
    for (const cid of candidateIds) {
      const seq = xmlCommentAnchors.seqById.get(String(cid));
      if (typeof seq === 'number' && xmlSeqPosMap.has(seq)) {
        return xmlSeqPosMap.get(seq);
      }
    }
  }

  return null;
}

/**
 * Groups top-level comment threads under their enclosing section, keeping
 * replies nested, resolved/unresolved together, and top-level threads sorted newest-first.
 */
export function groupCommentsBySection(
  threads,
  instance,
  editorHostEl = null,
  superdocCatalog = null,
  xmlBookmarks = null,
  xmlCommentAnchors = null
) {
  const { sections, detectionMode, domCommentFirstRun, pmCommentPos, xmlSeqPosMap, toUnifiedPos } =
    extractDocumentSectionsAndAnchors(
      instance,
      editorHostEl,
      superdocCatalog,
      xmlBookmarks,
      xmlCommentAnchors
    );

  const sectionBuckets = new Map();
  for (const sec of sections) {
    sectionBuckets.set(sec.key, {
      sectionKey: sec.key,
      title: sec.title,
      bookmarkName: sec.bookmarkName || null,
      detectionMode,
      level: sec.level,
      pos: sec.pos,
      endBoundary: sec.endBoundary,
      threads: [],
    });
  }

  const preambleThreads = [];
  const unanchoredThreads = [];

  for (const thread of threads) {
    const anchorPos = resolveCommentAnchorPosition(
      thread,
      { domCommentFirstRun, pmCommentPos, xmlCommentAnchors, xmlSeqPosMap, toUnifiedPos }
    );

    if (anchorPos === null) {
      unanchoredThreads.push(thread);
      continue;
    }

    let matchedSection = null;
    for (const sec of sections) {
      if (anchorPos >= sec.pos && anchorPos < sec.endBoundary) {
        matchedSection = sec;
        break;
      }
      if (sec.boundaryMode === 'spanning' && anchorPos >= sec.pos && anchorPos <= sec.endPos) {
        matchedSection = sec;
        break;
      }
    }

    if (!matchedSection && sections.length > 0 && anchorPos >= sections[0].pos) {
      for (const sec of sections) {
        if (sec.pos <= anchorPos) matchedSection = sec;
        else break;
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

/**
 * Formats a SuperDoc comment timestamp for sidebar display.
 */
export function formatCommentTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Groups flat SuperDoc CommentInfo items into top-level threads with nested replies,
 * excluding tracked changes.
 */
export function buildCommentThreads(items) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const byId = new Map();
  const roots = [];
  const repliesByParent = new Map();

  for (const item of items) {
    if (!item || item.trackedChange) continue;
    const id = item.commentId;
    if (!id) continue;
    byId.set(id, item);
  }

  for (const item of items) {
    if (!item || item.trackedChange) continue;
    const id = item.commentId;
    if (!id) continue;
    const parentId =
      item.parentCommentId ||
      (item.rootCommentId && item.rootCommentId !== id ? item.rootCommentId : null);
    if (parentId && byId.has(parentId)) {
      const list = repliesByParent.get(parentId) || [];
      list.push(item);
      repliesByParent.set(parentId, list);
    } else {
      roots.push(item);
    }
  }

  return roots.map((root) => ({
    ...root,
    replies: repliesByParent.get(root.commentId) || [],
  }));
}
