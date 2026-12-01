// Inline formatting model for the NUI document editor.
//
// A block's inline content is an array of runs. Offsets are counted in text-run
// characters only; a `{ br: true }` run contributes 0, so a run offset is always the
// same number the equivalent DOM text-node walk produces. Selection mapping depends on
// that identity — the two must never drift.

import { tableToMarkdown } from '../../markdown.js';

const BOOL_MARKS = ['strong', 'em', 'del', 'code'];

const LEAF_BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'PRE', 'DT', 'DD']);

const INLINE_TAGS = new Set([
	'A', 'STRONG', 'B', 'EM', 'I', 'DEL', 'S', 'STRIKE', 'CODE', 'BR', 'SPAN',
	'IMG', 'SUB', 'SUP', 'U', 'MARK', 'SMALL', 'Q', 'CITE', 'ABBR', 'TIME',
	'KBD', 'SAMP', 'VAR', 'WBR', 'INS'
]);

const LIST_TAGS = new Set(['UL', 'OL']);

// ── run model ───────────────────────────────────────────────────────────────

function emptyMarks() {
	return { strong: false, em: false, del: false, code: false, href: null };
}

function copyMarks(marks) {
	const m = marks || {};
	return {
		strong: m.strong === true,
		em: m.em === true,
		del: m.del === true,
		code: m.code === true,
		href: typeof m.href === 'string' ? m.href : null
	};
}

function sameMarks(a, b) {
	return a.strong === b.strong && a.em === b.em && a.del === b.del &&
		a.code === b.code && a.href === b.href;
}

// U+200B is what contenteditable leaves behind when a block is emptied.
export function normalizeRuns(runs) {
	const out = [];
	for (const run of Array.isArray(runs) ? runs : []) {
		if (!run) continue;
		if (run.br) { out.push({ br: true }); continue; }
		if (typeof run.text !== 'string') continue;
		const text = run.text.replace(/\u200B/g, '');
		if (!text) continue;
		const marks = copyMarks(run.marks);
		const prev = out[out.length - 1];
		if (prev && !prev.br && sameMarks(prev.marks, marks)) prev.text += text;
		else out.push({ text, marks });
	}
	return out;
}

function runsCharCount(runs) {
	let n = 0;
	for (const run of runs) if (!run.br) n += run.text.length;
	return n;
}

function normalizeRange(runs, start, end) {
	if (typeof start !== 'number' || typeof end !== 'number' ||
		!Number.isFinite(start) || !Number.isFinite(end)) {
		throw new TypeError('run offsets must be finite numbers');
	}
	const total = runsCharCount(runs);
	let s = Math.max(0, Math.min(total, Math.round(start)));
	let e = Math.max(0, Math.min(total, Math.round(end)));
	if (s > e) { const t = s; s = e; e = t; }
	return [s, e];
}

// Splits runs at the range boundary and hands every fully-inside slice to `mutate`.
// Runs outside the range are copied untouched, so `br` positions and mark ordering survive.
function setMarksOnRange(runs, start, end, mutate) {
	const [s, e] = normalizeRange(runs, start, end);
	const out = [];
	let pos = 0;
	for (const run of runs) {
		if (run.br) { out.push({ br: true }); continue; }
		const len = run.text.length;
		const rs = pos;
		const re = pos + len;
		pos = re;
		if (re <= s || rs >= e) { out.push({ text: run.text, marks: copyMarks(run.marks) }); continue; }
		const from = Math.max(0, s - rs);
		const to = Math.min(len, e - rs);
		if (from > 0) out.push({ text: run.text.slice(0, from), marks: copyMarks(run.marks) });
		out.push({ text: run.text.slice(from, to), marks: copyMarks(mutate(copyMarks(run.marks))) });
		if (to < len) out.push({ text: run.text.slice(to), marks: copyMarks(run.marks) });
	}
	return out;
}

function markStats(runs, start, end) {
	const [s, e] = normalizeRange(runs, start, end);
	const stats = { chars: 0, strong: true, em: true, del: true, code: true, href: null, hrefAny: false };
	const hrefs = new Set();
	let hrefMissing = false;
	let pos = 0;
	for (const run of runs) {
		if (run.br) continue;
		const len = run.text.length;
		const rs = pos;
		const re = pos + len;
		pos = re;
		const from = Math.max(s, rs);
		const to = Math.min(e, re);
		if (to <= from) continue;
		stats.chars += to - from;
		for (const mark of BOOL_MARKS) if (!run.marks[mark]) stats[mark] = false;
		if (run.marks.href === null) hrefMissing = true;
		else { hrefs.add(run.marks.href); stats.hrefAny = true; }
	}
	stats.href = (!hrefMissing && hrefs.size === 1) ? hrefs.values().next().value : null;
	return stats;
}

export function getActiveMarksInRange(runs, start, end) {
	const stats = markStats(normalizeRuns(runs), start, end);
	const has = stats.chars > 0;
	return {
		strong: has && stats.strong,
		em: has && stats.em,
		del: has && stats.del,
		code: has && stats.code,
		href: has ? stats.href : null,
		hasLink: stats.hrefAny
	};
}

export function toggleMarkInRange(runs, start, end, mark, value = null) {
	const norm = normalizeRuns(runs);
	if (mark === 'href') {
		const target = (typeof value === 'string' && value.length > 0) ? value : null;
		const [s, e] = normalizeRange(norm, start, end);
		if (e <= s) return { runs: norm, applied: false };
		const next = setMarksOnRange(norm, s, e, marks => ({ ...marks, href: target }));
		return { runs: normalizeRuns(next), applied: target !== null };
	}
	if (!BOOL_MARKS.includes(mark)) {
		throw new RangeError(`toggleMarkInRange: unknown mark "${mark}"`);
	}
	const stats = markStats(norm, start, end);
	if (stats.chars === 0) return { runs: norm, applied: false };
	const applied = !stats[mark];
	const next = setMarksOnRange(norm, start, end, marks => ({ ...marks, [mark]: applied }));
	return { runs: normalizeRuns(next), applied };
}

export function clearMarksInRange(runs, start, end) {
	const norm = normalizeRuns(runs);
	const next = setMarksOnRange(norm, start, end, () => emptyMarks());
	return normalizeRuns(next);
}

// ── runs → Markdown ─────────────────────────────────────────────────────────

function longestBacktickRun(text) {
	let best = 0;
	let run = 0;
	for (const ch of text) {
		if (ch === '`') { run += 1; if (run > best) best = run; }
		else run = 0;
	}
	return best;
}

// CommonMark strips one leading and one trailing space from a code span when both are
// present, so content that begins or ends with a backtick (or with a space) needs an
// extra pad or the characters are silently eaten on re-parse.
function codeSpan(text) {
	const flat = text.replace(/\n/g, ' ');
	const fence = '`'.repeat(longestBacktickRun(flat) + 1);
	const needsPad = flat.startsWith('`') || flat.endsWith('`') ||
		(flat.startsWith(' ') && flat.endsWith(' ') && flat.trim() !== '');
	return needsPad ? `${fence} ${flat} ${fence}` : `${fence}${flat}${fence}`;
}

// Escaping is conditional: a lone `*` or `_` cannot pair inside one run, so it stays
// literal. Backslash and backtick always qualify — they change parsing on their own.
function escapeText(text) {
	const starCount = (text.match(/\*/g) || []).length;
	const underscoreCount = (text.match(/_/g) || []).length;
	const hasBracket = text.includes('[') || text.includes(']');
	const hasTildePair = text.includes('~~');
	let out = '';
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (ch === '\\' || ch === '`') { out += '\\' + ch; continue; }
		if (hasBracket && (ch === '[' || ch === ']')) { out += '\\' + ch; continue; }
		if (ch === '*' && starCount >= 2) { out += '\\*'; continue; }
		if (ch === '_' && underscoreCount >= 2) { out += '\\_'; continue; }
		if (ch === '~' && hasTildePair) { out += '\\~'; continue; }
		if (ch === '<' && /[A-Za-z/!?]/.test(text[i + 1] || '')) { out += '\\<'; continue; }
		out += ch;
	}
	return out;
}

function formatDestination(href) {
	return /[\s()<>]/.test(href) ? `<${href}>` : href;
}

function textRunToMarkdown(run) {
	const text = run.text;
	const leading = text.match(/^\s*/)[0];
	const trailing = text.slice(leading.length).match(/\s*$/)[0];
	const core = text.slice(leading.length, text.length - trailing.length);
	if (!core) return text;

	const marks = run.marks;
	let body = marks.code ? codeSpan(core) : escapeText(core);
	if (marks.del) body = `~~${body}~~`;
	if (marks.em) body = `*${body}*`;
	if (marks.strong) body = `**${body}**`;
	if (marks.href !== null) body = `[${body}](${formatDestination(marks.href)})`;
	return leading + body + trailing;
}

export function runsToMarkdown(runs) {
	const norm = normalizeRuns(runs);
	if (!norm.length) return '';
	let hasText = false;
	for (const run of norm) if (!run.br && run.text.trim()) { hasText = true; break; }
	let out = '';
	for (let i = 0; i < norm.length; i += 1) {
		const run = norm[i];
		if (run.br) {
			if (i === norm.length - 1 && !hasText) continue;
			out += '  \n';
			continue;
		}
		out += textRunToMarkdown(run);
	}
	return out;
}

// ── DOM: blocks and runs ────────────────────────────────────────────────────

function childElements(el) {
	if (!el) return [];
	if (el.children) return [...el.children];
	return [...(el.childNodes || [])].filter(n => n.nodeType === 1);
}

function isEditableElement(el) {
	if (!el || el.nodeType !== 1) return false;
	const tag = el.tagName;
	if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE') return false;
	for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
		if (typeof n.getAttribute === 'function' &&
			(n.getAttribute('contenteditable') === 'false' || n.hasAttribute('data-nde-chrome'))) {
			return false;
		}
	}
	return true;
}

function hasBlockChild(el) {
	for (const child of childElements(el)) {
		if (!INLINE_TAGS.has(child.tagName)) return true;
	}
	return false;
}

function hasInlineContent(el) {
	for (const node of el.childNodes || []) {
		if (node.nodeType === 3) { if (node.data.trim()) return true; continue; }
		if (node.nodeType === 1 && INLINE_TAGS.has(node.tagName)) return true;
	}
	return false;
}

export function getEditableBlocks(root) {
	if (!root) return [];
	if (root.nodeType === 1 && LEAF_BLOCKS.has(root.tagName)) return [root];
	const out = [];
	collect(root);
	return out;

	function collect(node) {
		for (const child of childElements(node)) {
			if (!isEditableElement(child)) continue;
			if (LEAF_BLOCKS.has(child.tagName)) { out.push(child); collectNestedLists(child); continue; }
			if (hasBlockChild(child)) { collect(child); continue; }
			if (hasInlineContent(child)) out.push(child);
		}
	}

	// A nested list lives inside its parent <li>; its items are editable blocks in their
	// own right and must be reachable in document order.
	function collectNestedLists(el) {
		for (const child of childElements(el)) {
			if (LIST_TAGS.has(child.tagName)) collect(child);
		}
	}
}

// Walks the block's inline region in document order, skipping nested lists (their items
// are blocks of their own) and non-editable chrome.
function walkInline(blockEl, visit) {
	for (const child of blockEl.childNodes || []) {
		if (child.nodeType === 3) { visit(child); continue; }
		if (child.nodeType !== 1) continue;
		if (!isEditableElement(child)) continue;
		if (LIST_TAGS.has(child.tagName)) continue;
		walkInline(child, visit);
	}
}

function inlineTextNodes(blockEl) {
	const nodes = [];
	walkInline(blockEl, node => nodes.push(node));
	return nodes;
}

function marksForTag(el, inherited) {
	const marks = inherited;
	const tag = el.tagName;
	if (tag === 'STRONG' || tag === 'B') marks.strong = true;
	else if (tag === 'EM' || tag === 'I') marks.em = true;
	else if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') marks.del = true;
	else if (tag === 'CODE') {
		// A code span swallows its text literally, so inner emphasis never renders.
		marks.code = true;
		marks.strong = false;
		marks.em = false;
		marks.del = false;
	} else if (tag === 'A' && typeof el.getAttribute === 'function' && el.getAttribute('href') !== null) {
		marks.href = el.getAttribute('href');
	}
	return marks;
}

export function domToRuns(blockEl) {
	const runs = [];
	collect(blockEl, emptyMarks());
	// contenteditable keeps one trailing <br> as the empty last line's placeholder.
	if (runs.length && runs[runs.length - 1].br) runs.pop();
	return normalizeRuns(runs);

	function collect(el, inherited) {
		for (const child of el.childNodes || []) {
			if (child.nodeType === 3) {
				if (child.data) runs.push({ text: child.data, marks: copyMarks(inherited) });
				continue;
			}
			if (child.nodeType !== 1) continue;
			if (!isEditableElement(child)) continue;
			if (LIST_TAGS.has(child.tagName)) continue;
			if (child.tagName === 'BR') { runs.push({ br: true }); continue; }
			collect(child, marksForTag(child, copyMarks(inherited)));
		}
	}
}

function wrapElement(doc, tag, child, attrs) {
	const el = doc.createElement(tag);
	if (attrs) for (const key of Object.keys(attrs)) el.setAttribute(key, attrs[key]);
	if (child) el.appendChild(child);
	return el;
}

export function runsToFragment(runs, doc = globalThis.document) {
	if (!doc) throw new Error('runsToFragment: no document available');
	const frag = doc.createDocumentFragment();
	const norm = normalizeRuns(runs);
	if (!norm.length) {
		// An empty contenteditable block collapses to zero height without a child.
		frag.appendChild(doc.createElement('br'));
		return frag;
	}
	for (const run of norm) {
		if (run.br) { frag.appendChild(doc.createElement('br')); continue; }
		const marks = run.marks;
		let node = doc.createTextNode(run.text);
		if (marks.code) node = wrapElement(doc, 'code', node);
		if (marks.del) node = wrapElement(doc, 'del', node);
		if (marks.em) node = wrapElement(doc, 'em', node);
		if (marks.strong) node = wrapElement(doc, 'strong', node);
		if (marks.href !== null) node = wrapElement(doc, 'a', node, { href: marks.href });
		frag.appendChild(node);
	}
	return frag;
}

// ── DOM: selection mapping ──────────────────────────────────────────────────

function selectionFor(root) {
	const doc = root && root.ownerDocument ? root.ownerDocument : null;
	if (doc && typeof doc.getSelection === 'function') return doc.getSelection();
	const win = globalThis.window;
	return (win && typeof win.getSelection === 'function') ? win.getSelection() : null;
}

function blockIndexForNode(root, blocks, node) {
	let el = node && node.nodeType === 1 ? node : (node ? node.parentElement : null);
	while (el && el !== root) {
		const index = blocks.indexOf(el);
		if (index !== -1) return index;
		el = el.parentElement;
	}
	return -1;
}

function textLengthInside(node) {
	if (!node) return 0;
	if (node.nodeType === 3) return node.data.length;
	if (node.nodeType !== 1) return 0;
	return inlineTextNodes(node).reduce((sum, n) => sum + n.data.length, 0);
}

function offsetForPoint(blockEl, node, offset) {
	const nodes = inlineTextNodes(blockEl);
	if (node.nodeType === 3) {
		const index = nodes.indexOf(node);
		if (index === -1) return null;
		let pos = 0;
		for (let i = 0; i < index; i += 1) pos += nodes[i].data.length;
		return pos + Math.min(offset, node.data.length);
	}
	if (node.nodeType !== 1) return null;
	if (!node.contains || (node !== blockEl && !blockEl.contains(node))) return null;
	let before = 0;
	let found = false;
	for (const textNode of nodes) {
		if (node === textNode || node.contains(textNode)) { found = true; break; }
		before += textNode.data.length;
	}
	if (!found) before = nodes.reduce((sum, n) => sum + n.data.length, 0);
	const children = node.childNodes || [];
	const limit = Math.min(offset, children.length);
	let inner = 0;
	for (let i = 0; i < limit; i += 1) inner += textLengthInside(children[i]);
	return before + inner;
}

export function saveSelection(root) {
	const sel = selectionFor(root);
	if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !sel.focusNode) return null;
	const blocks = getEditableBlocks(root);
	const anchorBlock = blockIndexForNode(root, blocks, sel.anchorNode);
	const focusBlock = blockIndexForNode(root, blocks, sel.focusNode);
	if (anchorBlock === -1 || focusBlock === -1) return null;
	const anchorOffset = offsetForPoint(blocks[anchorBlock], sel.anchorNode, sel.anchorOffset);
	const focusOffset = offsetForPoint(blocks[focusBlock], sel.focusNode, sel.focusOffset);
	if (anchorOffset === null || focusOffset === null) return null;
	return {
		anchor: { block: anchorBlock, offset: anchorOffset },
		focus: { block: focusBlock, offset: focusOffset },
		collapsed: anchorBlock === focusBlock && anchorOffset === focusOffset
	};
}

function pointFromOffset(blockEl, offset) {
	const nodes = inlineTextNodes(blockEl);
	if (!nodes.length) return { node: blockEl, offset: 0 };
	let pos = 0;
	for (let i = 0; i < nodes.length; i += 1) {
		const len = nodes[i].data.length;
		if (offset < pos + len) return { node: nodes[i], offset: offset - pos };
		if (offset === pos + len) {
			if (i < nodes.length - 1) return { node: nodes[i + 1], offset: 0 };
			return { node: nodes[i], offset: len };
		}
		pos += len;
	}
	const last = nodes[nodes.length - 1];
	return { node: last, offset: last.data.length };
}

export function restoreSelection(root, saved) {
	if (!saved || !saved.anchor || !saved.focus) return false;
	const sel = selectionFor(root);
	if (!sel || typeof sel.setBaseAndExtent !== 'function') return false;
	const blocks = getEditableBlocks(root);
	const anchorEl = blocks[saved.anchor.block];
	const focusEl = blocks[saved.focus.block];
	if (!anchorEl || !focusEl) return false;
	if (!root.contains(anchorEl) || !root.contains(focusEl)) return false;
	const anchorPoint = pointFromOffset(anchorEl, saved.anchor.offset);
	const focusPoint = pointFromOffset(focusEl, saved.focus.offset);
	if (!anchorPoint.node.isConnected || !focusPoint.node.isConnected) return false;
	// setBaseAndExtent keeps anchor/focus distinct, so a right-to-left selection survives.
	sel.setBaseAndExtent(anchorPoint.node, anchorPoint.offset, focusPoint.node, focusPoint.offset);
	return true;
}

export function getSelectionBlocksRange(root, saved) {
	if (!saved || !saved.anchor || !saved.focus) return null;
	const { anchor, focus } = saved;
	const forward = anchor.block < focus.block ||
		(anchor.block === focus.block && anchor.offset <= focus.offset);
	return forward
		? { startBlock: anchor.block, startOffset: anchor.offset, endBlock: focus.block, endOffset: focus.offset }
		: { startBlock: focus.block, startOffset: focus.offset, endBlock: anchor.block, endOffset: anchor.offset };
}

function rangeSlicesForBlocks(root, range) {
	const blocks = getEditableBlocks(root);
	const slices = [];
	for (let i = range.startBlock; i <= range.endBlock; i += 1) {
		const el = blocks[i];
		if (!el) continue;
		const runs = domToRuns(el);
		const total = runsCharCount(runs);
		const start = i === range.startBlock ? Math.min(range.startOffset, total) : 0;
		const end = i === range.endBlock ? Math.min(range.endOffset, total) : total;
		slices.push({ block: i, el, runs, start, end, total });
	}
	return slices;
}

export function querySelectionState(root, saved) {
	const idle = { strong: false, em: false, del: false, code: false, href: null, hasLink: false, collapsed: true };
	if (!saved) return idle;
	const range = getSelectionBlocksRange(root, saved);
	if (!range) return idle;
	let chars = 0;
	let hasLink = false;
	const all = { strong: true, em: true, del: true, code: true };
	let sharedHref = null;
	let hrefSeen = false;
	let hrefConflict = false;
	for (const slice of rangeSlicesForBlocks(root, range)) {
		if (slice.end <= slice.start) continue;
		const stats = markStats(slice.runs, slice.start, slice.end);
		if (stats.chars === 0) continue;
		chars += stats.chars;
		for (const mark of BOOL_MARKS) all[mark] = all[mark] && stats[mark];
		if (stats.hrefAny) hasLink = true;
		if (stats.href === null) hrefConflict = true;
		else if (!hrefSeen) { sharedHref = stats.href; hrefSeen = true; }
		else if (sharedHref !== stats.href) hrefConflict = true;
	}
	return {
		strong: chars > 0 && all.strong,
		em: chars > 0 && all.em,
		del: chars > 0 && all.del,
		code: chars > 0 && all.code,
		href: chars > 0 && !hrefConflict ? sharedHref : null,
		hasLink,
		collapsed: saved.collapsed === true
	};
}

function writeRunsToBlock(blockEl, runs) {
	if (blockEl.tagName === 'PRE') return;
	const doc = blockEl.ownerDocument;
	const kept = [];
	for (const child of [...blockEl.childNodes]) {
		if (child.nodeType === 1 && LIST_TAGS.has(child.tagName)) { kept.push(child); continue; }
		blockEl.removeChild(child);
	}
	const frag = runsToFragment(runs, doc);
	blockEl.insertBefore(frag, kept.length ? kept[0] : null);
}

export function applyFormatToSelection(root, saved, action, arg = null) {
	if (!saved) return { changed: false, saved: null };
	const range = getSelectionBlocksRange(root, saved);
	if (!range) return { changed: false, saved };
	const collapsed = range.startBlock === range.endBlock && range.startOffset === range.endOffset;
	if (collapsed) return { changed: false, saved };

	let mutate;
	if (action === 'clear') {
		mutate = () => emptyMarks();
	} else if (BOOL_MARKS.includes(action)) {
		// Uniform, not per-block: a mixed multi-paragraph selection must land on one state.
		const target = !querySelectionState(root, saved)[action];
		mutate = marks => ({ ...marks, [action]: target });
	} else if (action === 'link') {
		if (typeof arg !== 'string' || !arg.length) {
			throw new TypeError('applyFormatToSelection: "link" needs a non-empty href');
		}
		mutate = marks => ({ ...marks, href: arg });
	} else if (action === 'unlink') {
		mutate = marks => ({ ...marks, href: null });
	} else {
		throw new RangeError(`applyFormatToSelection: unknown action "${action}"`);
	}

	let changed = false;
	for (const slice of rangeSlicesForBlocks(root, range)) {
		if (slice.end <= slice.start) continue;
		const before = runsToMarkdown(slice.runs);
		const next = normalizeRuns(setMarksOnRange(slice.runs, slice.start, slice.end, mutate));
		const after = runsToMarkdown(next);
		if (after === before) continue;
		changed = true;
		writeRunsToBlock(slice.el, next);
	}
	if (changed) restoreSelection(root, saved);
	return { changed, saved };
}

// ── DOM → Markdown document ─────────────────────────────────────────────────

function headingLevel(tag) {
	if (tag.length === 2 && tag[0] === 'H') {
		const n = Number(tag[1]);
		if (n >= 1 && n <= 6) return n;
	}
	return 0;
}

function inlineMarkdown(el) {
	return runsToMarkdown(domToRuns(el));
}

function isSkippablePlaceholder(el) {
	if (!el.hasAttribute || !el.hasAttribute('data-nde-trailing')) return false;
	return !inlineMarkdown(el).trim();
}

function nestedListsOf(li) {
	return childElements(li).filter(child => LIST_TAGS.has(child.tagName));
}

function listLines(listEl, depth) {
	const pad = '  '.repeat(depth);
	const ordered = listEl.tagName === 'OL';
	let counter = Number(listEl.getAttribute('start') || '1');
	if (!Number.isFinite(counter)) counter = 1;
	const lines = [];
	for (const li of childElements(listEl)) {
		if (li.tagName !== 'LI') continue;
		const marker = ordered ? `${counter}. ` : '- ';
		counter += 1;
		const inline = inlineMarkdown(li);
		const inlineLines = inline.split('\n');
		if (inlineLines[0]) lines.push(pad + marker + inlineLines[0]);
		else lines.push(pad + marker.trimEnd());
		const continuePad = pad + ' '.repeat(marker.length);
		for (const extra of inlineLines.slice(1)) lines.push(continuePad + extra);
		for (const sub of nestedListsOf(li)) lines.push(...listLines(sub, depth + 1));
	}
	return lines;
}

function fencedBlock(el) {
	let lang = el.getAttribute('data-lang') || '';
	const code = el.querySelector('code');
	if (!lang && code) lang = code.getAttribute('data-lang') || '';
	if (!lang && el.className && typeof el.className === 'string') {
		const found = el.className.split(/\s+/).find(name => name.startsWith('language-'));
		if (found) lang = found.slice('language-'.length);
	}
	const body = String(el.textContent || '').replace(/\n$/, '');
	const fence = '`'.repeat(Math.max(3, longestBacktickRun(body) + 1));
	return `${fence}${lang}\n${body}\n${fence}`;
}

function blockquoteMarkdown(el) {
	let inner = blockChildren(el).map(child => serializeBlock(child)).filter(Boolean).join('\n\n');
	if (!inner && hasInlineContent(el)) inner = inlineMarkdown(el).trim();
	return inner.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n');
}

function blockChildren(el) {
	return childElements(el).filter(child => INLINE_TAGS.has(child.tagName) === false);
}

function defaultsToParagraph(el) {
	const tag = el.tagName;
	return tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'MAIN' ||
		tag === 'HEADER' || tag === 'FOOTER' || tag === 'ASIDE' || tag === 'FIGURE' ||
		tag === 'FIGCAPTION' || tag === 'TD' || tag === 'TH' || tag === 'DD' || tag === 'DT';
}

function serializeBlock(el) {
	if (!el || el.nodeType !== 1) return '';
	if (isSkippablePlaceholder(el)) return '';
	const level = headingLevel(el.tagName);
	if (level) return `${'#'.repeat(level)} ${inlineMarkdown(el)}`.trimEnd();
	if (el.tagName === 'P') return inlineMarkdown(el).trim();
	if (el.tagName === 'BLOCKQUOTE') return blockquoteMarkdown(el);
	if (LIST_TAGS.has(el.tagName)) return listLines(el, 0).join('\n');
	if (el.tagName === 'PRE') return fencedBlock(el);
	if (el.tagName === 'HR') return '---';
	if (el.tagName === 'TABLE') return tableToMarkdown(el, cell => inlineMarkdown(cell));
	if (el.tagName === 'LI') return inlineMarkdown(el).trim();
	if (defaultsToParagraph(el) && !hasBlockChild(el)) return inlineMarkdown(el).trim();
	const inner = blockChildren(el).map(child => serializeBlock(child)).filter(Boolean).join('\n\n');
	if (inner) return inner;
	return hasInlineContent(el) ? inlineMarkdown(el).trim() : '';
}

function tidyMarkdown(text) {
	return text.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, '');
}

export function domToMarkdown(root) {
	if (!root) return '';
	if (root.nodeType === 1 && root.tagName === 'TABLE') {
		return tableToMarkdown(root, cell => inlineMarkdown(cell));
	}
	// A root that is itself a single block (or a container of inline content) must not
	// have its <strong>/<a> children mistaken for blocks.
	if (root.nodeType === 1 && (LEAF_BLOCKS.has(root.tagName) || !hasBlockChild(root))) {
		return tidyMarkdown(runsToMarkdown(domToRuns(root)).trim());
	}
	const parts = [];
	for (const child of childElements(root)) {
		const chunk = serializeBlock(child);
		if (chunk && chunk.trim()) parts.push(chunk);
	}
	return tidyMarkdown(parts.join('\n\n'));
}

// ── pasted HTML sanitising ──────────────────────────────────────────────────
//
// A web clipboard payload is not a document: Google Docs ships a whole <b
// id="docs-internal-guid-…" style="font-weight:normal"> wrapper around everything it
// copies, and it expresses emphasis in inline `style` declarations rather than tags.
// domToRuns reads tags only, so the payload must be reduced to the semantic dialect
// the editor already stores before it is converted.

const DROP_TAGS = new Set([
	'SCRIPT', 'STYLE', 'META', 'LINK', 'NOSCRIPT', 'TITLE', 'HEAD', 'IFRAME', 'OBJECT', 'EMBED'
]);

const UNSAFE_HREF = /^\s*(javascript|vbscript|data):/i;

const BOLD_WEIGHT = /^(bold|bolder|[6-9]00)$/i;

function attrOf(el, name) {
	return typeof el.getAttribute === 'function' ? el.getAttribute(name) : null;
}

function cssProperty(el, name) {
	const style = attrOf(el, 'style') || '';
	if (!style) return '';
	const match = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style);
	return match ? match[1].trim() : '';
}

function unwrapElement(el) {
	const parent = el.parentNode;
	if (!parent) return;
	while (el.firstChild) parent.insertBefore(el.firstChild, el);
	parent.removeChild(el);
}

// Promotion has to build tags that are not in the payload yet, so the walker needs a
// document — the element's own, which a DOMParser body (and a test tree) carries.
function promoteStyledSpan(span) {
	const bold = BOLD_WEIGHT.test(cssProperty(span, 'font-weight'));
	const italic = /italic|oblique/i.test(cssProperty(span, 'font-style'));
	const struck = /line-through/i.test(
		`${cssProperty(span, 'text-decoration')} ${cssProperty(span, 'text-decoration-line')}`
	);
	if (!bold && !italic && !struck) return;
	const doc = span.ownerDocument;
	if (!doc || typeof doc.createElement !== 'function') {
		throw new Error('sanitizePastedHtmlToMarkdown: styled element has no ownerDocument');
	}
	const tags = [];
	if (bold) tags.push('strong');
	if (italic) tags.push('em');
	if (struck) tags.push('del');
	let innermost = span;
	for (const tag of tags) {
		const wrapper = doc.createElement(tag);
		while (innermost.firstChild) wrapper.appendChild(innermost.firstChild);
		innermost.appendChild(wrapper);
		innermost = wrapper;
	}
	unwrapElement(span);
}

export function sanitizePastedHtmlToMarkdown(root) {
	if (!root) return '';
	sanitizeChildren(root);
	return domToMarkdown(root);

	function sanitizeChildren(parent) {
		for (const child of [...(parent.childNodes || [])]) {
			if (child.nodeType !== 1) continue;
			sanitizeChildren(child);
			const tag = child.tagName;
			if (DROP_TAGS.has(tag)) { child.remove(); continue; }
			if (tag === 'A' && UNSAFE_HREF.test(attrOf(child, 'href') || '')) { unwrapElement(child); continue; }
			// A <b>/<strong> that declares normal weight is the clipboard's document
			// wrapper, not emphasis. `400` is the numeric spelling of the same thing,
			// and only an explicit declaration counts: a bare <b> means bold.
			if ((tag === 'B' || tag === 'STRONG') && /^(normal|400)$/i.test(cssProperty(child, 'font-weight'))) {
				unwrapElement(child);
				continue;
			}
			if (tag === 'SPAN') promoteStyledSpan(child);
		}
	}
}
