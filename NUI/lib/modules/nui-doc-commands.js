// Slash-command catalogue and executor for the NUI document editor.
//
// Nothing here may touch the DOM at import time: every DOM operation happens inside
// executeDocCommand, which receives the surface and its owner document from the
// caller. That keeps the catalogue importable by a plain Node test.

import { getEditableBlocks, getSelectionBlocksRange } from './nui-doc-inline.js';
import {
	nearestScope,
	nearestTopBlock,
	commandAllowed,
	classifyElement
} from './nui-doc-layout.js';

const LIST_TAGS = new Set(['UL', 'OL']);

const INLINE_TAGS = new Set([
	'A', 'STRONG', 'B', 'EM', 'I', 'DEL', 'S', 'STRIKE', 'CODE', 'BR', 'SPAN',
	'IMG', 'SUB', 'SUP', 'U', 'MARK', 'SMALL', 'Q', 'CITE', 'ABBR', 'TIME',
	'KBD', 'SAMP', 'VAR', 'WBR', 'INS'
]);

const CONVERT_TARGETS = new Set(['p', 'h1', 'h2', 'h3', 'blockquote']);

export const DOC_COMMANDS = [
	{ id: 'p', group: 'Text styles', label: 'Paragraph', icon: 'article', aliases: ['p', 'text', 'plain', 'normal'], kind: 'convert' },
	{ id: 'h1', group: 'Text styles', label: 'Heading 1', badge: 'H1', aliases: ['h1', 'heading1', 'title'], kind: 'convert' },
	{ id: 'h2', group: 'Text styles', label: 'Heading 2', badge: 'H2', aliases: ['h2', 'heading2', 'subtitle'], kind: 'convert' },
	{ id: 'h3', group: 'Text styles', label: 'Heading 3', badge: 'H3', aliases: ['h3', 'heading3'], kind: 'convert' },
	{ id: 'ul', group: 'Blocks', label: 'Bulleted list', icon: 'format_list_bulleted', aliases: ['ul', 'bullet', 'bullets', 'list', '-'], kind: 'convert' },
	{ id: 'ol', group: 'Blocks', label: 'Numbered list', icon: 'format_list_numbered', aliases: ['ol', 'number', 'numbered', 'ordered', '1'], kind: 'convert' },
	{ id: 'blockquote', group: 'Blocks', label: 'Blockquote', icon: 'format_quote', aliases: ['quote', 'blockquote', 'callout', '>'], kind: 'convert' },
	{ id: 'code', group: 'Blocks', label: 'Code block', icon: 'code', aliases: ['code', 'pre', 'fence', 'snippet'], kind: 'insert' },
	{ id: 'table', group: 'Blocks', label: 'Table', icon: 'grid_on', aliases: ['table', 'grid'], kind: 'insert' },
	{ id: 'hr', group: 'Blocks', label: 'Divider', icon: 'drag_handle', aliases: ['hr', 'divider', 'rule', 'line', '---'], kind: 'insert' },
	{ id: 'section', group: 'Layout', label: 'Section', badge: '§', aliases: ['section', 'slide', 'page', 'break'], kind: 'insert' },
	{ id: 'columns', group: 'Layout', label: 'Two columns', icon: 'view_column', aliases: ['columns', 'column', 'cols', 'split', '2col'], kind: 'insert' },
	{ id: 'card', group: 'Layout', label: 'Note card', badge: '▣', aliases: ['card', 'note', 'callout', 'preset'], kind: 'insert' },
	{ id: 'image', group: 'Layout', label: 'Image block', icon: 'image', aliases: ['image', 'img', 'media', 'figure', 'hero'], kind: 'insert' }
];

// ── filtering ───────────────────────────────────────────────────────────────

export function filterDocCommands(query = '') {
	const q = String(query || '').trim().toLowerCase();
	if (!q) return DOC_COMMANDS;

	const scored = [];
	DOC_COMMANDS.forEach((command, index) => {
		const label = command.label.toLowerCase();
		let tier = -1;
		if (command.id === q || command.aliases.includes(q)) tier = 0;
		else if (label.startsWith(q) || command.aliases.some(alias => alias.startsWith(q))) tier = 1;
		else if (label.includes(q) || command.aliases.some(alias => alias.includes(q))) tier = 2;
		if (tier !== -1) scored.push({ command, tier, index });
	});
	scored.sort((a, b) => a.tier - b.tier || a.index - b.index);
	return scored.map(entry => entry.command);
}

// ── slash trigger ───────────────────────────────────────────────────────────

// The `(^|\s)` guard is what keeps a URL path out of the menu: "http://a" has no
// slash at the start or after whitespace, so it never opens the palette. The query
// is capped at 24 characters and cannot contain a space.
const SLASH_TRIGGER = /(^|\s)\/([a-z0-9>-]{0,24})$/i;

export function parseSlashTrigger(textBeforeCaret) {
	const text = String(textBeforeCaret || '');
	const match = SLASH_TRIGGER.exec(text);
	if (!match) return null;
	return { start: match.index + match[1].length, end: text.length, query: match[2] };
}

// ── DOM helpers ─────────────────────────────────────────────────────────────

function textLength(el) {
	return String(el.textContent || '').length;
}

function textNodeList(root) {
	const nodes = [];
	const walk = node => {
		for (let child = node.firstChild; child; child = child.nextSibling) {
			if (child.nodeType === 3) nodes.push(child);
			else if (child.nodeType === 1 && child.tagName !== 'BR') walk(child);
		}
	};
	walk(root);
	return nodes;
}

function pointAt(root, offset) {
	const nodes = textNodeList(root);
	let remaining = offset;
	for (const node of nodes) {
		if (remaining <= node.data.length) return { node, offset: remaining };
		remaining -= node.data.length;
	}
	const last = nodes[nodes.length - 1];
	if (last) return { node: last, offset: last.data.length };
	return { node: root, offset: 0 };
}

function pruneEmptyInline(root) {
	for (const child of [...root.children]) {
		pruneEmptyInline(child);
		if (child.tagName === 'BR' || child.tagName === 'IMG' || child.tagName === 'HR') continue;
		if (child.textContent === '' && !child.querySelector('img,br,hr')) child.remove();
	}
}

function removeSlashRange(blockEl, slashRange, doc) {
	if (!slashRange) return;
	const start = Math.max(0, Math.min(slashRange.start, slashRange.end));
	const end = Math.max(start, slashRange.end);
	if (end > start) {
		const from = pointAt(blockEl, start);
		const to = pointAt(blockEl, end);
		const range = doc.createRange();
		range.setStart(from.node, from.offset);
		range.setEnd(to.node, to.offset);
		range.deleteContents();
	}
	pruneEmptyInline(blockEl);
}

function isBlankBlock(el) {
	if (String(el.textContent || '').trim() !== '') return false;
	for (const child of el.children) {
		if (child.tagName === 'BR' || LIST_TAGS.has(child.tagName)) continue;
		return false;
	}
	return true;
}

function topLevelAncestor(el, surface) {
	return nearestTopBlock(el, surface);
}

// Replaces `container` with a clone holding everything before `child`, the child
// itself, and a clone holding everything after — the child comes out a sibling, and
// an empty half is dropped instead of left behind as a shell.
function splitAround(container, child) {
	const parent = container.parentNode;
	const before = container.cloneNode(false);
	const after = container.cloneNode(false);
	for (let node = container.firstChild; node && node !== child;) {
		const next = node.nextSibling;
		before.appendChild(node);
		node = next;
	}
	for (let node = child.nextSibling; node;) {
		const next = node.nextSibling;
		after.appendChild(node);
		node = next;
	}
	if (before.firstChild) parent.insertBefore(before, container);
	parent.insertBefore(child, container);
	if (after.firstChild) parent.insertBefore(after, container);
	parent.removeChild(container);
	return child;
}

// Returns every block the quote became, in order: a whole-quote selection has to be
// rebuilt around all of them, not only around the first.
function unwrapBlockquoteNodes(bq, doc) {
	const nodes = [];
	let inlineRun = null;
	for (const child of [...bq.childNodes]) {
		const isBlock = child.nodeType === 1 && !INLINE_TAGS.has(child.tagName);
		if (isBlock) {
			inlineRun = null;
			nodes.push(child);
			continue;
		}
		if (!inlineRun) {
			inlineRun = doc.createElement('p');
			nodes.push(inlineRun);
		}
		inlineRun.appendChild(child);
	}
	if (!nodes.length) {
		const p = doc.createElement('p');
		p.appendChild(doc.createElement('br'));
		nodes.push(p);
	}
	const parent = bq.parentNode;
	for (const node of nodes) parent.insertBefore(node, bq);
	parent.removeChild(bq);
	return nodes;
}

function unwrapBlockquote(bq, doc) {
	return unwrapBlockquoteNodes(bq, doc)[0];
}

function liftOutOfList(blockEl) {
	let node = blockEl;
	while (node.parentElement) {
		const parent = node.parentElement;
		if (LIST_TAGS.has(parent.tagName)) {
			node = splitAround(parent, node);
		} else if (parent.tagName === 'LI') {
			// A sublist is nested in the item above it: leaving that item behind
			// would drop the new block back inside a list.
			const list = parent.parentElement;
			if (!list || !LIST_TAGS.has(list.tagName)) break;
			node = splitAround(list, parent);
		} else {
			break;
		}
	}
	return node;
}

function liftOutOfBlockquote(blockEl, doc) {
	const bq = blockEl.closest('blockquote');
	if (!bq) return blockEl;
	if (blockEl === bq) return unwrapBlockquote(bq, doc);
	let child = blockEl;
	while (child.parentElement && child.parentElement !== bq) child = child.parentElement;
	if (child.parentElement !== bq) return blockEl;
	splitAround(bq, child);
	return blockEl;
}

function hoistOutOfLists(blockEl) {
	return liftOutOfList(blockEl);
}

// Nested lists are structure, not inline content: they follow the converted block
// instead of being swallowed by it.
function fillBlock(source, target, doc) {
	const orphans = [];
	for (const child of [...source.childNodes]) {
		if (child.nodeType === 1 && LIST_TAGS.has(child.tagName)) orphans.push(child);
		else if (child.nodeType === 3 && child.data === '') continue;
		else target.appendChild(child);
	}
	if (!target.firstChild) target.appendChild(doc.createElement('br'));
	return orphans;
}

function insertAfter(reference, nodes) {
	let point = reference;
	for (const node of nodes) {
		point.parentNode.insertBefore(node, point.nextSibling);
		point = node;
	}
}

// ── list structure ──────────────────────────────────────────────────────────

export function indentListItem(li, doc = li && li.ownerDocument) {
	if (!li || li.tagName !== 'LI') return { changed: false, focusEl: li };
	const prevLi = li.previousElementSibling;
	if (!prevLi || prevLi.tagName !== 'LI') return { changed: false, focusEl: li };
	const owner = li.parentElement;
	let sublist = prevLi.lastElementChild;
	if (!sublist || !LIST_TAGS.has(sublist.tagName)) {
		sublist = doc.createElement(owner && owner.tagName === 'OL' ? 'ol' : 'ul');
		prevLi.appendChild(sublist);
	}
	sublist.appendChild(li);
	return { changed: true, focusEl: li };
}

export function outdentListItem(li, doc = li && li.ownerDocument) {
	if (!li || li.tagName !== 'LI') return { changed: false, focusEl: li };
	const list = li.parentElement;
	if (!list || !LIST_TAGS.has(list.tagName)) return { changed: false, focusEl: li };

	const parentLi = list.parentElement;
	if (parentLi && parentLi.tagName === 'LI') {
		// Anything below the item must stay below it: the children it leaves
		// behind become a sublist of the item, or the text would jump above them.
		const following = [];
		for (let node = li.nextElementSibling; node; node = node.nextElementSibling) following.push(node);
		if (following.length) {
			let sublist = li.lastElementChild;
			if (!sublist || sublist.tagName !== list.tagName) {
				sublist = doc.createElement(list.tagName.toLowerCase());
				li.appendChild(sublist);
			}
			for (const node of following) sublist.appendChild(node);
		}
		parentLi.parentNode.insertBefore(li, parentLi.nextSibling);
		if (!list.children.length) list.remove();
		return { changed: true, focusEl: li };
	}

	// Outdent only reduces list depth; leaving the list is the P button's job.
	return { changed: false, focusEl: li };
}

// Flattens a whole root list by one level. Rebuilding beats in-place surgery:
// every item moves at once, so a level that empties cannot strand its children.
export function outdentWholeList(rootList, doc = rootList && rootList.ownerDocument) {
	if (!rootList || !LIST_TAGS.has(rootList.tagName)) return { changed: false, focusEl: rootList };
	const items = [];
	const collect = (list, depth) => {
		for (const child of list.children) {
			if (child.tagName !== 'LI') continue;
			items.push({ li: child, depth, listTag: list.tagName.toLowerCase() });
			for (const nested of child.children) if (LIST_TAGS.has(nested.tagName)) collect(nested, depth + 1);
		}
	};
	collect(rootList, 0);
	if (!items.some(item => item.depth > 0)) return { changed: false, focusEl: rootList };

	for (const { li } of items) {
		for (const child of [...li.children]) if (LIST_TAGS.has(child.tagName)) li.removeChild(child);
	}
	while (rootList.firstChild) rootList.removeChild(rootList.firstChild);

	const stack = [rootList];
	for (const { li, depth, listTag } of items) {
		const newDepth = Math.max(0, depth - 1);
		while (stack.length - 1 > newDepth) stack.pop();
		while (stack.length - 1 < newDepth) {
			const list = doc.createElement(listTag);
			stack[stack.length - 1].lastElementChild.appendChild(list);
			stack.push(list);
		}
		stack[stack.length - 1].appendChild(li);
	}
	return { changed: true, focusEl: rootList, selectEl: rootList };
}

export function deleteBlock(surface, blockEl) {
	if (!surface || !blockEl || !blockEl.parentNode || !surface.contains(blockEl)) {
		return { changed: false, focusEl: null };
	}
	const container = blockEl.parentNode;
	const survivor = blockEl.nextElementSibling || blockEl.previousElementSibling || null;
	container.removeChild(blockEl);
	let focusEl = survivor;
	if (LIST_TAGS.has(container.tagName) || container.tagName === 'BLOCKQUOTE') {
		// An emptied container is a shell with no caret position: it goes too,
		// and the block that follows it inherits the focus.
		if (!container.children.length) {
			if (!focusEl) focusEl = container.nextElementSibling || container.previousElementSibling || null;
			container.remove();
		}
	}
	return { changed: true, focusEl };
}

// ── selection extent & block order ──────────────────────────────────────────

export function topLevelBlockOf(surface, el) {
	const scope = nearestScope(el, surface);
	if (scope.kind === 'blockquote') return scope.element;
	return nearestTopBlock(el, surface);
}

export function getTopLevelBlocks(surface) {
	if (!surface) return [];
	const blocks = [];
	const visit = container => {
		for (const child of [...container.children]) {
			if (child.hasAttribute('data-nde-chrome')) continue;
			if (child.hasAttribute('data-nde-trailing') && child === container.lastElementChild) continue;
			const classes = String(child.getAttribute('class') || '').split(/\s+/);
			if (classes.includes('nui-blocks-chrome')) {
				visit(child);
				continue;
			}
			const kind = classifyElement(child);
			if (kind === 'main' || kind === 'section' || kind === 'columns' || kind === 'col' || kind === 'block') {
				visit(child);
			} else if (kind) {
				blocks.push(child);
			}
		}
	};
	visit(surface);
	return blocks;
}

function blockKindOf(el) {
	const tag = el.tagName;
	if (tag === 'TABLE') return 'table';
	if (tag === 'H1') return 'h1';
	if (tag === 'H2') return 'h2';
	if (tag === 'H3') return 'h3';
	if (tag === 'H4' || tag === 'H5' || tag === 'H6') return tag.toLowerCase();
	if (tag === 'PRE') return 'pre';
	if (tag === 'BLOCKQUOTE') return 'blockquote';
	if (tag === 'LI') return el.parentElement && el.parentElement.tagName === 'OL' ? 'ol' : 'ul';
	if (typeof el.closest === 'function' && el.closest('blockquote')) return 'blockquote';
	return 'p';
}

function wholeBlockKind(blockEl, topBlock) {
	return topBlock && topBlock.tagName === 'TABLE' ? 'table' : blockKindOf(blockEl);
}

function hasNestedList(listEl) {
	for (const child of listEl.children || []) {
		if (LIST_TAGS.has(child.tagName)) return true;
		if (child.tagName === 'LI' && hasNestedList(child)) return true;
	}
	return false;
}

function listFlags(blockEl, isWholeList = false, topBlock = null) {
	if (isWholeList) return { canIndent: false, canOutdent: hasNestedList(topBlock || blockEl) };
	if (blockEl.tagName !== 'LI') return { canIndent: false, canOutdent: false };
	const prev = blockEl.previousElementSibling;
	const parent = blockEl.parentElement;
	const grandparent = parent && parent.parentElement;
	return {
		canIndent: Boolean(prev && prev.tagName === 'LI'),
		canOutdent: Boolean(grandparent && grandparent.tagName === 'LI')
	};
}

// Same character count saveSelection produces: nested lists are separate blocks, so
// their text must not inflate the item's own inline length.
function inlineTextLen(el) {
	let total = 0;
	const walk = node => {
		for (const child of node.childNodes || []) {
			if (child.nodeType === 3) { total += child.data.length; continue; }
			if (child.nodeType !== 1) continue;
			if (child.tagName === 'BR' || LIST_TAGS.has(child.tagName)) continue;
			walk(child);
		}
	};
	if (el) walk(el);
	return total;
}

function isBlankCaretBlock(el) {
	if (el.tagName !== 'P') return false;
	if (typeof el.closest === 'function' && el.closest('blockquote')) return false;
	if (inlineTextLen(el) !== 0) return false;
	for (const child of el.children || []) {
		if (child.tagName === 'BR' || LIST_TAGS.has(child.tagName)) continue;
		return false;
	}
	return true;
}

export function detectSelectionExtent(surface, saved) {
	if (!saved) return { kind: 'none' };
	const blocks = getEditableBlocks(surface);

	if (saved.collapsed) {
		const blockEl = blocks[saved.focus.block];
		if (!blockEl) return { kind: 'none' };
		const topBlock = topLevelBlockOf(surface, blockEl);
		if (isBlankCaretBlock(blockEl)) return { kind: 'empty-caret', blockEl, topBlock, blockKind: 'p' };
		return { kind: 'block-caret', blockEl, topBlock, blockKind: blockKindOf(blockEl), ...listFlags(blockEl) };
	}

	const range = getSelectionBlocksRange(surface, saved);
	if (!range) return { kind: 'none' };
	const startEl = blocks[range.startBlock];
	const endEl = blocks[range.endBlock];
	if (!startEl || !endEl) return { kind: 'none' };

	if (range.startBlock === range.endBlock) {
		const len = inlineTextLen(startEl);
		const topBlock = topLevelBlockOf(surface, startEl);
		// Selecting one cell's text is always an inline edit, even when every
		// character is selected. A table object is selected only across all its
		// cells or through the explicit object-boundary gesture.
		if (topBlock && topBlock.tagName === 'TABLE') {
			return { kind: 'inline-partial', blockEl: startEl, topBlock, blockKind: blockKindOf(startEl) };
		}
		if (len > 0 && range.startOffset === 0 && range.endOffset >= len) {
			let bandTarget = topBlock;
			if (startEl.tagName === 'LI' && topBlock && LIST_TAGS.has(topBlock.tagName)) {
				bandTarget = topBlock.children.length > 1 ? startEl : topBlock;
			}
			const wholeList = Boolean(topBlock && LIST_TAGS.has(topBlock.tagName) && bandTarget === topBlock);
			return {
				kind: 'whole-block', blockEl: startEl, topBlock, bandTarget,
				blockKind: wholeBlockKind(startEl, topBlock),
				isWholeList: wholeList,
				...listFlags(startEl, wholeList, topBlock)
			};
		}
		return { kind: 'inline-partial', blockEl: startEl, topBlock, blockKind: blockKindOf(startEl), ...listFlags(startEl) };
	}

	const topBlock = topLevelBlockOf(surface, startEl);
	const endTop = topLevelBlockOf(surface, endEl);
	if (topBlock && topBlock === endTop && range.startOffset === 0 && range.endOffset >= inlineTextLen(endEl)) {
		const inner = blocks.filter(block => topBlock.contains(block));
		if (inner[0] === startEl && inner[inner.length - 1] === endEl) {
			const wholeList = LIST_TAGS.has(topBlock.tagName);
			return {
				kind: 'whole-block', blockEl: startEl, topBlock, bandTarget: topBlock,
				blockKind: wholeBlockKind(startEl, topBlock),
				isWholeList: wholeList,
				...listFlags(startEl, wholeList, topBlock)
			};
		}
	}
	// Each covered leaf maps to its top-level ancestor; several leaves usually share
	// one, so the targets are deduplicated while keeping document order.
	const topBlocks = [];
	for (let i = range.startBlock; i <= range.endBlock; i += 1) {
		const top = blocks[i] && topLevelBlockOf(surface, blocks[i]);
		if (top && !topBlocks.includes(top)) topBlocks.push(top);
	}
	return {
		kind: 'multi-block', blockEl: startEl, topBlock,
		blocks: blocks.slice(range.startBlock, range.endBlock + 1),
		topBlocks,
		crossScope: topBlocks.some(block => block.parentElement !== topBlocks[0].parentElement),
		hasTable: topBlocks.some(block => block.tagName === 'TABLE' || Boolean(block.querySelector('table')))
	};
}

export function moveTopBlock(surface, topBlock, boundaryIndex) {
	if (!topBlock || !topBlock.parentElement) return { changed: false, topBlock };
	const parent = topBlock.parentElement;
	const scoped = getTopLevelBlocks(surface).filter(block => block.parentElement === parent);
	const blocks = scoped.includes(topBlock)
		? scoped
		: [...parent.children].filter(child =>
			!child.hasAttribute('data-nde-trailing') &&
			!child.hasAttribute('data-nde-chrome') &&
			!child.classList.contains('nui-blocks-chrome') &&
			classifyElement(child)
		);
	const fromIndex = blocks.indexOf(topBlock);
	if (fromIndex === -1) return { changed: false, topBlock };
	if (boundaryIndex === fromIndex || boundaryIndex === fromIndex + 1) return { changed: false, topBlock };
	const remaining = blocks.filter(block => block !== topBlock);
	const insertIdx = boundaryIndex > fromIndex ? boundaryIndex - 1 : boundaryIndex;
	const trailing = [...parent.children].find(el => el.tagName === 'P' && el.hasAttribute('data-nde-trailing')) || null;
	parent.insertBefore(topBlock, remaining[insertIdx] || trailing);
	return { changed: true, topBlock };
}

// ── multi-block transforms ──────────────────────────────────────────────────
//
// A selection that crosses block boundaries names whole blocks, and the transform
// replaces all of them at once. Every leaf keeps its inline nodes verbatim: the
// new structure is built from the old blocks' own children, never from their
// text, so bold, italics, links and code survive the move.

const BLOCK_LEAF_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'UL', 'OL', 'BLOCKQUOTE']);
const MULTI_BLOCK_TARGETS = new Set(['ul', 'ol', 'blockquote', 'p']);

function inlineChildrenOf(el) {
	const nodes = [];
	for (const child of [...el.childNodes]) {
		if (child.nodeType === 1 && LIST_TAGS.has(child.tagName)) continue;
		nodes.push(child);
	}
	return nodes;
}

// One entry per leaf block's inline content, in document order. A list yields its
// items (nested ones flattened in place) and a quote its paragraphs; a leaf with no
// prose of its own — a divider, a code block — contributes nothing.
function leafContentOf(node) {
	const tag = node.tagName;
	if (tag === 'HR' || tag === 'PRE') return [];
	if (tag === 'UL' || tag === 'OL') {
		const out = [];
		for (const li of node.children) {
			if (li.tagName !== 'LI') continue;
			out.push(inlineChildrenOf(li));
			for (const nested of li.children) {
				if (LIST_TAGS.has(nested.tagName)) out.push(...leafContentOf(nested));
			}
		}
		return out;
	}
	if (tag === 'BLOCKQUOTE') {
		const out = [];
		for (const child of node.children) {
			if (!BLOCK_LEAF_TAGS.has(child.tagName)) continue;
			out.push(...leafContentOf(child));
		}
		return out.length ? out : [inlineChildrenOf(node)];
	}
	return [inlineChildrenOf(node)];
}

function extractLeafItems(nodes) {
	const items = [];
	for (const node of nodes) items.push(...leafContentOf(node));
	return items;
}

function fillLeaf(target, nodes) {
	for (const node of nodes) target.appendChild(node);
}

export function transformMultipleBlocks(surface, topBlocks, commandId, doc = surface && surface.ownerDocument) {
	if (!surface || !Array.isArray(topBlocks) || !topBlocks.length || !MULTI_BLOCK_TARGETS.has(commandId)) return { changed: false };
	const parent = topBlocks[0].parentElement;
	if (!parent || topBlocks.some(block => block.parentElement !== parent)) return { changed: false };
	if (!commandAllowed(nearestScope(topBlocks[0], surface).kind, commandId)) return { changed: false };
	const wanted = new Set(topBlocks);
	// Scope order is document order; the filter also drops stale references and
	// the non-document landing paragraph.
	const blocks = getTopLevelBlocks(surface).filter(node =>
		node.parentElement === parent && wanted.has(node) && !(node.tagName === 'P' && node.hasAttribute('data-nde-trailing'))
	);
	if (!blocks.length) return { changed: false };
	// A table is an object boundary: prose transforms must never dissolve it into
	// cells or move a cell out of its grid as a side effect of a wider selection.
	if (blocks.some(block => block.tagName === 'TABLE' || Boolean(block.querySelector('table')))) return { changed: false };

	const items = extractLeafItems(blocks);
	if (!items.length) return { changed: false };
	const firstTop = blocks[0];

	if (commandId === 'ul' || commandId === 'ol') {
		const list = doc.createElement(commandId);
		for (const nodes of items) {
			const li = doc.createElement('li');
			fillLeaf(li, nodes);
			list.appendChild(li);
		}
		parent.insertBefore(list, firstTop);
		for (const block of blocks) block.remove();
		return { changed: true, selectEl: list };
	}

	if (commandId === 'blockquote') {
		const bq = doc.createElement('blockquote');
		for (const nodes of items) {
			const p = doc.createElement('p');
			fillLeaf(p, nodes);
			bq.appendChild(p);
		}
		parent.insertBefore(bq, firstTop);
		for (const block of blocks) block.remove();
		return { changed: true, selectEl: bq };
	}

	const made = [];
	for (const nodes of items) {
		const p = doc.createElement('p');
		fillLeaf(p, nodes);
		made.push(p);
	}
	for (const p of made) parent.insertBefore(p, firstTop);
	for (const block of blocks) block.remove();
	return { changed: true, selectRange: { firstEl: made[0], lastEl: made[made.length - 1] } };
}

export function setCodeLanguage(pre, lang) {
	if (!pre) return { changed: false, lang: '' };
	const code = (typeof pre.querySelector === 'function' ? pre.querySelector('code') : null) || pre;
	const clean = String(lang || '').trim().replace(/[^a-z0-9_+#.-]/gi, '');
	if (clean) {
		const changed = code.getAttribute('data-lang') !== clean;
		code.setAttribute('data-lang', clean);
		return { changed, lang: clean };
	}
	let changed = code.hasAttribute('data-lang');
	code.removeAttribute('data-lang');
	const classAttr = code.getAttribute('class');
	if (classAttr) {
		const all = classAttr.split(/\s+/).filter(Boolean);
		const kept = all.filter(name => !/^language-/.test(name));
		if (kept.length !== all.length) {
			changed = true;
			if (kept.length) code.setAttribute('class', kept.join(' '));
			else code.removeAttribute('class');
		}
	}
	return { changed, lang: '' };
}

// ── command execution ───────────────────────────────────────────────────────

function convertBlock(surface, commandId, blockEl, doc, caret) {
	let block = liftOutOfList(blockEl);
	if (block.closest('blockquote')) {
		if (commandId === 'blockquote') return { changed: false, focusEl: block, caretOffset: 0 };
		block = liftOutOfBlockquote(block, doc);
	}
	const el = doc.createElement(commandId);
	const orphans = fillBlock(block, el, doc);
	block.parentNode.replaceChild(el, block);
	insertAfter(el, orphans);
	return { changed: true, focusEl: el, caretOffset: Math.min(caret, textLength(el)) };
}

function toList(commandId, blockEl, doc, caret) {
	const tag = commandId.toUpperCase();
	if (blockEl.tagName === 'LI') {
		const owner = blockEl.parentElement;
		if (owner && owner.tagName === tag) return { changed: false, focusEl: blockEl, caretOffset: 0 };
		if (owner && LIST_TAGS.has(owner.tagName)) {
			// The whole list flips: the command names a list type, and splitting one
			// item out would leave two lists of that type where the document had
			// one. Moving the children wholesale keeps every item — and every
			// nested sublist — intact.
			const list = doc.createElement(commandId);
			while (owner.firstChild) list.appendChild(owner.firstChild);
			owner.parentNode.replaceChild(list, owner);
			return { changed: true, focusEl: blockEl, caretOffset: Math.min(caret, textLength(blockEl)) };
		}
		// A list item that lost its list still becomes a list, never an item nested
		// inside another item.
		const newList = doc.createElement(commandId);
		blockEl.parentNode.insertBefore(newList, blockEl);
		newList.appendChild(blockEl);
		return { changed: true, focusEl: blockEl, caretOffset: Math.min(caret, textLength(blockEl)) };
	}
	const block = liftOutOfBlockquote(blockEl, doc);
	const list = doc.createElement(commandId);
	const li = doc.createElement('li');
	const orphans = fillBlock(block, li, doc);
	list.appendChild(li);
	block.parentNode.replaceChild(list, block);
	insertAfter(list, orphans);
	return { changed: true, focusEl: li, caretOffset: Math.min(caret, textLength(li)) };
}

// ── whole-container transforms ──────────────────────────────────────────────
//
// A band over an entire list or quote selects the container, not one line. Every
// transform therefore has to reach every item and every nested sublist; converting
// only the first item leaves the document half-transformed.

function listItemsInOrder(list) {
	const items = [];
	const walk = node => {
		for (const child of node.children) {
			if (child.tagName !== 'LI') continue;
			items.push(child);
			for (const nested of child.children) if (LIST_TAGS.has(nested.tagName)) walk(nested);
		}
	};
	walk(list);
	return items;
}

// Inline children move to the new block; nested lists are structure of their own,
// so their items are lifted separately instead of being swallowed here.
function fillFromItem(li, target, doc) {
	for (const child of [...li.childNodes]) {
		if (child.nodeType === 1 && LIST_TAGS.has(child.tagName)) continue;
		if (child.nodeType === 3 && child.data === '') continue;
		target.appendChild(child);
	}
	if (!target.firstChild) target.appendChild(doc.createElement('br'));
}

function replaceListWithBlocks(list, tagName, doc) {
	const made = [];
	for (const li of listItemsInOrder(list)) {
		const block = doc.createElement(tagName);
		fillFromItem(li, block, doc);
		made.push(block);
	}
	if (!made.length) return made;
	const parent = list.parentNode;
	for (const block of made) parent.insertBefore(block, list);
	parent.removeChild(list);
	return made;
}

function renameBlock(node, tagName, doc) {
	if (node.tagName === tagName.toUpperCase()) return node;
	const replacement = doc.createElement(tagName);
	for (const child of [...node.childNodes]) replacement.appendChild(child);
	if (!replacement.firstChild) replacement.appendChild(doc.createElement('br'));
	node.parentNode.replaceChild(replacement, node);
	return replacement;
}

function convertWholeList(list, commandId, doc) {
	const tag = commandId.toUpperCase();
	const lists = [];
	const walk = node => {
		lists.push(node);
		for (const li of node.children) {
			for (const child of li.children) if (LIST_TAGS.has(child.tagName)) walk(child);
		}
	};
	walk(list);
	let changed = false;
	let root = list;
	for (const node of lists) {
		if (node.tagName === tag) continue;
		const replacement = doc.createElement(commandId);
		while (node.firstChild) replacement.appendChild(node.firstChild);
		const start = node.getAttribute('start');
		if (start !== null) replacement.setAttribute('start', start);
		node.parentNode.replaceChild(replacement, node);
		if (node === root) root = replacement;
		changed = true;
	}
	if (!changed) return { changed: false, focusEl: list, caretOffset: 0 };
	return { changed: true, focusEl: root, selectEl: root, caretOffset: 0 };
}

function wholeListToBlockquote(list, doc) {
	const bq = doc.createElement('blockquote');
	for (const li of listItemsInOrder(list)) {
		const p = doc.createElement('p');
		fillFromItem(li, p, doc);
		bq.appendChild(p);
	}
	if (!bq.firstChild) {
		const p = doc.createElement('p');
		p.appendChild(doc.createElement('br'));
		bq.appendChild(p);
	}
	list.parentNode.replaceChild(bq, list);
	return { changed: true, focusEl: bq, selectEl: bq, caretOffset: 0 };
}

function convertWholeQuote(bq, tagName, doc) {
	const made = [];
	for (const node of unwrapBlockquoteNodes(bq, doc)) {
		if (LIST_TAGS.has(node.tagName)) made.push(...replaceListWithBlocks(node, tagName, doc));
		else made.push(renameBlock(node, tagName, doc));
	}
	return made;
}

function convertWholeContainer(container, commandId, doc) {
	const isList = LIST_TAGS.has(container.tagName);
	const isQuote = container.tagName === 'BLOCKQUOTE';
	if (!isList && !isQuote) return null;

	if (commandId === 'ul' || commandId === 'ol') {
		return isList ? convertWholeList(container, commandId, doc) : null;
	}
	if (commandId === 'blockquote') {
		return isList ? wholeListToBlockquote(container, doc) : { changed: false, focusEl: container, caretOffset: 0 };
	}
	if (commandId !== 'p' && commandId !== 'h1' && commandId !== 'h2' && commandId !== 'h3') return null;

	const made = isList
		? replaceListWithBlocks(container, commandId, doc)
		: convertWholeQuote(container, commandId, doc);
	if (!made.length) return { changed: false, focusEl: container, caretOffset: 0 };
	return {
		changed: true,
		focusEl: made[0],
		selectRange: { firstEl: made[0], lastEl: made[made.length - 1] },
		caretOffset: 0
	};
}

function emptyParagraph(doc) {
	const p = doc.createElement('p');
	p.appendChild(doc.createElement('br'));
	return p;
}

// Plain Markdown has no rendered main/section until structure is inserted. Wrap its
// existing prose in the same containers the renderer will use from now on and stamp
// the original single md run, so the source context can splice old and new content.
export function ensureLayoutSurface(surface) {
	const hasMain = [...surface.children].some(el => String(el.getAttribute('class') || '').split(/\s+/).includes('nui-blocks-main'));
	if (hasMain) return;
	const doc = surface.ownerDocument;
	const main = doc.createElement('main');
	main.className = 'nui-blocks-main';
	main.setAttribute('data-mb-path', 'm0');
	const section = doc.createElement('section');
	section.className = 'nui-blocks-section';
	section.setAttribute('data-mb-path', 'm0/s0');
	const children = [...surface.childNodes];
	for (const child of children) section.appendChild(child);
	const first = [...section.children].find(el => !el.hasAttribute('data-nde-trailing'));
	if (first && !first.hasAttribute('data-mb-path')) first.setAttribute('data-mb-path', 'm0/s0/n0');
	main.appendChild(section);
	surface.appendChild(main);
}

function insertStructuralAtCaret(surface, blockEl, node, empty) {
	if (empty) {
		const target = hoistOutOfLists(blockEl);
		target.parentNode.replaceChild(node, target);
		return;
	}
	const top = nearestTopBlock(blockEl, surface);
	top.parentNode.insertBefore(node, top.nextSibling);
}

function makeColumns(doc) {
	const columns = doc.createElement('div');
	columns.className = 'nui-blocks-columns';
	columns.setAttribute('data-cols', '2');
	columns.setAttribute('data-nde-kind', 'columns');
	columns.setAttribute('data-nde-weights', '[1,1]');
	const first = emptyParagraph(doc);
	for (const content of [first, emptyParagraph(doc)]) {
		const col = doc.createElement('div');
		col.className = 'nui-blocks-col';
		col.setAttribute('data-nde-kind', 'col');
		col.appendChild(content);
		columns.appendChild(col);
	}
	return { columns, first };
}

function makeCard(doc) {
	const card = doc.createElement('aside');
	card.className = 'nui-blocks-block nui-preset-card nui-variant-note';
	card.setAttribute('role', 'note');
	card.setAttribute('data-nde-kind', 'block');
	card.setAttribute('data-nde-preset', 'card:note');
	const p = emptyParagraph(doc);
	card.appendChild(p);
	return { card, p };
}

function makeImageBlock(doc, src) {
	const figure = doc.createElement('figure');
	figure.className = 'nui-blocks-block nui-blocks-media nui-blocks-image nui-preset-image';
	figure.setAttribute('data-nde-kind', 'block');
	figure.setAttribute('data-nde-preset', 'image');
	const plate = doc.createElement('p');
	const img = doc.createElement('img');
	img.setAttribute('src', src);
	img.setAttribute('alt', 'Image description');
	img.setAttribute('loading', 'lazy');
	plate.appendChild(img);
	const caption = emptyParagraph(doc);
	const figcaption = doc.createElement('figcaption');
	figcaption.appendChild(caption);
	figure.appendChild(plate);
	figure.appendChild(figcaption);
	return { figure, caption };
}

export function executeDocCommand(surface, commandId, { blockEl, slashRange = null, wholeContainer = null, doc = surface.ownerDocument } = {}) {
	if (!surface || !blockEl || !blockEl.parentNode) {
		throw new TypeError('executeDocCommand needs a connected surface and block element');
	}
	const scope = nearestScope(blockEl, surface);
	if (!commandAllowed(scope.kind, commandId)) {
		return { changed: false, focusEl: blockEl, disallowed: true, scope: scope.kind };
	}
	if (wholeContainer && surface.contains(wholeContainer)) {
		const whole = convertWholeContainer(wholeContainer, commandId, doc);
		if (whole) return whole;
	}
	const structural = commandId === 'section' || commandId === 'columns' || commandId === 'card' || commandId === 'image';
	let imageSource = '';
	if (structural) {
		if (commandId === 'image') {
			const win = doc.defaultView;
			if (!win || typeof win.prompt !== 'function') {
				return { changed: false, focusEl: blockEl, message: 'Image insertion needs a browser prompt' };
			}
			imageSource = String(win.prompt('Image destination (URL or relative path)', '') || '').trim();
			if (!imageSource) return { changed: false, focusEl: blockEl };
			if (/^\s*(javascript|vbscript|data):/i.test(imageSource)) {
				return { changed: false, focusEl: blockEl, message: 'Unsafe image destination; use an http(s) URL or a relative path' };
			}
		}
		ensureLayoutSurface(surface);
	}
	const caret = slashRange ? Math.max(0, slashRange.start) : 0;
	removeSlashRange(blockEl, slashRange, doc);
	if (blockEl.hasAttribute('data-nde-trailing')) blockEl.removeAttribute('data-nde-trailing');
	const empty = isBlankBlock(blockEl);

	if (CONVERT_TARGETS.has(commandId)) {
		return convertBlock(surface, commandId, blockEl, doc, caret);
	}

	if (commandId === 'ul' || commandId === 'ol') {
		return toList(commandId, blockEl, doc, caret);
	}

	if (commandId === 'code') {
		const pre = doc.createElement('pre');
		const code = doc.createElement('code');
		code.appendChild(doc.createElement('br'));
		pre.appendChild(code);
		if (empty) {
			const target = hoistOutOfLists(blockEl);
			target.parentNode.replaceChild(pre, target);
		} else {
			// A block with text keeps it: the code block lands below, like a divider.
			const top = topLevelAncestor(blockEl, surface);
			top.parentNode.insertBefore(pre, top.nextSibling);
		}
		return { changed: true, focusEl: code, caretOffset: 0 };
	}

	if (commandId === 'table') {
		const table = doc.createElement('table');
		table.className = 'nui-table';
		const thead = doc.createElement('thead');
		const headerRow = doc.createElement('tr');
		const tbody = doc.createElement('tbody');
		const makeCell = tag => {
			const cell = doc.createElement(tag);
			cell.setAttribute('data-align', 'left');
			cell.appendChild(doc.createElement('br'));
			return cell;
		};
		for (let i = 0; i < 3; i += 1) headerRow.appendChild(makeCell('th'));
		thead.appendChild(headerRow);
		for (let row = 0; row < 2; row += 1) {
			const tr = doc.createElement('tr');
			for (let col = 0; col < 3; col += 1) tr.appendChild(makeCell('td'));
			tbody.appendChild(tr);
		}
		table.appendChild(thead);
		table.appendChild(tbody);
		if (empty) {
			const target = hoistOutOfLists(blockEl);
			target.parentNode.replaceChild(table, target);
		} else {
			const top = topLevelAncestor(blockEl, surface);
			top.parentNode.insertBefore(table, top.nextSibling);
		}
		return { changed: true, focusEl: headerRow.firstElementChild, caretOffset: 0 };
	}

	if (commandId === 'hr') {
		const fragment = doc.createDocumentFragment();
		fragment.appendChild(doc.createElement('hr'));
		const nextP = doc.createElement('p');
		nextP.appendChild(doc.createElement('br'));
		fragment.appendChild(nextP);
		if (empty) {
			const target = hoistOutOfLists(blockEl);
			target.parentNode.replaceChild(fragment, target);
		} else {
			const top = topLevelAncestor(blockEl, surface);
			top.parentNode.insertBefore(fragment, top.nextSibling);
		}
		return { changed: true, focusEl: nextP, caretOffset: 0 };
	}

	if (commandId === 'section') {
		const section = doc.createElement('section');
		section.className = 'nui-blocks-section';
		section.setAttribute('data-nde-kind', 'section');
		const p = emptyParagraph(doc);
		section.appendChild(p);
		const current = nearestScope(blockEl, surface);
		if (current.kind === 'section') {
			current.element.parentNode.insertBefore(section, current.element.nextSibling);
			if (empty) blockEl.remove();
		} else if (current.kind === 'main') {
			current.element.appendChild(section);
			if (empty) blockEl.remove();
		} else {
			throw new Error('a section command needs a main or section scope');
		}
		return { changed: true, focusEl: p, caretOffset: 0 };
	}

	if (commandId === 'columns') {
		const { columns, first } = makeColumns(doc);
		insertStructuralAtCaret(surface, blockEl, columns, empty);
		return { changed: true, focusEl: first, caretOffset: 0 };
	}

	if (commandId === 'card') {
		const { card, p } = makeCard(doc);
		insertStructuralAtCaret(surface, blockEl, card, empty);
		return { changed: true, focusEl: p, caretOffset: 0 };
	}

	if (commandId === 'image') {
		const { figure, caption } = makeImageBlock(doc, imageSource);
		insertStructuralAtCaret(surface, blockEl, figure, empty);
		return { changed: true, focusEl: caption, caretOffset: 0 };
	}

	throw new TypeError('unknown document command: ' + commandId);
}
