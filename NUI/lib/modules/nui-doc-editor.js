// Floating-toolbar document editor for NUI.
//
// The editing surface IS the rendered document: chrome appears only for a
// selection, and the Markdown output is derived from the very DOM that is on
// screen. Inline marks are applied through the run engine in nui-doc-inline.js,
// which owns selection mapping; this module owns the surface, the chrome and
// the history.

import { markdownToHtml } from '../../markdown.js';
import { setupTableEditor } from './nui-table-editor.js';
import { makeContextButton, makeContextSeparator } from './nui-context-toolbar.js';
import {
	saveSelection,
	restoreSelection,
	querySelectionState,
	applyFormatToSelection,
	domToMarkdown,
	domToRuns,
	getEditableBlocks,
	sanitizePastedHtmlToMarkdown
} from './nui-doc-inline.js';
import {
	filterDocCommands,
	parseSlashTrigger,
	executeDocCommand,
	indentListItem,
	outdentListItem,
	outdentWholeList,
	deleteBlock,
	detectSelectionExtent,
	getTopLevelBlocks,
	topLevelBlockOf,
	moveTopBlock,
	transformMultipleBlocks,
	setCodeLanguage
} from './nui-doc-commands.js';

const HISTORY_LIMIT = 100;
const INPUT_FLUSH_DELAY = 300;
const UNSAFE_URL = /^\s*(javascript|vbscript|data):/i;
const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const LIST_TAGS = new Set(['UL', 'OL']);

const TOOLBAR_BUTTONS = [
	{ cmd: 'strong', icon: 'format_bold', label: 'Bold (Ctrl+B)' },
	{ cmd: 'em', icon: 'format_italic', label: 'Italic (Ctrl+I)' },
	{ cmd: 'del', icon: 'strikethrough_s', label: 'Strikethrough (Ctrl+Shift+X)' },
	{ cmd: 'code', icon: 'code', label: 'Inline code (Ctrl+E)' },
	{ sep: true },
	{ cmd: 'link', icon: 'link', label: 'Link (Ctrl+K)' },
	{ cmd: 'unlink', icon: 'link_off', label: 'Remove link' },
	{ sep: true },
	{ cmd: 'clear', icon: 'format_clear', label: 'Clear formatting (Ctrl+\\)' }
];

// Buttons whose pressed state mirrors the current selection.
const TOGGLE_COMMANDS = ['strong', 'em', 'del', 'code'];

function setupDocEditor(host) {
	const doc = host.ownerDocument;

	const surface = doc.createElement('div');
	surface.className = 'nde-surface';
	surface.setAttribute('contenteditable', 'true');
	surface.setAttribute('spellcheck', 'true');
	surface.setAttribute('role', 'textbox');
	surface.setAttribute('aria-multiline', 'true');
	surface.setAttribute('aria-label', 'Document editor');
	// Tab is claimed by list indenting, so the way out has to be stated where a
	// screen reader will find it (WCAG 2.1.2, no keyboard trap).
	surface.setAttribute('aria-description', 'Inside lists, Tab indents and Shift+Tab outdents. In tables, Tab walks cells. Press Escape then Tab to leave the editor.');

	const chrome = doc.createElement('div');
	chrome.className = 'nde-chrome';
	chrome.setAttribute('contenteditable', 'false');
	// The inline engine skips anything marked as chrome; the attribute keeps
	// that true even if the chrome is ever nested inside the editable surface.
	chrome.setAttribute('data-nde-chrome', '');

	const toolbar = doc.createElement('nui-context-toolbar');
	toolbar.className = 'nde-toolbar';
	toolbar.setAttribute('role', 'toolbar');
	toolbar.setAttribute('aria-label', 'Text formatting');

	const row = doc.createElement('div');
	row.className = 'nde-toolbar-row';

	const buttons = new Map();
	for (const spec of TOOLBAR_BUTTONS) {
		if (spec.sep) { row.appendChild(makeSeparator(doc)); continue; }
		const button = makeButton(doc, spec.cmd, spec.icon, spec.label);
		buttons.set(spec.cmd, button);
		row.appendChild(button);
	}
	const unlinkButton = buttons.get('unlink');
	unlinkButton.hidden = true;

	const linkBar = doc.createElement('div');
	linkBar.className = 'nde-link-bar';

	const linkInput = doc.createElement('input');
	linkInput.type = 'url';
	linkInput.className = 'nde-link-input';
	linkInput.placeholder = 'https://...';
	linkInput.setAttribute('aria-label', 'Link URL');

	const applyButton = makeActionButton(doc, 'apply', 'Apply link', 'done');
	const cancelButton = makeActionButton(doc, 'cancel', 'Cancel (Esc)', 'close');

	linkBar.appendChild(linkInput);
	linkBar.appendChild(applyButton);
	linkBar.appendChild(cancelButton);

	const modeSep = makeSeparator(doc);
	modeSep.classList.add('nde-mode-sep');

	const contextRow = doc.createElement('div');
	contextRow.className = 'nde-context-row';

	// Created once and re-parented into the row on every render, so the field
	// keeps its focus and value while the surrounding buttons are rebuilt.
	const langInput = doc.createElement('input');
	langInput.type = 'text';
	langInput.className = 'nde-lang-input';
	langInput.placeholder = 'lang';
	langInput.setAttribute('aria-label', 'Code language');

	toolbar.appendChild(row);
	toolbar.appendChild(linkBar);
	toolbar.appendChild(modeSep);
	toolbar.appendChild(contextRow);
	chrome.appendChild(toolbar);

	const blockGrip = doc.createElement('button');
	blockGrip.type = 'button';
	blockGrip.className = 'nde-block-grip';
	blockGrip.tabIndex = -1;
	blockGrip.setAttribute('title', 'Drag to reorder block');
	blockGrip.setAttribute('aria-label', 'Drag to reorder block');
	const gripGlyph = doc.createElement('nui-icon');
	gripGlyph.setAttribute('name', 'drag_indicator');
	blockGrip.appendChild(gripGlyph);

	const blockDel = doc.createElement('button');
	blockDel.type = 'button';
	blockDel.className = 'nde-block-del';
	blockDel.setAttribute('title', 'Delete block');
	blockDel.setAttribute('aria-label', 'Delete block');
	const delGlyph = doc.createElement('nui-icon');
	delGlyph.setAttribute('name', 'close');
	blockDel.appendChild(delGlyph);

	const dropLine = doc.createElement('div');
	dropLine.className = 'nde-drop-line';
	dropLine.setAttribute('aria-hidden', 'true');

	chrome.appendChild(blockGrip);
	chrome.appendChild(blockDel);
	chrome.appendChild(dropLine);

	// A re-setup must never leave two surfaces behind. Destroy the old table
	// instances first: their document/window listeners are not children to remove.
	for (const table of host.querySelectorAll('table')) table._nuiTableEditor?.destroy();
	for (const stale of host.querySelectorAll('.nde-surface, .nde-chrome')) stale.remove();
	host.appendChild(surface);
	host.appendChild(chrome);

	// Enter has to produce <p> blocks: the landing-paragraph invariant and the
	// inline engine's block model both assume paragraph-level children, and the
	// browser default is <div>.
	document.execCommand('defaultParagraphSeparator', false, 'p');

	let isPointerDown = false;
	let linkSavedSelection = null;
	let linkAnchorRect = null;
	// The most recent non-collapsed selection inside the surface. The toolbar
	// is chrome: a click on it can move focus, and a lost selection would
	// leave nothing to format.
	let lastSelection = null;
	// The extent the chrome was last drawn for; the band handles act on it.
	let currentExtent = { kind: 'none' };
	let dragState = null;
	// The block-controls bar is an explicit act: a collapsed caret in a block
	// with text must never cover that text. blockBarBlockEl is the block the
	// bar was opened for, so a caret move to another block closes it.
	let blockBarOpen = false;
	let blockBarBlockEl = null;
	// The object block the user is acting on. Dividers and whole tables have no
	// caret-based selection state, so the surface carries it explicitly.
	let selectedVoid = null;
	let selectedCellRange = null;

	let history = [];
	let historyIndex = -1;
	let inputTimer = null;
	let pendingInput = false;
	let tabEscapeArmed = false;
	const tableEditors = new Set();

	// ── trailing landing paragraph ─────────────────────────────────────────

	function isEmptyParagraph(el) {
		if (!el || el.tagName !== 'P') return false;
		if ((el.textContent || '').trim() !== '') return false;
		for (const child of el.children) {
			if (child.tagName !== 'BR') return false;
		}
		return true;
	}

	function makeTrailingParagraph() {
		const p = doc.createElement('p');
		p.setAttribute('data-nde-trailing', '');
		p.appendChild(doc.createElement('br'));
		return p;
	}

	// A landing paragraph is the only place the caret can go when the document
	// ends: without it the last line is flush and there is nowhere to keep typing.
	function ensureTrailingSpace() {
		const marked = [...surface.querySelectorAll(':scope > p[data-nde-trailing]')];

		// A paragraph that received content is content now, not a landing spot.
		for (const p of marked) {
			if (!isEmptyParagraph(p)) p.removeAttribute('data-nde-trailing');
		}

		// At most one landing paragraph survives, and it is the last block.
		const landings = marked.filter(p => p.hasAttribute('data-nde-trailing'));
		for (let i = 0; i < landings.length - 1; i += 1) landings[i].remove();

		const last = surface.lastElementChild;
		if (last && last.tagName === 'P' && isEmptyParagraph(last)) {
			last.setAttribute('data-nde-trailing', '');
		} else {
			surface.appendChild(makeTrailingParagraph());
		}
		syncTableEditors();
	}

	function syncTableEditors() {
		for (const api of [...tableEditors]) {
			if (surface.contains(api.table)) continue;
			api.destroy();
			tableEditors.delete(api);
		}
		for (const table of surface.querySelectorAll('table')) {
			for (const cell of table.querySelectorAll('th,td')) {
				// Nested editability makes a cell a real focus target for the table
				// component's keyboard walk; the document surface still owns input.
				if (cell.getAttribute('contenteditable') !== 'true') cell.setAttribute('contenteditable', 'true');
				if (!cell.firstChild) cell.appendChild(doc.createElement('br'));
			}
			const api = setupTableEditor(table, { editable: false, chromeHost: chrome });
			api.overlay.setAttribute('contenteditable', 'false');
			api.overlay.setAttribute('data-nde-chrome', '');
			tableEditors.add(api);
		}
	}

	function destroyTableEditors() {
		for (const api of tableEditors) api.destroy();
		tableEditors.clear();
	}

	function snapshotHtml() {
		const clone = surface.cloneNode(true);
		for (const table of clone.querySelectorAll('table')) {
			table.removeAttribute('data-nui-table-editor');
			table.removeAttribute('data-nte-multi');
			table.style.removeProperty('user-select');
			if (!table.getAttribute('style')) table.removeAttribute('style');
			for (const cell of table.querySelectorAll('th,td')) {
				cell.removeAttribute('contenteditable');
				cell.removeAttribute('data-selected');
				cell.removeAttribute('data-active');
				if (!cell.firstChild) cell.appendChild(doc.createElement('br'));
			}
		}
		for (const selected of clone.querySelectorAll('[data-nde-selected]')) selected.removeAttribute('data-nde-selected');
		return clone.innerHTML;
	}

	function isObjectBlock(el) {
		return Boolean(el && (el.tagName === 'HR' || el.tagName === 'TABLE'));
	}

	function syncTableControls(extent) {
		const inlineOrObject = extent && extent.topBlock && extent.topBlock.tagName === 'TABLE' &&
			(extent.kind === 'inline-partial' || extent.kind === 'whole-block');
		const hidden = new Set();
		if (inlineOrObject) hidden.add(extent.topBlock);
		if (extent && extent.hasTable) {
			for (const block of extent.topBlocks) if (block.tagName === 'TABLE') hidden.add(block);
		}
		for (const api of tableEditors) api.setControlsVisible(!hidden.has(api.table));
	}

	// ── toolbar state ──────────────────────────────────────────────────────

	function hideToolbar() {
		toolbar.open = false;
	}

	function syncToolbarState(state) {
		for (const cmd of TOGGLE_COMMANDS) {
			const button = buttons.get(cmd);
			if (button) button.setAttribute('aria-pressed', state[cmd] ? 'true' : 'false');
		}
		const linkButton = buttons.get('link');
		if (linkButton) linkButton.setAttribute('aria-pressed', state.hasLink ? 'true' : 'false');
		unlinkButton.hidden = !state.hasLink;
	}

	function getSelectionRect() {
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return null;
		const range = sel.getRangeAt(0);
		if (!surface.contains(range.commonAncestorContainer)) return null;
		let rect = range.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			const rects = range.getClientRects();
			if (rects.length) rect = rects[0];
		}
		return rect;
	}

	// A collapsed range has no reliable box in every engine, so the caret is
	// measured directly and falls back to the block it sits in.
	function focusCaretRect(blockEl) {
		const fallback = (blockEl || surface).getBoundingClientRect();
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !sel.focusNode || !surface.contains(sel.focusNode)) return fallback;
		const range = doc.createRange();
		range.setStart(sel.focusNode, sel.focusOffset);
		range.collapse(true);
		let rect = range.getBoundingClientRect();
		if (!rect || (rect.width === 0 && rect.height === 0)) {
			const rects = range.getClientRects();
			if (rects.length) rect = rects[0];
		}
		return rect && (rect.width || rect.height) ? rect : fallback;
	}

	function positionToolbar(rectOverride = null, savedOverride = null) {
		const hostRect = host.getBoundingClientRect();
		const tbWidth = toolbar.offsetWidth || 240;
		const tbHeight = toolbar.offsetHeight || 36;
		const saved = savedOverride || lastSelection || saveSelection(surface);
		const blockEl = saved ? getEditableBlocks(surface)[saved.focus.block] : null;
		const focusRect = focusCaretRect(blockEl);
		let rangeRect = rectOverride || getSelectionRect();
		if (!rangeRect || (rangeRect.width === 0 && rangeRect.height === 0)) rangeRect = focusRect;
		if (!rangeRect) return;

		// The first buttons must land beside the caret, not half a toolbar away
		// from it: a collapsed caret anchors tight, a selected range centres
		// only when it is narrower than the toolbar.
		let anchorLeft;
		if (saved && saved.collapsed) {
			anchorLeft = focusRect.left - hostRect.left - Math.min(tbWidth * 0.25, 48);
		} else if (rangeRect.width <= tbWidth) {
			anchorLeft = rangeRect.left + rangeRect.width / 2 - hostRect.left - tbWidth / 2;
		} else {
			anchorLeft = focusRect.left - hostRect.left - tbWidth / 2;
			const lo = rangeRect.left - hostRect.left;
			const hi = rangeRect.right - hostRect.left - tbWidth;
			anchorLeft = Math.min(Math.max(anchorLeft, Math.min(lo, hi)), Math.max(lo, hi));
		}

		const anchorTop = Math.min(rangeRect.top, focusRect.top);
		const anchorBottom = Math.max(rangeRect.bottom, focusRect.bottom);

		// The toolbar is positioned against the host, so the clamps are the
		// host's own bounds with the viewport as the outer limit.
		const viewportMin = 8 - hostRect.left;
		const viewportMax = window.innerWidth - hostRect.left - tbWidth - 8;
		let minX = Math.max(0, viewportMin);
		let maxX = Math.min(hostRect.width - tbWidth, viewportMax);
		if (maxX < minX) { minX = viewportMin; maxX = viewportMax; }
		const x = Math.min(Math.max(anchorLeft, minX), maxX);

		let y = anchorTop - hostRect.top - tbHeight - 8;
		if (anchorTop - tbHeight - 12 < 0) {
			y = anchorBottom - hostRect.top + 8;
			toolbar.classList.add('is-below');
		} else {
			toolbar.classList.remove('is-below');
		}

		toolbar.style.left = Math.round(x) + 'px';
		toolbar.style.top = Math.round(y) + 'px';
	}

	// The on-demand block bar belongs to the whole top-level block: anchored
	// above it, so a list's controls never sit on a sibling item's text.
	function positionToolbarAboveBlock(topBlock) {
		if (!topBlock || !topBlock.isConnected) return;
		const hostRect = host.getBoundingClientRect();
		const blockRect = topBlock.getBoundingClientRect();
		const tbWidth = toolbar.offsetWidth || 240;
		const tbHeight = toolbar.offsetHeight || 36;

		const viewportMin = 8 - hostRect.left;
		const viewportMax = window.innerWidth - hostRect.left - tbWidth - 8;
		let minX = Math.max(0, viewportMin);
		let maxX = Math.min(hostRect.width - tbWidth, viewportMax);
		if (maxX < minX) { minX = viewportMin; maxX = viewportMax; }
		const x = Math.min(Math.max(blockRect.left - hostRect.left, minX), maxX);

		let y = blockRect.top - hostRect.top - tbHeight - 8;
		if (blockRect.top - tbHeight - 12 < 0) {
			y = blockRect.bottom - hostRect.top + 8;
			toolbar.classList.add('is-below');
		} else {
			toolbar.classList.remove('is-below');
		}

		toolbar.style.left = Math.round(x) + 'px';
		toolbar.style.top = Math.round(y) + 'px';
	}

	// ── parent-block controls ──────────────────────────────────────────────

	function contextButton(cmd, label, opts = {}) {
		const title = opts.title || label;
		return makeContextButton(doc, {
			icon: opts.icon || null,
			text: opts.icon ? null : label,
			label: title,
			pressed: opts.pressed ? true : null,
			disabled: Boolean(opts.disabled),
			attrs: { 'data-block-cmd': cmd }
		});
	}

	// Rebuilding the row on every scroll frame would tear buttons out from under a
	// press; the signature decides whether anything actually changed.
	let contextSignature = '';

	function renderContextRow(extent) {
		const signature = [extent.kind, extent.blockKind, extent.canIndent ? 1 : 0, extent.canOutdent ? 1 : 0].join('|');
		if (signature === contextSignature && contextRow.firstChild) {
			if (extent.blockKind === 'pre' && extent.blockEl && doc.activeElement !== langInput) {
				const code = extent.blockEl.querySelector('code') || extent.blockEl;
				const lang = code.getAttribute('data-lang') || '';
				if (langInput.value !== lang) langInput.value = lang;
			}
			return;
		}
		contextSignature = signature;
		contextRow.textContent = '';
		const kind = extent.blockKind;
		const add = el => contextRow.appendChild(el);
		const sep = () => add(makeSeparator(doc));

		// A selection spanning blocks has one sensible set of transforms: wrap the
		// whole span in one container, or split it into paragraphs.
		if (extent.kind === 'multi-block') {
			add(contextButton('ul', 'Bulleted list', { icon: 'format_list_bulleted', title: 'Bulleted list' }));
			add(contextButton('ol', 'Numbered list', { icon: 'format_list_numbered', title: 'Numbered list' }));
			sep();
			add(contextButton('blockquote', 'Blockquote', { icon: 'format_quote', title: 'Blockquote' }));
			sep();
			add(contextButton('p', 'P', { title: 'Paragraph' }));
			return;
		}

		if (kind === 'h1' || kind === 'h2' || kind === 'h3') {
			for (const level of ['h1', 'h2', 'h3']) {
				add(contextButton(level, level.toUpperCase(), { pressed: kind === level }));
			}
			sep();
			add(contextButton('p', 'P', { title: 'Paragraph' }));
			return;
		}

		if (kind === 'ul' || kind === 'ol') {
			add(contextButton('ul', 'Bulleted list', { icon: 'format_list_bulleted', title: 'Bulleted list', pressed: kind === 'ul' }));
			add(contextButton('ol', 'Numbered list', { icon: 'format_list_numbered', title: 'Numbered list', pressed: kind === 'ol' }));
			sep();
			add(contextButton('outdent', 'Outdent', { icon: 'chevron_left', title: 'Outdent', disabled: !extent.canOutdent }));
			add(contextButton('indent', 'Indent', { icon: 'chevron_right', title: 'Indent', disabled: !extent.canIndent }));
			sep();
			add(contextButton('p', 'P', { title: 'Paragraph' }));
			return;
		}

		if (kind === 'blockquote') {
			add(contextButton('p', 'Blockquote', { icon: 'format_quote', pressed: true, title: 'Remove blockquote' }));
			sep();
			add(contextButton('p', 'P', { title: 'Paragraph' }));
			return;
		}

		if (kind === 'pre') {
			const code = extent.blockEl.querySelector('code') || extent.blockEl;
			langInput.value = code.getAttribute('data-lang') || '';
			add(langInput);
			sep();
			add(contextButton('exit-pre', 'Exit', { title: 'Exit code block (Ctrl+Enter)' }));
			return;
		}

		add(contextButton('h1', 'H1', { title: 'Heading 1' }));
		add(contextButton('h2', 'H2', { title: 'Heading 2' }));
		add(contextButton('h3', 'H3', { title: 'Heading 3' }));
		sep();
		add(contextButton('ul', 'Bulleted list', { icon: 'format_list_bulleted', title: 'Bulleted list' }));
		add(contextButton('ol', 'Numbered list', { icon: 'format_list_numbered', title: 'Numbered list' }));
		add(contextButton('blockquote', 'Blockquote', { icon: 'format_quote', title: 'Blockquote' }));
	}

	// ── whole-block band handles ───────────────────────────────────────────

	function hideBandHandles() {
		blockGrip.classList.remove('is-visible', 'is-dragging');
		blockDel.classList.remove('is-visible');
	}

	function showBandHandles(extent) {
		const target = extent.bandTarget;
		if (!target || !target.isConnected) { hideBandHandles(); return; }
		const hostRect = host.getBoundingClientRect();
		const targetRect = target.getBoundingClientRect();
		const height = Math.max(24, targetRect.height);
		// A divider is a hairline: its rect is the line, not a block, so the band
		// is centred on it instead of hanging below it.
		const centring = extent.blockKind === 'hr' ? (height - targetRect.height) / 2 : 0;
		const top = Math.round(targetRect.top - hostRect.top - centring);
		// A grip that cannot move anything would be a lie: one block has no order.
		if (extent.topBlock && getTopLevelBlocks(surface).length > 1) {
			blockGrip.style.top = top + 'px';
			blockGrip.style.height = height + 'px';
			blockGrip.classList.add('is-visible');
		} else {
			blockGrip.classList.remove('is-visible');
		}
		blockDel.style.top = top + 'px';
		blockDel.style.height = height + 'px';
		blockDel.classList.add('is-visible');
	}

	// ── object-block selection (<hr> and whole <table>) ─────────────────────

	function clearVoidSelection() {
		if (!selectedVoid) return;
		selectedVoid.removeAttribute('data-nde-selected');
		selectedVoid = null;
	}

	function selectVoidBlock(block) {
		if (!block || !block.isConnected) return;
		selectedCellRange = null;
		if (selectedVoid && selectedVoid !== block) selectedVoid.removeAttribute('data-nde-selected');
		selectedVoid = block;
		block.setAttribute('data-nde-selected', 'true');
		if (block.tagName === 'TABLE') block._nuiTableEditor?.clearSelection();
		// Object selection lives outside the browser's text selection, while the
		// focused surface continues to receive Backspace, arrows and Escape.
		const sel = window.getSelection();
		if (sel) sel.removeAllRanges();
		surface.focus();
		syncChrome();
	}

	// The divider the pointer is on: the element itself, or the gap around it
	// (the hit band reaches into the margins, and the surface is what sits there).
	function voidBlockFromEvent(event) {
		const target = event.target;
		if (!target || !surface.contains(target)) return null;
		if (target.tagName === 'HR') return target.parentElement === surface ? target : null;
		if (target !== surface) return null;
		const within = 8;
		const hrs = getTopLevelBlocks(surface).filter(block => block.tagName === 'HR');
		return hrs.find(hr => {
			const rect = hr.getBoundingClientRect();
			return event.clientY >= rect.top - within && event.clientY <= rect.bottom + within;
		}) || null;
	}

	function blockTextLength(el) {
		let length = 0;
		for (const run of domToRuns(el)) if (!run.br) length += run.text.length;
		return length;
	}

	function moveCaretOutOfVoid(direction) {
		const blocks = [...surface.children];
		const index = blocks.indexOf(selectedVoid);
		const neighbour = index === -1 ? null : blocks[index + direction];
		const editable = neighbour ? getEditableBlocks(neighbour) : [];
		const target = direction < 0 ? editable[editable.length - 1] : editable[0];
		clearVoidSelection();
		if (target) placeCaret(target, direction < 0 ? blockTextLength(target) : 0);
		else surface.focus();
		syncChrome();
	}

	function deleteSelectedVoid() {
		const block = selectedVoid;
		if (!block || !block.isConnected) return;
		flushInput();
		const saved = saveSelection(surface);
		if (saved && history[historyIndex]) history[historyIndex].saved = saved;
		const removed = deleteBlock(surface, block);
		clearVoidSelection();
		if (!removed.changed) { syncChrome(); return; }
		ensureTrailingSpace();
		placeCaret(removed.focusEl || surface.firstElementChild, 0);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	function handleVoidKey(event) {
		const mod = event.ctrlKey || event.metaKey;
		if (!mod && !event.altKey && (event.key === 'Backspace' || event.key === 'Delete')) {
			event.preventDefault();
			deleteSelectedVoid();
			return true;
		}
		if (!mod && !event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowLeft')) {
			event.preventDefault();
			moveCaretOutOfVoid(-1);
			return true;
		}
		if (!mod && !event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'Enter')) {
			event.preventDefault();
			moveCaretOutOfVoid(1);
			return true;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			clearVoidSelection();
			syncChrome();
			return true;
		}
		return false;
	}

	// ── whole-block actions ────────────────────────────────────────────────

	function topLevelOf(el) {
		let node = el;
		while (node && node.parentElement !== surface) node = node.parentElement;
		return node && node.parentElement === surface ? node : null;
	}

	// The same selection shape restoreSelection speaks, covering a whole
	// top-level block: the selection travels with the block it names.
	function blockRangeSaved(firstEl, lastEl) {
		const blocks = getEditableBlocks(surface);
		const startIdx = blocks.indexOf(firstEl);
		const endIdx = blocks.indexOf(lastEl);
		if (startIdx === -1 || endIdx === -1) return null;
		let length = 0;
		for (const run of domToRuns(lastEl)) if (!run.br) length += run.text.length;
		return {
			anchor: { block: startIdx, offset: 0 },
			focus: { block: endIdx, offset: length },
			collapsed: false
		};
	}

	function blockSpanSaved(topBlock) {
		if (!topBlock || !topBlock.isConnected) return null;
		const blocks = getEditableBlocks(surface);
		const inner = blocks.filter(block => topBlock.contains(block));
		if (!inner.length) return null;
		return blockRangeSaved(inner[0], inner[inner.length - 1]);
	}

	function selectWholeBlock(topBlock) {
		const span = blockSpanSaved(topBlock);
		if (!span) return false;
		surface.focus();
		return restoreSelection(surface, span);
	}

	function selectBlockRange(firstEl, lastEl) {
		const span = blockRangeSaved(firstEl, lastEl);
		if (!span) return false;
		surface.focus();
		return restoreSelection(surface, span);
	}

	function runBlockCommand(cmd) {
		const extent = currentExtent;
		if (!extent || !extent.blockEl || !extent.blockEl.isConnected) return;

		if (cmd === 'exit-pre') {
			// A focused language field holds the caret out of the surface; its blur
			// handler commits the value before the block is left.
			if (doc.activeElement === langInput) langInput.blur();
			if (extent.blockEl.tagName === 'PRE') breakOutOfPre(extent.blockEl);
			syncChrome();
			return;
		}

		if (cmd === 'indent' || cmd === 'outdent') {
			if (extent.blockEl.tagName !== 'LI') return;
			flushInput();
			const saved = saveSelection(surface);
			const caretOffset = saved && saved.collapsed ? saved.focus.offset : 0;
			if (history[historyIndex]) history[historyIndex].saved = saved;
			const wholeList = cmd === 'outdent' && extent.kind === 'whole-block' && extent.isWholeList;
			const res = wholeList
				? outdentWholeList(extent.topBlock, doc)
				: cmd === 'indent' ? indentListItem(extent.blockEl, doc) : outdentListItem(extent.blockEl, doc);
			if (!res.changed) { syncChrome(); return; }
			ensureTrailingSpace();
			if (res.selectEl) selectWholeBlock(res.selectEl);
			else if (extent.kind === 'whole-block') selectWholeBlock(extent.bandTarget);
			else if (res.focusEl) placeCaret(res.focusEl, caretOffset);
			pushHistory();
			emitChange('input');
			reanchorBlockBar();
			syncChrome();
			return;
		}

		flushInput();
		const saved = saveSelection(surface);
		if (history[historyIndex]) history[historyIndex].saved = saved;

		if (extent.kind === 'multi-block') {
			const res = transformMultipleBlocks(surface, extent.topBlocks, cmd, doc);
			if (!res.changed) { syncChrome(); return; }
			ensureTrailingSpace();
			if (res.selectEl) selectWholeBlock(res.selectEl);
			else if (res.selectRange) selectBlockRange(res.selectRange.firstEl, res.selectRange.lastEl);
			pushHistory();
			emitChange('input');
			syncChrome();
			return;
		}

		const wholeBlock = extent.kind === 'whole-block';
		const topBlock = extent.topBlock;
		const bandWhole = wholeBlock && topBlock && extent.bandTarget === topBlock &&
			(topBlock.tagName === 'BLOCKQUOTE' || LIST_TAGS.has(topBlock.tagName));
		const res = executeDocCommand(surface, cmd, {
			blockEl: extent.blockEl,
			wholeContainer: bandWhole ? topBlock : null,
			doc
		});
		if (!res || !res.changed) { syncChrome(); return; }
		ensureTrailingSpace();
		if (res.selectEl) selectWholeBlock(res.selectEl);
		else if (res.selectRange) selectBlockRange(res.selectRange.firstEl, res.selectRange.lastEl);
		else if (wholeBlock) selectWholeBlock(res.focusEl ? topLevelOf(res.focusEl) || res.focusEl : topBlock);
		else if (res.focusEl) placeCaret(res.focusEl, res.caretOffset);
		pushHistory();
		emitChange('input');
		reanchorBlockBar();
		syncChrome();
	}

	function deleteBandTarget() {
		const extent = currentExtent;
		if (!extent || !extent.bandTarget || !extent.bandTarget.isConnected) return;
		flushInput();
		const saved = saveSelection(surface);
		if (saved && history[historyIndex]) history[historyIndex].saved = saved;
		// A band over a top-level block removes that block; a band over one list
		// item removes only the item, leaving the list in place.
		const removed = deleteBlock(surface, extent.bandTarget);
		if (!removed.changed) { syncChrome(); return; }
		ensureTrailingSpace();
		placeCaret(removed.focusEl || surface.firstElementChild, 0);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	// ── code-block language field ──────────────────────────────────────────

	function commitLang() {
		const extent = currentExtent;
		if (!extent || !extent.blockEl || !extent.blockEl.isConnected) return false;
		if (extent.blockEl.tagName !== 'PRE') return false;
		flushInput();
		const saved = saveSelection(surface);
		if (history[historyIndex]) history[historyIndex].saved = saved;
		const res = setCodeLanguage(extent.blockEl, langInput.value);
		langInput.value = res.lang;
		if (!res.changed) return false;
		pushHistory();
		emitChange('format');
		return true;
	}

	function onLangKeyDown(event) {
		if (event.key === 'Enter') {
			event.preventDefault();
			commitLang();
			const pre = currentExtent.blockEl;
			if (pre && pre.tagName === 'PRE' && pre.isConnected) {
				const code = pre.querySelector('code') || pre;
				placeCaret(pre, (code.textContent || '').length);
			}
			return;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			blockBarOpen = false;
			surface.focus();
		}
	}

	function onLangBlur() {
		commitLang();
	}

	// ── whole-block drag reorder ───────────────────────────────────────────

	function onGripPointerDown(event) {
		if (event.button !== 0) return;
		const extent = currentExtent;
		if (!extent || !extent.topBlock || !extent.bandTarget || !extent.topBlock.isConnected) return;
		const fromIndex = getTopLevelBlocks(surface).indexOf(extent.topBlock);
		if (fromIndex === -1) return;
		event.preventDefault();
		dragState = { block: extent.topBlock, fromIndex, boundary: fromIndex };
		blockGrip.classList.add('is-dragging');
		hideToolbar();
		document.addEventListener('pointermove', onDragMove, true);
		document.addEventListener('pointerup', onDragEnd, true);
		document.addEventListener('pointercancel', onDragEnd, true);
	}

	function onDragMove(event) {
		if (!dragState) return;
		const blocks = getTopLevelBlocks(surface);
		if (!blocks.length) return;
		const hostRect = host.getBoundingClientRect();
		let boundary = blocks.length;
		let before = null;
		let after = null;
		for (let i = 0; i < blocks.length; i += 1) {
			const rect = blocks[i].getBoundingClientRect();
			if (event.clientY < rect.top + rect.height / 2) {
				boundary = i;
				before = i > 0 ? blocks[i - 1].getBoundingClientRect() : null;
				after = rect;
				break;
			}
		}
		let y;
		if (boundary === 0) y = after.top - hostRect.top - 4;
		else if (boundary === blocks.length) y = blocks[blocks.length - 1].getBoundingClientRect().bottom - hostRect.top + 4;
		else y = (before.bottom + after.top) / 2 - hostRect.top;
		dragState.boundary = boundary;
		dropLine.style.top = Math.max(0, Math.round(y)) + 'px';
		// Dropping where the block already is changes nothing, so say nothing.
		const unchanged = boundary === dragState.fromIndex || boundary === dragState.fromIndex + 1;
		dropLine.classList.toggle('is-visible', !unchanged);
	}

	function onDragEnd(event) {
		if (!dragState) return;
		const state = dragState;
		dragState = null;
		document.removeEventListener('pointermove', onDragMove, true);
		document.removeEventListener('pointerup', onDragEnd, true);
		document.removeEventListener('pointercancel', onDragEnd, true);
		dropLine.classList.remove('is-visible');
		blockGrip.classList.remove('is-dragging');
		const moved = event.type === 'pointerup' &&
			state.boundary !== state.fromIndex && state.boundary !== state.fromIndex + 1;
		if (moved) {
			flushInput();
			const saved = saveSelection(surface);
			if (saved && history[historyIndex]) history[historyIndex].saved = saved;
			const res = moveTopBlock(surface, state.block, state.boundary);
			if (res.changed) {
				ensureTrailingSpace();
				// Re-selecting the moved block keeps the band handles on what the
				// user just dragged, instead of dropping the chrome behind.
				if (isObjectBlock(state.block)) selectVoidBlock(state.block);
				else selectWholeBlock(state.block);
				pushHistory();
				emitChange('input');
			}
		}
		syncChrome();
	}

	// ── unified chrome sync ────────────────────────────────────────────────

	// A command that keeps the caret in the same block must not close the bar
	// the command was clicked in (Indent repeatedly, H1→H2→H3): the anchor is
	// moved to whatever block now hosts the caret.
	function reanchorBlockBar() {
		if (!blockBarOpen) return;
		blockBarBlockEl = currentBlock();
	}

	function syncChrome() {
		if (toolbar.dataset.mode === 'link') return;
		if (doc.activeElement === langInput) return;
		if (dragState) return;

		if (selectedVoid && !selectedVoid.isConnected) selectedVoid = null;

		if (isPointerDown || menuState) {
			hideToolbar();
			hideBandHandles();
			if (menuState && menuState.mode === 'gutter') showGutter(menuState.blockEl);
			else hideGutter();
			return;
		}

		const activeElement = doc.activeElement;
		if (activeElement !== surface && !surface.contains(activeElement)) {
			syncTableControls(null);
			selectedCellRange = null;
			clearVoidSelection();
			blockBarOpen = false;
			hideToolbar();
			hideGutter();
			hideBandHandles();
			currentExtent = { kind: 'none' };
			return;
		}

		if (selectedVoid) {
			syncTableControls({ kind: 'whole-block', topBlock: selectedVoid });
			// Object selection has no inline extent: its own band handles are the
			// whole chrome. The extent below is what the grip and the × act on.
			blockBarOpen = false;
			hideToolbar();
			hideGutter();
			const extent = {
				kind: 'object-block',
				blockEl: selectedVoid,
				topBlock: selectedVoid,
				bandTarget: selectedVoid,
				blockKind: selectedVoid.tagName.toLowerCase()
			};
			currentExtent = extent;
			showBandHandles(extent);
			return;
		}

		if (selectedCellRange && !selectedCellRange.isConnected) selectedCellRange = null;
		if (selectedCellRange) {
			// A table range owns the intent even if Chromium creates a caret during
			// pointer-up/click. Never let that caret reopen inline document chrome.
			currentExtent = { kind: 'none' };
			hideToolbar();
			hideGutter();
			hideBandHandles();
			syncTableControls(null);
			return;
		}

		const saved = saveSelection(surface);
		const extent = detectSelectionExtent(surface, saved);
		currentExtent = extent;
		syncTableControls(extent);

		if (extent.kind === 'none') {
			blockBarOpen = false;
			hideToolbar();
			hideGutter();
			hideBandHandles();
			return;
		}

		if (extent.kind === 'empty-caret') {
			blockBarOpen = false;
			hideToolbar();
			hideBandHandles();
			showGutter(extent.blockEl, 'add');
			return;
		}

		if (extent.kind === 'block-caret') {
			hideBandHandles();
			if (extent.topBlock && extent.topBlock.tagName === 'TABLE') {
				blockBarOpen = false;
				hideToolbar();
				hideGutter();
				return;
			}
			if (blockBarOpen && blockBarBlockEl !== extent.blockEl) blockBarOpen = false;
			showGutter(extent.blockEl, 'block');
			if (blockBarOpen) {
				renderContextRow(extent);
				toolbar.dataset.mode = 'block';
				positionToolbarAboveBlock(extent.topBlock);
				toolbar.open = true;
			} else {
				hideToolbar();
			}
			return;
		}

		blockBarOpen = false;
		hideGutter();
		hideBandHandles();

		if (extent.kind === 'whole-block') {
			if (extent.blockKind === 'table') {
				hideToolbar();
				showBandHandles(extent);
				return;
			}
			if (extent.blockKind === 'pre') {
				// Inline marks cannot exist in a code block, so this is the
				// context row alone — never the format row.
				renderContextRow(extent);
				toolbar.dataset.mode = 'block';
			} else {
				lastSelection = saved;
				syncToolbarState(querySelectionState(surface, saved));
				renderContextRow(extent);
				toolbar.dataset.mode = 'whole-block';
			}
			positionToolbar(null, saved);
			toolbar.open = true;
			showBandHandles(extent);
			return;
		}

		if (extent.kind === 'multi-block') {
			lastSelection = saved;
			syncToolbarState(querySelectionState(surface, saved));
			if (!extent.hasTable) renderContextRow(extent);
			toolbar.dataset.mode = extent.hasTable ? 'inline' : 'whole-block';
			positionToolbar(null, saved);
			toolbar.open = true;
			return;
		}

		lastSelection = saved;
		syncToolbarState(querySelectionState(surface, saved));
		toolbar.dataset.mode = 'inline';
		positionToolbar(null, saved);
		toolbar.open = true;
	}

	function onSelectionChange() {
		if (toolbar.dataset.mode === 'link') return;
		syncChrome();
		// The slash query lives in the text before the caret, so a caret move
		// can change it — the menu has to follow.
		if (menuState && menuState.mode === 'slash') checkSlashTrigger();
	}

	// ── link bar ───────────────────────────────────────────────────────────

	function openLinkBar() {
		const saved = saveSelection(surface) || lastSelection;
		if (!saved || saved.collapsed) return;
		linkSavedSelection = saved;
		linkAnchorRect = getSelectionRect();
		const state = querySelectionState(surface, saved);
		linkInput.value = state.href || '';
		linkInput.setCustomValidity('');
		toolbar.dataset.mode = 'link';
		toolbar.open = true;
		positionToolbar(linkAnchorRect);
		linkInput.focus();
		linkInput.select();
	}

	function closeLinkBar(restore) {
		delete toolbar.dataset.mode;
		linkAnchorRect = null;
		if (restore && linkSavedSelection) {
			surface.focus();
			restoreSelection(surface, linkSavedSelection);
		}
		linkSavedSelection = null;
		syncChrome();
	}

	function commitLink() {
		const url = linkInput.value.trim();
		if (url && UNSAFE_URL.test(url)) {
			linkInput.setCustomValidity('Unsafe URL scheme');
			linkInput.reportValidity();
			linkInput.focus();
			return;
		}
		flushInput();
		const saved = linkSavedSelection;
		if (!saved) { closeLinkBar(false); return; }
		if (history[historyIndex]) history[historyIndex].saved = saved;
		surface.focus();
		const result = applyFormatToSelection(surface, saved, url ? 'link' : 'unlink', url || null);
		if (result.changed) {
			pushHistory(result.saved);
			emitChange('format');
		}
		closeLinkBar(false);
	}

	// ── gutter button and command menu (Slice 2) ───────────────────────────

	const gutterBtn = doc.createElement('button');
	gutterBtn.type = 'button';
	gutterBtn.className = 'nde-gutter-add';
	gutterBtn.dataset.kind = 'add';
	gutterBtn.title = 'Insert block (/)';
	gutterBtn.setAttribute('aria-label', 'Insert block');
	gutterBtn.setAttribute('aria-haspopup', 'listbox');
	gutterBtn.setAttribute('aria-expanded', 'false');
	const gutterGlyph = doc.createElement('nui-icon');
	gutterGlyph.setAttribute('name', 'add');
	gutterBtn.appendChild(gutterGlyph);

	const slashMenu = doc.createElement('div');
	slashMenu.className = 'nde-slash-menu';
	slashMenu.setAttribute('role', 'listbox');
	slashMenu.setAttribute('aria-label', 'Block commands');

	chrome.appendChild(gutterBtn);
	chrome.appendChild(slashMenu);

	// The leaf editable block that currently hosts the collapsed caret.
	let gutterBlock = null;
	// { mode: 'gutter' | 'slash', blockEl, slashRange, items, activeIndex }
	let menuState = null;

	function currentBlock() {
		const saved = saveSelection(surface);
		if (!saved || !saved.collapsed) return null;
		return getEditableBlocks(surface)[saved.focus.block] || null;
	}

	function caretRect() {
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return null;
		const range = sel.getRangeAt(0);
		let rect = range.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			const rects = range.getClientRects();
			if (rects.length) rect = rects[0];
		}
		if (!rect || (rect.width === 0 && rect.height === 0)) return null;
		return rect;
	}

	// A collapsed range has no box of its own in most engines, so the caret's
	// line is measured by the character it sits next to.
	function caretLineRect() {
		const rect = caretRect();
		if (rect && (rect.width || rect.height)) return rect;
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return null;
		const range = sel.getRangeAt(0);
		const node = range.startContainer;
		if (node.nodeType !== 3) return null;
		const offset = range.startOffset;
		const probe = doc.createRange();
		if (offset < node.data.length) {
			probe.setStart(node, offset);
			probe.setEnd(node, offset + 1);
			const measured = probe.getBoundingClientRect();
			if (measured && (measured.width || measured.height)) return measured;
		}
		// A caret at the very end of a text node has no character after it:
		// the one before it carries the line box.
		if (offset > 0) {
			probe.setStart(node, offset - 1);
			probe.setEnd(node, offset);
			const measured = probe.getBoundingClientRect();
			if (measured && (measured.width || measured.height)) {
				return { left: measured.right, top: measured.top, bottom: measured.bottom };
			}
		}
		return null;
	}

	function lineHeightOf(el) {
		const style = window.getComputedStyle(el);
		const raw = parseFloat(style.lineHeight);
		if (!Number.isFinite(raw) || raw <= 0) return el.getBoundingClientRect().height;
		// A unitless line-height computes to a ratio, not a length.
		if (!/px\s*$/.test(style.lineHeight)) {
			const size = parseFloat(style.fontSize);
			return Number.isFinite(size) ? raw * size : el.getBoundingClientRect().height;
		}
		return raw;
	}

	function positionGutter() {
		if (!gutterBlock) return;
		const hostRect = host.getBoundingClientRect();
		const blockRect = gutterBlock.getBoundingClientRect();
		const btnHeight = gutterBtn.offsetHeight || 24;
		const firstLine = Math.min(blockRect.height, lineHeightOf(gutterBlock));
		const top = blockRect.top - hostRect.top + firstLine / 2 - btnHeight / 2;
		gutterBtn.style.top = Math.max(0, Math.round(top)) + 'px';
	}

	function hideGutter() {
		gutterBtn.classList.remove('is-visible');
		gutterBtn.setAttribute('aria-expanded', 'false');
		gutterBlock = null;
	}

	// The gutter has two meanings: an empty line can only be filled (`+`), a
	// block with content is transformed through its parent-block controls (a
	// quiet pencil). Transforming stays an explicit act — never a floating bar.
	function showGutter(blockEl, kind = 'add') {
		if (!blockEl || !blockEl.isConnected) { hideGutter(); return; }
		if (kind !== 'block' && blockEl.tagName === 'PRE') { hideGutter(); return; }
		const blockMode = kind === 'block';
		gutterBlock = blockEl;
		gutterBtn.dataset.kind = blockMode ? 'block' : 'add';
		gutterGlyph.setAttribute('name', blockMode ? 'edit' : 'add');
		const label = blockMode ? 'Block controls' : 'Insert block';
		gutterBtn.title = blockMode ? label : 'Insert block (/)';
		gutterBtn.setAttribute('aria-label', label);
		if (blockMode) gutterBtn.removeAttribute('aria-haspopup');
		else gutterBtn.setAttribute('aria-haspopup', 'listbox');
		const expanded = blockMode ? blockBarOpen : Boolean(menuState && menuState.mode === 'gutter');
		gutterBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
		positionGutter();
		gutterBtn.classList.add('is-visible');
	}

	// Items arrive ranked, but they are rendered grouped. A group keeps the
	// order of its best-ranked member, and the top match stays first: it is
	// the head of the first group, so it keeps the active highlight.
	function groupItems(items) {
		const groups = new Map();
		for (const item of items) {
			const key = item.group || '';
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(item);
		}
		const out = [];
		for (const list of groups.values()) out.push(...list);
		return out;
	}

	function renderMenuItems() {
		slashMenu.textContent = '';
		if (!menuState) return;
		let lastGroup = null;
		for (const item of menuState.items) {
			if (item.group !== lastGroup) {
				if (lastGroup !== null) {
					const sep = doc.createElement('div');
					sep.className = 'nde-menu-sep';
					sep.setAttribute('role', 'separator');
					slashMenu.appendChild(sep);
				}
				const header = doc.createElement('div');
				header.className = 'nde-menu-group';
				header.textContent = item.group;
				slashMenu.appendChild(header);
				lastGroup = item.group;
			}
			const button = doc.createElement('button');
			button.type = 'button';
			button.className = 'nde-menu-item';
			button.setAttribute('role', 'option');
			button.setAttribute('data-cmd-id', item.id);
			if (item.danger) button.setAttribute('data-danger', 'true');
			button.setAttribute('aria-selected', 'false');
			const icon = doc.createElement('span');
			icon.className = 'nde-menu-icon';
			if (item.icon) {
				const glyph = doc.createElement('nui-icon');
				glyph.setAttribute('name', item.icon);
				icon.appendChild(glyph);
			} else if (item.badge) {
				icon.textContent = item.badge;
			}
			const label = doc.createElement('span');
			label.textContent = item.label;
			button.appendChild(icon);
			button.appendChild(label);
			slashMenu.appendChild(button);
		}
		updateActiveItem();
	}

	function updateActiveItem() {
		if (!menuState) return;
		const buttons = slashMenu.querySelectorAll('.nde-menu-item');
		buttons.forEach((button, index) => {
			const active = index === menuState.activeIndex;
			button.classList.toggle('is-active', active);
			button.setAttribute('aria-selected', active ? 'true' : 'false');
			if (active) button.scrollIntoView({ block: 'nearest' });
		});
	}

	function positionMenu() {
		if (!menuState) return;
		const hostRect = host.getBoundingClientRect();
		const menuWidth = slashMenu.offsetWidth || 240;
		const menuHeight = slashMenu.offsetHeight || 340;
		const blockRect = menuState.blockEl.getBoundingClientRect();
		let anchorLeft;
		let anchorTop;
		let anchorBottom;
		if (menuState.mode === 'slash') {
			const rect = caretLineRect();
			if (!rect) return;
			anchorLeft = menuState.slashRange && menuState.slashRange.start === 0 ? blockRect.left : rect.left;
			anchorTop = rect.top;
			anchorBottom = rect.bottom;
		} else {
			const firstLine = Math.min(blockRect.height, lineHeightOf(menuState.blockEl));
			anchorLeft = blockRect.left;
			anchorTop = blockRect.top;
			anchorBottom = blockRect.top + firstLine;
		}
		const spaceBelow = window.innerHeight - anchorBottom - 44;
		const spaceAbove = anchorTop - 48;
		let top = anchorBottom - hostRect.top + 4;
		if (menuHeight > spaceBelow && spaceAbove > spaceBelow) {
			top = Math.max(8 - hostRect.top, anchorTop - hostRect.top - menuHeight - 4);
		}
		const minLeft = 8 - hostRect.left;
		const maxLeft = window.innerWidth - hostRect.left - menuWidth - 8;
		const left = Math.min(Math.max(anchorLeft - hostRect.left, minLeft), Math.max(minLeft, maxLeft));
		slashMenu.style.left = Math.round(left) + 'px';
		slashMenu.style.top = Math.round(top) + 'px';
	}

	function openMenu(state) {
		menuState = state;
		menuState.items = groupItems(menuState.items);
		renderMenuItems();
		slashMenu.classList.add('is-open');
		gutterBtn.setAttribute('aria-expanded', state.mode === 'gutter' ? 'true' : 'false');
		positionMenu();
	}

	function closeMenu() {
		menuState = null;
		slashMenu.classList.remove('is-open');
		slashMenu.textContent = '';
		gutterBtn.setAttribute('aria-expanded', 'false');
	}

	function caretInsideCode() {
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return false;
		const node = sel.getRangeAt(0).startContainer;
		const el = node.nodeType === 1 ? node : node.parentElement;
		return Boolean(el && el.closest && el.closest('code'));
	}

	function checkSlashTrigger() {
		const saved = saveSelection(surface);
		if (!saved || !saved.collapsed) {
			if (menuState && menuState.mode === 'slash') closeMenu();
			return;
		}
		const blockEl = getEditableBlocks(surface)[saved.focus.block];
		if (!blockEl || blockEl.tagName === 'PRE' || blockEl.closest('code') || blockEl.closest('table') || caretInsideCode()) {
			if (menuState && menuState.mode === 'slash') closeMenu();
			return;
		}
		const textBeforeCaret = (blockEl.textContent || '').slice(0, saved.anchor.offset);
		const hit = parseSlashTrigger(textBeforeCaret);
		if (!hit) {
			if (menuState && menuState.mode === 'slash') closeMenu();
			return;
		}
		const items = filterDocCommands(hit.query);
		if (!items.length) {
			if (menuState && menuState.mode === 'slash') closeMenu();
			return;
		}
		openMenu({
			mode: 'slash',
			blockEl,
			slashRange: { start: hit.start, end: hit.end },
			items,
			activeIndex: 0
		});
	}

	function setCaretAt(node, offset) {
		const range = doc.createRange();
		range.setStart(node, offset);
		range.collapse(true);
		const sel = window.getSelection();
		sel.removeAllRanges();
		sel.addRange(range);
	}

	function placeCaret(el, offset) {
		if (!el || !el.isConnected) return;
		const target = Math.max(0, offset | 0);
		const index = getEditableBlocks(surface).indexOf(el);
		if (index !== -1) {
			const point = { block: index, offset: target };
			surface.focus();
			if (restoreSelection(surface, { anchor: point, focus: point, collapsed: true })) return;
		}
		surface.focus();
		const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		let remaining = target;
		let node = walker.nextNode();
		let last = null;
		while (node) {
			const length = node.data.length;
			if (remaining <= length) {
				setCaretAt(node, remaining);
				return;
			}
			remaining -= length;
			last = node;
			node = walker.nextNode();
		}
		if (last) { setCaretAt(last, last.data.length); return; }
		const range = doc.createRange();
		range.selectNodeContents(el);
		range.collapse(true);
		const sel = window.getSelection();
		sel.removeAllRanges();
		sel.addRange(range);
	}

	function commitCommand(commandId) {
		const ctx = menuState;
		if (!ctx) return;
		closeMenu();
		flushInput();
		if (history[historyIndex]) history[historyIndex].saved = saveSelection(surface);
		const res = executeDocCommand(surface, commandId, {
			blockEl: ctx.blockEl,
			slashRange: ctx.slashRange,
			doc
		});
		if (!res || !res.changed) { syncChrome(); return; }
		ensureTrailingSpace();
		if (res.focusEl) placeCaret(res.focusEl, res.caretOffset);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	// ── <pre> keyboard hygiene ────────────────────────────────────────────
	//
	// A code block has no way out by typing: Enter inserts a newline and
	// Backspace does nothing on an empty block. The escapes below are the
	// only way out, so they must work every time.

	// A code block can arrive wrapped in <nui-code> (the Markdown renderer
	// emits it that way). Breaking out has to land beside the wrapper, not
	// inside it.
	function codeBlockRoot(pre) {
		let node = pre;
		while (node.parentElement && node.parentElement.tagName === 'NUI-CODE') {
			node = node.parentElement;
		}
		return node;
	}

	function preTextBeforeCaret(pre) {
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return '';
		const range = sel.getRangeAt(0);
		if (!pre.contains(range.startContainer)) return '';
		const probe = doc.createRange();
		probe.selectNodeContents(pre);
		probe.setEnd(range.startContainer, range.startOffset);
		return probe.toString();
	}

	function breakOutOfPre(pre, trimTrailingNewline = false) {
		flushInput();
		const saved = saveSelection(surface);
		const plan = () => {
			if (trimTrailingNewline) {
				const code = pre.querySelector('code') || pre;
				const text = (code.textContent || '').replace(/\n$/, '');
				code.textContent = text;
				if (!text) code.appendChild(doc.createElement('br'));
			}
			const p = doc.createElement('p');
			p.appendChild(doc.createElement('br'));
			const root = codeBlockRoot(pre);
			root.parentNode.insertBefore(p, root.nextSibling);
			return p;
		};
		return runStructural(plan, saved);
	}

	function insertNewlineInPre(pre) {
		flushInput();
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return false;
		const range = sel.getRangeAt(0);
		if (!pre.contains(range.startContainer)) return false;
		const code = pre.querySelector('code') || pre;
		const saved = saveSelection(surface);
		if (history[historyIndex]) history[historyIndex].saved = saved;
		// Normalize <code> to a single Text node so Chrome cannot split a
		// trailing "\n" across sibling nodes and collapse the empty line.
		const startProbe = doc.createRange();
		startProbe.selectNodeContents(code);
		startProbe.setEnd(range.startContainer, range.startOffset);
		const endProbe = doc.createRange();
		endProbe.selectNodeContents(code);
		endProbe.setEnd(range.endContainer, range.endOffset);
		const full = code.textContent || '';
		const start = startProbe.toString().length;
		const end = endProbe.toString().length;
		const nextText = full.slice(0, start) + '\n' + full.slice(end);
		code.textContent = '';
		const textNode = doc.createTextNode(nextText);
		code.appendChild(textNode);
		if (nextText.endsWith('\n')) code.appendChild(doc.createElement('br'));
		setCaretAt(textNode, start + 1);
		pushHistory();
		emitChange('input');
		return true;
	}

	function handlePreKey(event) {
		const pre = currentBlock();
		if (!pre || pre.tagName !== 'PRE') return false;
		if (event.key === 'Enter') {
			event.preventDefault();
			if (event.ctrlKey || event.metaKey) return breakOutOfPre(pre);
			const before = preTextBeforeCaret(pre);
			const atEnd = before.length === (pre.textContent || '').length;
			const emptyBlock = (pre.textContent || '').trim() === '';
			// Two Enters at the end of a code block leave it and strip the
			// empty trailing newline so the fenced block stays clean.
			const emptyLine = atEnd && before.endsWith('\n');
			const doubleBreak = before.endsWith('\n\n');
			if (atEnd && emptyBlock) return breakOutOfPre(pre);
			if (emptyLine || doubleBreak) return breakOutOfPre(pre, emptyLine);
			return insertNewlineInPre(pre);
		}
		if (event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.altKey) {
			if ((pre.textContent || '').trim() !== '') return false;
			event.preventDefault();
			flushInput();
			const saved = saveSelection(surface);
			const plan = () => {
				const p = doc.createElement('p');
				p.appendChild(doc.createElement('br'));
				const root = codeBlockRoot(pre);
				root.parentNode.replaceChild(p, root);
				return p;
			};
			return runStructural(plan, saved);
		}
		return false;
	}

	// ── formatting ─────────────────────────────────────────────────────────

	function runFormat(cmd) {
		flushInput();
		const saved = saveSelection(surface) || lastSelection;
		if (!saved || saved.collapsed) return;
		if (history[historyIndex]) history[historyIndex].saved = saved;
		const result = applyFormatToSelection(surface, saved, cmd);
		if (!result.changed) return;
		pushHistory(result.saved);
		emitChange('format');
		syncChrome();
	}

	// ── history ────────────────────────────────────────────────────────────

	function snapshot(savedOverride) {
		return {
			html: snapshotHtml(),
			saved: savedOverride ?? saveSelection(surface)
		};
	}

	function pushHistory(savedOverride) {
		const entry = snapshot(savedOverride);
		history.length = historyIndex + 1;
		const current = history[historyIndex];
		if (current && current.html === entry.html) {
			current.saved = entry.saved ?? current.saved;
			return;
		}
		history.push(entry);
		if (history.length > HISTORY_LIMIT) history.shift();
		historyIndex = history.length - 1;
	}

	function flushInput() {
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		if (!pendingInput) return;
		pendingInput = false;
		ensureTrailingSpace();
		pushHistory();
		emitChange('input');
	}

	function restoreEntry(entry) {
		destroyTableEditors();
		surface.innerHTML = entry.html;
		clearVoidSelection();
		selectedCellRange = null;
		ensureTrailingSpace();
		surface.focus();
		if (entry.saved) restoreSelection(surface, entry.saved);
		lastSelection = entry.saved || null;
		syncChrome();
	}

	function undo() {
		flushInput();
		if (historyIndex <= 0) return false;
		historyIndex -= 1;
		restoreEntry(history[historyIndex]);
		emitChange('history');
		return true;
	}

	function redo() {
		flushInput();
		if (historyIndex >= history.length - 1) return false;
		historyIndex += 1;
		restoreEntry(history[historyIndex]);
		emitChange('history');
		return true;
	}

	function emitChange(type) {
		host.dispatchEvent(new CustomEvent('nui-change', {
			bubbles: true,
			detail: { type }
		}));
	}

	function onTableSelectionChange(event) {
		if (!event.target || event.target.tagName !== 'TABLE' || !surface.contains(event.target)) return;
		event.stopPropagation();
		const detail = event.detail;
		if (!detail || detail.duringGesture) return;
		const range = detail.range;
		const multiCell = Boolean(range && (range.minRow !== range.maxRow || range.minCol !== range.maxCol));
		if (multiCell && !detail.wholeTable) {
			selectedCellRange = event.target;
			syncChrome();
			return;
		}
		if (!multiCell && selectedCellRange === event.target) {
			selectedCellRange = null;
			syncChrome();
		}
		// A cell-range drag removes the browser text selection by design. Once the
		// whole grid is covered, hand the object to the document's move/delete model.
		if (detail.wholeTable && selectedVoid !== event.target) selectVoidBlock(event.target);
	}

	function onTableChange(event) {
		if (!event.target || event.target.tagName !== 'TABLE' || !surface.contains(event.target)) return;
		event.stopPropagation();
		const type = event.detail && event.detail.type;
		if (type === 'content') {
			// Cell typing already arrived as the surface's input event. The table's
			// debounce is only the flush trigger; it is not a second document change.
			flushInput();
			return;
		}
		// Structure events arrive after mutation. A pending cell edit therefore
		// groups with that operation instead of pretending a pre-mutation snapshot
		// was taken; undo remains coherent and the table is re-enhanced on restore.
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		pendingInput = false;
		ensureTrailingSpace();
		pushHistory();
		emitChange(type || 'table');
		syncChrome();
	}

	// ── input handling ─────────────────────────────────────────────────────

	function onInput() {
		// Typing is never chrome: the block bar the caret may have opened would
		// otherwise cover the line being typed.
		blockBarOpen = false;
		cleanupGhostBlockquotes();
		ensureTrailingSpace();
		pendingInput = true;
		if (inputTimer) clearTimeout(inputTimer);
		inputTimer = setTimeout(flushInput, INPUT_FLUSH_DELAY);
		checkSlashTrigger();
	}

	// ── paste ──────────────────────────────────────────────────────────────
	//
	// The clipboard is an untrusted dialect: pasting it raw would smuggle another
	// site's inline styles and — for a code block — a document where the author
	// copied characters. Everything is reduced to the Markdown the editor already
	// speaks, then re-rendered, so the result carries the editor's own markup only.

	function preAtCaret(node) {
		const el = node.nodeType === 1 ? node : node.parentElement;
		return el && el.closest ? el.closest('pre') : null;
	}

	function offsetInside(el, node, offset) {
		if (!el.contains(node)) return null;
		const probe = doc.createRange();
		probe.selectNodeContents(el);
		probe.setEnd(node, offset);
		return probe.toString().length;
	}

	// A code block holds characters, not structure: the plain text goes in verbatim,
	// with one Text node so a trailing "\n" cannot be split across siblings (the
	// same shape insertNewlineInPre keeps) and a <br> because contenteditable
	// otherwise collapses the empty last line.
	function pasteIntoPre(pre, text) {
		const code = pre.querySelector('code') || pre;
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return false;
		const range = sel.getRangeAt(0);
		if (!code.contains(range.startContainer)) return false;
		const full = code.textContent || '';
		const start = offsetInside(code, range.startContainer, range.startOffset);
		const end = offsetInside(code, range.endContainer, range.endOffset);
		if (start === null) return false;
		const nextText = full.slice(0, start) + text + full.slice(end === null ? full.length : end);
		code.textContent = '';
		const node = doc.createTextNode(nextText);
		code.appendChild(node);
		if (nextText.endsWith('\n')) code.appendChild(doc.createElement('br'));
		setCaretAt(node, start + text.length);
		return true;
	}

	// The renderer emits fenced code as <nui-code><script>; the surface stores code
	// as <pre><code>, which is what domToMarkdown and the gutter speak. Un-upgrading
	// the wrapper here also keeps the component's copy button and highlight spans
	// out of the document.
	function toEditableBlocks(container) {
		for (const wrapper of [...container.querySelectorAll('nui-code')]) {
			const script = wrapper.querySelector('script[type="example"]');
			// The renderer emits both shapes; a wrapper that already holds the block
			// only needs the component out of the way.
			if (!script) {
				const kids = [...wrapper.childNodes];
				wrapper.replaceWith(...kids);
				continue;
			}
			const lang = script.getAttribute('data-lang');
			const pre = doc.createElement('pre');
			const code = doc.createElement('code');
			if (lang) code.setAttribute('data-lang', lang);
			const raw = script.textContent.replace(/<\\\/script/gi, '</script');
			code.textContent = raw.replace(/\n$/, '');
			pre.appendChild(code);
			wrapper.replaceWith(pre);
		}
	}

	// A selection deleted in one go leaves the shells it emptied behind; an empty
	// list item or a list with no items is a block with no way out of it.
	function pruneDeletedShells() {
		for (const li of [...surface.querySelectorAll('li')].reverse()) {
			if (!hasRealContent(li)) li.remove();
		}
		for (const list of [...surface.querySelectorAll('ul,ol')].reverse()) {
			if (!list.querySelector('li')) list.remove();
		}
	}

	function blockTextLength(el) {
		let length = 0;
		for (const run of domToRuns(el)) if (!run.br) length += run.text.length;
		return length;
	}

	function placeCaretAfterBlock(el) {
		if (!el || !el.isConnected) return;
		if (el.tagName === 'HR') {
			const next = el.nextElementSibling;
			if (next && next.tagName === 'P') { placeCaret(next, 0); return; }
			const p = doc.createElement('p');
			p.appendChild(doc.createElement('br'));
			el.parentNode.insertBefore(p, el.nextSibling);
			caretToStart(p);
			return;
		}
		// A container (list, blockquote) is not a block the caret can enter: the
		// caret belongs in its last block.
		const inner = getEditableBlocks(el);
		const deepest = inner[inner.length - 1];
		if (deepest && deepest !== el) { placeCaretAfterBlock(deepest); return; }
		placeCaret(el, blockTextLength(el));
	}

	function insertNodesBefore(reference, nodes) {
		for (const node of nodes) reference.parentNode.insertBefore(node, reference);
		return nodes[nodes.length - 1] || null;
	}

	function insertNodesAfter(reference, nodes) {
		let anchor = reference;
		for (const node of nodes) {
			anchor.parentNode.insertBefore(node, anchor.nextSibling);
			anchor = node;
		}
		return anchor === reference ? null : anchor;
	}

	function insertInlineAtCaret(paragraph, range) {
		const frag = doc.createDocumentFragment();
		while (paragraph.firstChild) frag.appendChild(paragraph.firstChild);
		const anchor = frag.lastChild;
		range.insertNode(frag);
		if (!anchor) return;
		range.setStartAfter(anchor);
		range.collapse(true);
	}

	// The caret sits mid-block, so the block is split: the head stays in place, the
	// pasted blocks land between the two halves, and the tail closes the sequence.
	function splitBlockTail(blockEl, caretRange) {
		if (!blockEl.contains(caretRange.startContainer)) return null;
		const tailRange = doc.createRange();
		tailRange.selectNodeContents(blockEl);
		tailRange.setStart(caretRange.startContainer, caretRange.startOffset);
		const tail = doc.createElement('p');
		tail.appendChild(tailRange.extractContents());
		if (!hasRealContent(tail)) tail.appendChild(doc.createElement('br'));
		return tail;
	}

	function insertAtRange(range, nodes) {
		const frag = doc.createDocumentFragment();
		for (const node of nodes) frag.appendChild(node);
		const anchor = nodes[nodes.length - 1];
		range.insertNode(frag);
		return anchor;
	}

	function insertRenderedBlocks(temp, caretRange) {
		const saved = saveSelection(surface);
		const blocks = getEditableBlocks(surface);
		const blockEl = saved ? blocks[saved.focus.block] || null : null;
		const topBlock = blockEl ? topLevelBlockOf(surface, blockEl) : null;

		// One paragraph is a sentence copied out of another document: it belongs in
		// the caret's own block, marks and all, not on a line of its own.
		if (blockEl && temp.children.length === 1 && temp.firstElementChild.tagName === 'P') {
			insertInlineAtCaret(temp.firstElementChild, caretRange);
			return;
		}

		const nodes = [...temp.childNodes];
		if (!nodes.length) return;

		// A selection that swallowed whole blocks leaves the caret between blocks
		// (or with none left): the paste lands where the removal left it.
		if (!topBlock) {
			placeCaretAfterBlock(insertAtRange(caretRange, nodes));
			return;
		}

		let last = null;
		// An empty paragraph is a slot, not content: the paste takes its place.
		// Replacing this block (not its top-level ancestor) keeps a paste made
		// inside a blockquote or a list item where the caret already is.
		if (isEmptyParagraph(blockEl)) {
			for (const node of nodes) blockEl.parentNode.insertBefore(node, blockEl);
			last = nodes[nodes.length - 1];
			blockEl.remove();
		} else if (saved.focus.offset <= 0) {
			last = insertNodesBefore(topBlock, nodes);
		} else if (saved.focus.offset >= blockTextLength(blockEl)) {
			last = insertNodesAfter(topBlock, nodes);
		} else {
			const tail = splitBlockTail(blockEl, caretRange);
			last = insertNodesAfter(topBlock, nodes);
			if (tail) last.parentNode.insertBefore(tail, last.nextSibling);
		}
		placeCaretAfterBlock(last);
	}

	function onPaste(event) {
		// The table component consumes spreadsheet/TSV paste first; the document's
		// semantic HTML pipeline must not insert that same payload a second time.
		if (event.defaultPrevented) return;
		event.preventDefault();
		flushInput();
		if (history[historyIndex]) history[historyIndex].saved = saveSelection(surface);

		const data = event.clipboardData;
		const html = (data && data.getData('text/html')) || '';
		// Windows clipboards still arrive with CRLF; a code block must not inherit it.
		const plain = ((data && data.getData('text/plain')) || '').replace(/\r\n?/g, '\n');

		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return;
		const range = sel.getRangeAt(0);
		if (!surface.contains(range.commonAncestorContainer)) return;

		// Inside code the plain text is the whole payload — structure there would be
		// content, not markup — so there is nothing else to consider.
		const pre = preAtCaret(range.startContainer);
		if (pre) {
			if (pasteIntoPre(pre, plain)) {
				ensureTrailingSpace();
				pushHistory();
				emitChange('input');
				syncChrome();
			}
			return;
		}

		let md = '';
		if (html.trim()) {
			const body = new DOMParser().parseFromString(html, 'text/html').body;
			md = sanitizePastedHtmlToMarkdown(body);
			if (!md.trim() && plain.trim()) md = plain;
		} else {
			md = plain;
		}
		if (!md.trim()) { syncChrome(); return; }

		const temp = doc.createElement('div');
		temp.innerHTML = markdownToHtml(md, { frontmatter: 'strip' });
		toEditableBlocks(temp);
		if (!temp.firstChild) { syncChrome(); return; }

		range.deleteContents();
		pruneDeletedShells();
		insertRenderedBlocks(temp, range);
		cleanupGhostBlockquotes();
		ensureTrailingSpace();
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	// Copy needs no interception: the surface holds the semantic elements
	// (<strong>, <em>, <del>, <code>, <a>, lists, headings), so the browser's own
	// text/html payload is already clean. A cut lands after this event, so only the
	// pre-cut snapshot is taken here — the following `input` event runs
	// cleanupGhostBlockquotes() and ensureTrailingSpace() on the result.
	function onCut() {
		flushInput();
		if (history[historyIndex]) history[historyIndex].saved = saveSelection(surface);
	}

	// ── structural escapes ─────────────────────────────────────────────────
	//
	// Backspace and Enter must never leave the caret inside a blockquote, a
	// heading or an empty list item: none of those has a way out by typing.

	function hasRealContent(el) {
		if ((el.textContent || '').trim() !== '') return true;
		for (const node of el.querySelectorAll('*')) {
			if (node.tagName === 'BR') continue;
			if ((node.textContent || '').trim() !== '') return true;
		}
		return false;
	}

	function isBlankBlock(el) {
		if (!el) return false;
		if ((el.textContent || '').trim() !== '') return false;
		for (const child of el.children) {
			if (child.tagName !== 'BR' && child.tagName !== 'P') return false;
		}
		return true;
	}

	function isGhostBlockquote(bq) {
		if ((bq.textContent || '').trim() !== '') return false;
		for (const child of bq.querySelectorAll('*')) {
			if (child.tagName === 'BR') continue;
			if (child.tagName !== 'P') return false;
		}
		return true;
	}

	// Replaces `container` with the siblings before `child` and after it, holding
	// `replacement` between them. Empty shells are dropped, so a blockquote whose
	// only child is lifted lands as the plain block the caret now sits in.
	function splitContainer(container, child, replacement) {
		const before = container.cloneNode(false);
		const after = container.cloneNode(false);
		let node = container.firstChild;
		while (node && node !== child) {
			const next = node.nextSibling;
			before.appendChild(node);
			node = next;
		}
		node = child.nextSibling;
		while (node) {
			const next = node.nextSibling;
			after.appendChild(node);
			node = next;
		}
		container.removeChild(child);
		const fragment = doc.createDocumentFragment();
		if (hasRealContent(before)) fragment.appendChild(before);
		fragment.appendChild(replacement);
		if (hasRealContent(after)) fragment.appendChild(after);
		container.parentNode.replaceChild(fragment, container);
	}

	function insertAfterNode(node, reference) {
		reference.parentNode.insertBefore(node, reference.nextSibling);
	}

	// The block index comes from the same mapping the history uses, so a restored
	// caret lands where the snapshot says it should.
	function caretToStart(el) {
		if (!el || !el.isConnected) return;
		const blocks = getEditableBlocks(surface);
		const index = blocks.indexOf(el);
		if (index !== -1) {
			const point = { block: index, offset: 0 };
			surface.focus();
			if (restoreSelection(surface, { anchor: point, focus: point, collapsed: true })) return;
		}
		const range = doc.createRange();
		range.setStart(el, 0);
		range.collapse(true);
		const sel = window.getSelection();
		if (!sel) return;
		sel.removeAllRanges();
		sel.addRange(range);
	}

	// The caret must already be placed when the snapshot is taken, otherwise
	// Ctrl+Z restores the mutated block instead of the pre-change one.
	function runStructural(plan, saved) {
		if (!plan) return false;
		if (history[historyIndex]) history[historyIndex].saved = saved;
		const target = plan();
		ensureTrailingSpace();
		caretToStart(target);
		pushHistory();
		emitChange('input');
		return true;
	}

	function planBlockquoteEscape(block) {
		const bq = block.tagName === 'BLOCKQUOTE' ? block : block.closest('blockquote');
		if (!bq || !bq.parentNode || !surface.contains(bq)) return null;
		if (block.tagName === 'P' && block.parentElement === bq) {
			return () => {
				splitContainer(bq, block, block);
				return block;
			};
		}
		if (block === bq) {
			return () => {
				const p = doc.createElement('p');
				while (bq.firstChild) p.appendChild(bq.firstChild);
				bq.parentNode.replaceChild(p, bq);
				return p;
			};
		}
		return null;
	}

	function planHeadingEscape(block) {
		if (!HEADING_TAGS.has(block.tagName)) return null;
		return () => {
			const p = doc.createElement('p');
			while (block.firstChild) p.appendChild(block.firstChild);
			block.parentNode.replaceChild(p, block);
			return p;
		};
	}

	function planEmptyListItemEscape(block) {
		if (block.tagName !== 'LI') return null;
		if ((block.textContent || '').trim() !== '') return null;
		for (const child of block.children) if (LIST_TAGS.has(child.tagName)) return null;
		const list = block.parentElement;
		if (!list) return null;
		const parentItem = list.parentElement && list.parentElement.tagName === 'LI' ? list.parentElement : null;
		if (parentItem) {
			return () => {
				list.removeChild(block);
				if (!list.children.length) list.remove();
				if (!block.firstChild) block.appendChild(doc.createElement('br'));
				insertAfterNode(block, parentItem);
				return block;
			};
		}
		return () => {
			const p = doc.createElement('p');
			p.appendChild(doc.createElement('br'));
			const originalStart = Number(list.getAttribute('start') || '1') || 1;
			const removedIndex = [...list.children].indexOf(block);
			const following = block.nextSibling;
			list.removeChild(block);
			let tail = null;
			if (following) {
				tail = list.cloneNode(false);
				if (list.tagName === 'OL') tail.setAttribute('start', String(originalStart + removedIndex + 1));
				let node = following;
				while (node) {
					const next = node.nextSibling;
					tail.appendChild(node);
					node = next;
				}
			}
			if (list.children.length) {
				insertAfterNode(p, list);
			} else {
				list.parentNode.insertBefore(p, list);
				list.remove();
			}
			if (tail) insertAfterNode(tail, p);
			return p;
		};
	}

	function handleStructuralBackspace() {
		const probe = saveSelection(surface);
		if (!probe || !probe.collapsed || probe.focus.offset !== 0) return false;
		const blocks = getEditableBlocks(surface);
		const block = blocks[probe.focus.block];
		if (!block) return false;
		// An object block is invisible to text merging: Backspace at the head of
		// the following block selects it instead of silently doing nothing.
		const top = topLevelOf(block);
		if (top && top.tagName === 'TABLE' && getEditableBlocks(top)[0] !== block) return false;
		const prevEl = top && top.previousElementSibling;
		if (isObjectBlock(prevEl)) {
			selectVoidBlock(prevEl);
			return true;
		}
		flushInput();
		const saved = saveSelection(surface) || probe;
		const plan = planBlockquoteEscape(block) ||
			planHeadingEscape(block) ||
			planEmptyListItemEscape(block);
		return runStructural(plan, saved);
	}

	function handleStructuralDelete() {
		const probe = saveSelection(surface);
		if (!probe || !probe.collapsed) return false;
		const block = getEditableBlocks(surface)[probe.focus.block];
		if (!block) return false;
		if (probe.focus.offset !== blockTextLength(block)) return false;
		const top = topLevelOf(block);
		if (top && top.tagName === 'TABLE') {
			const cells = getEditableBlocks(top);
			if (cells[cells.length - 1] !== block) return false;
		}
		const nextEl = top && top.nextElementSibling;
		if (!isObjectBlock(nextEl)) return false;
		selectVoidBlock(nextEl);
		return true;
	}

	function handleBlockquoteEnter() {
		const probe = saveSelection(surface);
		if (!probe || !probe.collapsed) return false;
		const block = getEditableBlocks(surface)[probe.focus.block];
		if (!block) return false;
		const bq = block.tagName === 'BLOCKQUOTE' ? block : block.closest('blockquote');
		if (!bq || !surface.contains(bq)) return false;
		if (block.tagName !== 'BLOCKQUOTE' && block.tagName !== 'P') return false;
		flushInput();
		const saved = saveSelection(surface) || probe;
		const plan = () => {
			if (isBlankBlock(block)) {
				const p = doc.createElement('p');
				p.appendChild(doc.createElement('br'));
				if (block === bq) bq.parentNode.replaceChild(p, bq);
				else splitContainer(bq, block, p);
				return p;
			}

			// Chromium splits a contenteditable blockquote at the container boundary.
			// Convert inline-only quotes to a paragraph first, then split THAT paragraph
			// and keep both halves inside the quote. Inline marks survive extraction.
			let paragraph = block;
			if (block === bq) {
				paragraph = doc.createElement('p');
				while (bq.firstChild) paragraph.appendChild(bq.firstChild);
				bq.appendChild(paragraph);
				// Re-map the logical caret after re-parenting: a range anchored on the
				// old blockquote element otherwise falls outside the new paragraph.
				placeCaret(paragraph, probe.focus.offset);
			}
			const sel = window.getSelection();
			const caretRange = sel.getRangeAt(0).cloneRange();
			const tail = splitBlockTail(paragraph, caretRange);
			if (!hasRealContent(paragraph)) paragraph.appendChild(doc.createElement('br'));
			bq.insertBefore(tail, paragraph.nextSibling);
			return tail;
		};
		return runStructural(plan, saved);
	}

	// Backspace or Delete over a selection can leave a shell with nothing in it;
	// a blockquote in that state is a trap with no visible caret position.
	function cleanupGhostBlockquotes() {
		const ghosts = [...surface.querySelectorAll('blockquote')].filter(isGhostBlockquote);
		if (!ghosts.length) return;
		const sel = window.getSelection();
		const caretNode = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
		let restore = null;
		for (const bq of ghosts) {
			const p = doc.createElement('p');
			p.appendChild(doc.createElement('br'));
			const holdsCaret = Boolean(caretNode) && (bq === caretNode || bq.contains(caretNode));
			bq.parentNode.replaceChild(p, bq);
			if (holdsCaret) restore = p;
		}
		if (restore) caretToStart(restore);
	}

	function onSurfaceKeyDownCapture(event) {
		if (event.key !== 'Tab' || !tabEscapeArmed || event.ctrlKey || event.metaKey || event.altKey) return;
		const block = currentBlock();
		if (!block || (block.tagName !== 'TD' && block.tagName !== 'TH')) return;
		// The table walks/appends cells, and its chrome is focusable too. Escape
		// therefore moves focus beyond the WHOLE host, not merely past the cell.
		tabEscapeArmed = false;
		event.preventDefault();
		event.stopPropagation();
		const focusable = [...doc.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])')]
			.filter(el => !host.contains(el) && el.getClientRects().length);
		const relation = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
		const candidates = focusable.filter(el => host.compareDocumentPosition(el) & relation);
		const target = event.shiftKey ? candidates[candidates.length - 1] : candidates[0];
		if (target) target.focus();
		else if (doc.activeElement && typeof doc.activeElement.blur === 'function') doc.activeElement.blur();
	}

	function onKeyDown(event) {
		const mod = event.ctrlKey || event.metaKey;
		const key = (event.key || '').toLowerCase();

		if (event.key !== 'Escape' && event.key !== 'Tab') tabEscapeArmed = false;

		if (selectedVoid && handleVoidKey(event)) return;

		if (menuState) {
			const count = menuState.items.length;
			if (event.key === 'ArrowDown') {
				event.preventDefault();
				menuState.activeIndex = count ? (menuState.activeIndex + 1) % count : 0;
				updateActiveItem();
				return;
			}
			if (event.key === 'ArrowUp') {
				event.preventDefault();
				menuState.activeIndex = count ? (menuState.activeIndex - 1 + count) % count : 0;
				updateActiveItem();
				return;
			}
			if (event.key === 'Enter' || event.key === 'Tab') {
				event.preventDefault();
				const item = menuState.items[menuState.activeIndex];
				if (item) commitCommand(item.id);
				return;
			}
			if (event.key === 'Escape') {
				event.preventDefault();
				closeMenu();
				syncChrome();
				return;
			}
		}

		// Tab is claimed only where a list item is the caret's block: on a
		// paragraph or heading it must keep its native focus behaviour.
		if (event.key === 'Tab' && !mod && !event.altKey) {
			const block = currentBlock();
			if (block && block.tagName === 'LI') {
				if (tabEscapeArmed) { tabEscapeArmed = false; return; }
				event.preventDefault();
				flushInput();
				const saved = saveSelection(surface);
				const prevOffset = saved && saved.collapsed ? saved.focus.offset : 0;
				if (history[historyIndex]) history[historyIndex].saved = saved;
				const res = event.shiftKey ? outdentListItem(block, doc) : indentListItem(block, doc);
				if (res.changed) {
					ensureTrailingSpace();
					placeCaret(res.focusEl, prevOffset);
					pushHistory();
					emitChange('input');
					syncChrome();
				}
				return;
			}
		}

		if (mod && !event.shiftKey && !event.altKey && key === 'b') {
			event.preventDefault(); runFormat('strong'); return;
		}
		if (mod && !event.shiftKey && !event.altKey && key === 'i') {
			event.preventDefault(); runFormat('em'); return;
		}
		if ((mod && event.shiftKey && key === 'x') || (event.altKey && event.shiftKey && event.key === '5')) {
			event.preventDefault(); runFormat('del'); return;
		}
		if (mod && !event.shiftKey && !event.altKey && key === 'e') {
			event.preventDefault(); runFormat('code'); return;
		}
		if (mod && !event.shiftKey && !event.altKey && key === 'k') {
			event.preventDefault(); openLinkBar(); return;
		}
		if (mod && !event.shiftKey && !event.altKey && event.key === '\\') {
			event.preventDefault(); runFormat('clear'); return;
		}
		if (mod && event.shiftKey && key === 'z') {
			event.preventDefault(); redo(); return;
		}
		if (mod && !event.shiftKey && key === 'y') {
			event.preventDefault(); redo(); return;
		}
		if (mod && !event.shiftKey && key === 'z') {
			event.preventDefault(); undo(); return;
		}
		if (event.key === 'Escape') {
			if (toolbar.dataset.mode === 'link') { closeLinkBar(true); return; }
			blockBarOpen = false;
			gutterBtn.setAttribute('aria-expanded', 'false');
			const toolbarWasOpen = toolbar.open;
			hideToolbar();
			// With nothing open to dismiss, Escape arms a one-shot Tab: Tab is
			// otherwise taken by list indenting, and a keyboard user needs a stated
			// way out (WCAG 2.1.2).
			if (!toolbarWasOpen) {
				const block = currentBlock();
				if (block && (block.tagName === 'LI' || block.tagName === 'TD' || block.tagName === 'TH')) tabEscapeArmed = true;
			}
		}
		if (!mod && !event.altKey && event.key === 'Backspace') {
			if (handlePreKey(event)) return;
			if (handleStructuralBackspace()) event.preventDefault();
			return;
		}
		if (!mod && !event.altKey && event.key === 'Delete') {
			if (handleStructuralDelete()) event.preventDefault();
			return;
		}
		if (!event.shiftKey && !event.altKey && event.key === 'Enter') {
			if (handlePreKey(event)) return;
			if (!mod && handleBlockquoteEnter()) event.preventDefault();
		}
	}

	function onLinkKeyDown(event) {
		if (event.key === 'Enter') {
			event.preventDefault();
			commitLink();
			return;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			closeLinkBar(true);
		}
	}

	function onLinkInput() {
		linkInput.setCustomValidity('');
	}

	// ── wiring ─────────────────────────────────────────────────────────────

	function onPointerDown(event) {
		const voidBlock = voidBlockFromEvent(event);
		if (voidBlock) {
			// Cancelling the default keeps the browser from placing a caret (and
			// from starting a text drag) in a block that holds no text.
			event.preventDefault();
			isPointerDown = false;
			tabEscapeArmed = false;
			hideToolbar();
			selectVoidBlock(voidBlock);
			return;
		}
		if (selectedVoid) clearVoidSelection();
		isPointerDown = true;
		tabEscapeArmed = false;
		hideToolbar();
		hideBandHandles();
	}

	// Leaving the editor through a control inside the chrome (link field, code
	// language, a toolbar button) keeps the selection; leaving it anywhere else
	// tears the chrome down.
	function onSurfaceBlur(event) {
		tabEscapeArmed = false;
		const related = event && event.relatedTarget;
		if (related && chrome.contains(related)) return;
		syncChrome();
	}

	function onSurfaceFocus() {
		syncChrome();
	}

	function editableBlockBeside(table, direction) {
		let before = null;
		for (const block of getEditableBlocks(surface)) {
			if (table.contains(block)) continue;
			const relation = block.compareDocumentPosition(table);
			if (direction < 0 && relation & Node.DOCUMENT_POSITION_FOLLOWING) before = block;
			if (direction > 0 && relation & Node.DOCUMENT_POSITION_PRECEDING) return block;
		}
		return direction < 0 ? before : null;
	}

	function onSurfaceClick(event) {
		if (event.target !== surface) return;
		const sel = window.getSelection();
		if (sel && !sel.isCollapsed) return;
		for (const table of surface.querySelectorAll(':scope > table')) {
			const rect = table.getBoundingClientRect();
			const marginTop = parseFloat(getComputedStyle(table).marginTop) || 0;
			const marginBottom = parseFloat(getComputedStyle(table).marginBottom) || 0;
			const direction = event.clientY < rect.top && event.clientY >= rect.top - marginTop ? -1 :
				event.clientY > rect.bottom && event.clientY <= rect.bottom + marginBottom ? 1 : 0;
			if (!direction) continue;
			const target = editableBlockBeside(table, direction);
			if (!target) return;
			placeCaret(target, direction < 0 ? blockTextLength(target) : 0);
			syncChrome();
			return;
		}
	}

	function onPointerUp() {
		isPointerDown = false;
		syncChrome();
	}

	function onViewportChange() {
		syncChrome();
		if (menuState) positionMenu();
	}

	// Keeping the surface selection alive across a toolbar interaction is the
	// whole reason the toolbar works: a click that blurs the surface collapses
	// the selection, and there would be nothing left to format.
	//
	// The default action is cancelled on mousedown, NOT on pointerdown:
	// cancelling pointerdown also suppresses the compatibility mouse events,
	// which means the click never arrives and the button does nothing.
	function keepSelection(event) {
		const target = event.target;
		if (target && target.closest && target.closest('.nct-btn')) event.preventDefault();
	}

	// The selection is captured on pointerdown because that is the last moment
	// it is guaranteed to still be live inside the surface.
	function captureSelection(event) {
		const target = event.target;
		if (!target || !target.closest || !target.closest('.nct-btn')) return;
		const saved = saveSelection(surface);
		if (saved && !saved.collapsed) lastSelection = saved;
	}

	function onToolbarClick(event) {
		const target = event.target;
		if (!target || !target.closest) return;

		const linkAction = target.closest('[data-link-action]');
		if (linkAction) {
			const action = linkAction.getAttribute('data-link-action');
			if (action === 'apply') commitLink();
			else if (action === 'cancel') closeLinkBar(true);
			return;
		}

		const blockButton = target.closest('[data-block-cmd]');
		if (blockButton) {
			runBlockCommand(blockButton.getAttribute('data-block-cmd'));
			return;
		}

		const button = target.closest('.nct-btn');
		if (!button) return;
		const cmd = button.getAttribute('data-cmd');
		if (!cmd) return;
		if (cmd === 'link') { openLinkBar(); return; }
		runFormat(cmd);
	}

	// The gutter button and the menu are chrome: a mousedown on them must not
	// move the caret out of the surface, or the command would lose its target.
	function keepCaret(event) {
		event.preventDefault();
	}

	function onGutterClick() {
		if (gutterBtn.dataset.kind === 'block') {
			blockBarOpen = !blockBarOpen;
			blockBarBlockEl = blockBarOpen ? gutterBlock : null;
			syncChrome();
			return;
		}
		if (menuState && menuState.mode === 'gutter') {
			closeMenu();
			syncChrome();
			return;
		}
		const blockEl = gutterBlock;
		if (!blockEl) return;
		const items = filterDocCommands('');
		if (!items.length) return;
		// A zero-width range keeps the caret where it was: the command
		// transforms the block in place, and the caret has to survive it.
		const saved = saveSelection(surface);
		const caretOffset = saved && saved.collapsed ? saved.focus.offset : 0;
		openMenu({
			mode: 'gutter',
			blockEl,
			slashRange: { start: caretOffset, end: caretOffset },
			items,
			activeIndex: 0
		});
	}

	function onMenuMove(event) {
		if (!menuState) return;
		const target = event.target;
		if (!target || !target.closest) return;
		const button = target.closest('.nde-menu-item');
		if (!button) return;
		const buttons = slashMenu.querySelectorAll('.nde-menu-item');
		const index = [...buttons].indexOf(button);
		if (index === -1 || index === menuState.activeIndex) return;
		menuState.activeIndex = index;
		updateActiveItem();
	}

	function onMenuClick(event) {
		const target = event.target;
		if (!target || !target.closest) return;
		const button = target.closest('.nde-menu-item');
		if (!button) return;
		const id = button.getAttribute('data-cmd-id');
		if (id) commitCommand(id);
	}

	surface.addEventListener('input', onInput);
	surface.addEventListener('keydown', onSurfaceKeyDownCapture, true);
	surface.addEventListener('keydown', onKeyDown);
	surface.addEventListener('nui-selection-change', onTableSelectionChange);
	surface.addEventListener('nui-change', onTableChange);
	surface.addEventListener('paste', onPaste);
	surface.addEventListener('cut', onCut);
	surface.addEventListener('pointerdown', onPointerDown);
	surface.addEventListener('click', onSurfaceClick);
	surface.addEventListener('blur', onSurfaceBlur);
	surface.addEventListener('focus', onSurfaceFocus);

	linkInput.addEventListener('keydown', onLinkKeyDown);
	linkInput.addEventListener('input', onLinkInput);

	langInput.addEventListener('keydown', onLangKeyDown);
	langInput.addEventListener('blur', onLangBlur);

	toolbar.addEventListener('pointerdown', captureSelection);
	toolbar.addEventListener('mousedown', keepSelection);
	toolbar.addEventListener('click', onToolbarClick);

	blockGrip.addEventListener('pointerdown', onGripPointerDown);
	blockDel.addEventListener('mousedown', keepCaret);
	blockDel.addEventListener('click', deleteBandTarget);

	gutterBtn.addEventListener('mousedown', keepCaret);
	gutterBtn.addEventListener('click', onGutterClick);

	slashMenu.addEventListener('mousedown', keepCaret);
	slashMenu.addEventListener('mousemove', onMenuMove);
	slashMenu.addEventListener('click', onMenuClick);

	function onDocPointerDown(event) {
		if (toolbar.dataset.mode === 'link' && !toolbar.contains(event.target)) {
			closeLinkBar(false);
		}
		if (menuState && !slashMenu.contains(event.target) && !gutterBtn.contains(event.target)) {
			closeMenu();
		}
		// A pointer landing anywhere outside the bar chrome dismisses the block
		// bar; inside the bar it must survive, or a second control could not be
		// clicked without reopening.
		if (blockBarOpen && !toolbar.contains(event.target) && !gutterBtn.contains(event.target)) {
			blockBarOpen = false;
			syncChrome();
		}
	}

	document.addEventListener('selectionchange', onSelectionChange);
	document.addEventListener('pointerdown', onDocPointerDown);
	document.addEventListener('pointerup', onPointerUp);
	document.addEventListener('pointercancel', onPointerUp);
	window.addEventListener('resize', onViewportChange);
	window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });

	const resizeObserver = typeof window.ResizeObserver === 'function'
		? new window.ResizeObserver(onViewportChange)
		: null;
	if (resizeObserver) resizeObserver.observe(host);

	ensureTrailingSpace();
	history = [{ html: snapshotHtml(), saved: null }];
	historyIndex = 0;

	// ── public surface ─────────────────────────────────────────────────────

	function load(markdown) {
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		pendingInput = false;
		closeLinkBar(false);
		closeMenu();
		destroyTableEditors();
		surface.innerHTML = markdownToHtml(markdown || '', { frontmatter: 'strip' });
		ensureTrailingSpace();
		history = [{ html: snapshotHtml(), saved: null }];
		historyIndex = 0;
		lastSelection = null;
		currentExtent = { kind: 'none' };
		blockBarOpen = false;
		blockBarBlockEl = null;
		clearVoidSelection();
		selectedCellRange = null;
		hideToolbar();
		hideGutter();
		hideBandHandles();
		syncChrome();
	}

	function serialize() {
		flushInput();
		return domToMarkdown(surface);
	}

	function destroy() {
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		pendingInput = false;
		if (resizeObserver) resizeObserver.disconnect();

		surface.removeEventListener('input', onInput);
		surface.removeEventListener('keydown', onSurfaceKeyDownCapture, true);
		surface.removeEventListener('keydown', onKeyDown);
		surface.removeEventListener('nui-selection-change', onTableSelectionChange);
		surface.removeEventListener('nui-change', onTableChange);
		surface.removeEventListener('paste', onPaste);
		surface.removeEventListener('cut', onCut);
		surface.removeEventListener('pointerdown', onPointerDown);
		surface.removeEventListener('click', onSurfaceClick);
		surface.removeEventListener('blur', onSurfaceBlur);
		surface.removeEventListener('focus', onSurfaceFocus);

		linkInput.removeEventListener('keydown', onLinkKeyDown);
		linkInput.removeEventListener('input', onLinkInput);

		langInput.removeEventListener('keydown', onLangKeyDown);
		langInput.removeEventListener('blur', onLangBlur);

		toolbar.removeEventListener('pointerdown', captureSelection);
		toolbar.removeEventListener('mousedown', keepSelection);
		toolbar.removeEventListener('click', onToolbarClick);

		blockGrip.removeEventListener('pointerdown', onGripPointerDown);
		blockDel.removeEventListener('mousedown', keepCaret);
		blockDel.removeEventListener('click', deleteBandTarget);

		gutterBtn.removeEventListener('mousedown', keepCaret);
		gutterBtn.removeEventListener('click', onGutterClick);

		slashMenu.removeEventListener('mousedown', keepCaret);
		slashMenu.removeEventListener('mousemove', onMenuMove);
		slashMenu.removeEventListener('click', onMenuClick);

		// An in-flight drag outlives its own listeners otherwise.
		document.removeEventListener('pointermove', onDragMove, true);
		document.removeEventListener('pointerup', onDragEnd, true);
		document.removeEventListener('pointercancel', onDragEnd, true);
		dragState = null;

		closeMenu();
		hideGutter();
		hideBandHandles();
		clearVoidSelection();
		destroyTableEditors();

		document.removeEventListener('selectionchange', onSelectionChange);
		document.removeEventListener('pointerdown', onDocPointerDown);
		document.removeEventListener('pointerup', onPointerUp);
		document.removeEventListener('pointercancel', onPointerUp);
		window.removeEventListener('resize', onViewportChange);
		window.removeEventListener('scroll', onViewportChange, true);

		surface.remove();
		chrome.remove();
	}

	return { load, serialize, undo, redo, destroy };
}

function makeButton(doc, cmd, icon, label) {
	return makeContextButton(doc, {
		icon, label, pressed: false, attrs: { 'data-cmd': cmd }
	});
}

function makeActionButton(doc, action, label, icon) {
	return makeContextButton(doc, {
		icon, label, attrs: { 'data-link-action': action }
	});
}

function makeSeparator(doc) {
	return makeContextSeparator(doc);
}

class NuiDocEditor extends HTMLElement {
	constructor() {
		super();
		this._editor = null;
	}

	connectedCallback() {
		if (this._editor) return;
		// The Markdown source may live in a script child; it has to be read
		// before the editor takes over the host's content.
		const source = this.querySelector('script[type="text/markdown"]');
		const markdown = source ? source.textContent : null;
		this._editor = setupDocEditor(this);
		if (markdown !== null) this._editor.load(markdown);
	}

	disconnectedCallback() {
		if (this._editor) {
			this._editor.destroy();
			this._editor = null;
		}
	}

	load(markdown) {
		if (this._editor) this._editor.load(markdown);
	}

	serialize() {
		return this._editor ? this._editor.serialize() : '';
	}

	undo() {
		return this._editor ? this._editor.undo() : false;
	}

	redo() {
		return this._editor ? this._editor.redo() : false;
	}

	destroy() {
		if (this._editor) {
			this._editor.destroy();
			this._editor = null;
		}
	}
}

if (!customElements.get('nui-doc-editor')) {
	customElements.define('nui-doc-editor', NuiDocEditor);
}

export { NuiDocEditor, setupDocEditor };
export default setupDocEditor;
