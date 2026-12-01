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
	createSourceContext,
	serializeDocumentDetailed,
	nearestScope,
	nearestTopBlock,
	commandAllowed,
	canInsert,
	classifyElement
} from './nui-doc-layout.js';
import {
	saveSelection,
	restoreSelection,
	querySelectionState,
	applyFormatToSelection,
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
	setCodeLanguage,
	ensureLayoutSurface
} from './nui-doc-commands.js';

const HISTORY_LIMIT = 100;
const INPUT_FLUSH_DELAY = 300;
// Spatially honest click zones: Select (pink), Add (cyan), and container top rims
// all share ONE uniform height per density across the entire document.
const DENSITY_SPECS = {
	compact: { label: 'Compact', selectH: 10, insertH: 10 },
	cozy: { label: 'Cozy', selectH: 16, insertH: 16 },
	touch: { label: 'Touch', selectH: 24, insertH: 24 }
};
const UNSAFE_URL = /^\s*(javascript|vbscript|data):/i;
const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const LIST_TAGS = new Set(['UL', 'OL']);

const SEC_FAMILIES = new Set(['', 'cover', 'band']);
const SEC_MODELED = new Set(['cover', 'band', 'bleed', 'inverted', 'square', 'banner', 'strip']);

const CARD_PRESETS = [
	{ value: 'card', label: 'Plain Card' },
	{ value: 'card:note', label: 'Note' },
	{ value: 'card:warning', label: 'Warning' },
	{ value: 'card:good', label: 'Good' },
	{ value: 'card:danger', label: 'Danger' },
	{ value: 'card:stat', label: 'Stat' },
	{ value: 'card:quote', label: 'Quote' }
];

const TABLE_PRESETS = [
	{ value: '', label: 'Default Grid' },
	{ value: 'table:clean', label: 'Clean' },
	{ value: 'table:clean:fit', label: 'Clean + Data-fit' },
	{ value: 'table:specs', label: 'Spec Sheet' }
];

const PROFILE_SPECS = [
	{ id: 'web', label: 'Web', icon: 'wysiwyg' },
	{ id: 'print', label: 'Print', icon: 'print' },
	{ id: 'slides', label: 'Slides', icon: 'smart_display' }
];

const TEXT_LEVELS = [
	{ cmd: 'p', label: 'P', title: 'Paragraph' },
	{ cmd: 'h1', label: 'H1', title: 'Heading 1' },
	{ cmd: 'h2', label: 'H2', title: 'Heading 2' },
	{ cmd: 'h3', label: 'H3', title: 'Heading 3' }
];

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

	const zonesLayer = doc.createElement('div');
	zonesLayer.className = 'nde-zones';
	zonesLayer.setAttribute('contenteditable', 'false');
	zonesLayer.setAttribute('data-nde-chrome', '');
	chrome.appendChild(zonesLayer);

	const activeFrameTag = doc.createElement('div');
	activeFrameTag.className = 'nde-frame-tag is-active';
	activeFrameTag.setAttribute('aria-hidden', 'true');
	const hoverFrameTag = doc.createElement('div');
	hoverFrameTag.className = 'nde-frame-tag is-hover';
	hoverFrameTag.setAttribute('aria-hidden', 'true');
	chrome.appendChild(activeFrameTag);
	chrome.appendChild(hoverFrameTag);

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

	const sourceEditor = doc.createElement('textarea');
	sourceEditor.className = 'nde-source-editor';
	sourceEditor.setAttribute('aria-label', 'Markdown source');
	sourceEditor.setAttribute('spellcheck', 'false');
	sourceEditor.hidden = true;

	const structureBar = doc.createElement('div');
	structureBar.className = 'nde-structure-bar';
	structureBar.setAttribute('role', 'toolbar');
	structureBar.setAttribute('aria-label', 'Block properties');
	structureBar.setAttribute('contenteditable', 'false');
	structureBar.setAttribute('data-nde-chrome', '');

	const barRowTop = doc.createElement('div');
	barRowTop.className = 'nde-bar-row-top';
	const barRowOpts = doc.createElement('div');
	barRowOpts.className = 'nde-bar-row-opts';
	structureBar.appendChild(barRowTop);
	structureBar.appendChild(barRowOpts);

	const barCrumb = doc.createElement('div');
	barCrumb.className = 'nde-bar-crumb';
	barCrumb.setAttribute('role', 'navigation');
	barCrumb.setAttribute('aria-label', 'Block hierarchy');
	barRowTop.appendChild(barCrumb);

	const barHint = doc.createElement('span');
	barHint.className = 'nde-bar-hint';
	barHint.textContent = 'Select a block or hover its top edge to inspect options';
	barRowOpts.appendChild(barHint);

	const barOptions = doc.createElement('div');
	barOptions.className = 'nde-bar-options';
	barOptions.hidden = true;
	barRowOpts.appendChild(barOptions);

	// Section options: label input + Band / Bleed / Inverted toggles (or a
	// read-only badge when the section carries an unmodeled profile preset).
	const secLabelWrap = doc.createElement('nui-input');
	secLabelWrap.setAttribute('size', 'small');
	secLabelWrap.className = 'nde-label-input';
	const secLabelInput = doc.createElement('input');
	secLabelInput.type = 'text';
	secLabelInput.placeholder = 'Section label';
	secLabelInput.setAttribute('aria-label', 'Section label');
	secLabelWrap.appendChild(secLabelInput);

	function makeBarToggle(optName, iconName, labelText, titleText) {
		const btn = doc.createElement('button');
		btn.type = 'button';
		btn.className = 'nde-opt-btn';
		btn.setAttribute('data-sec-opt', optName);
		btn.setAttribute('aria-pressed', 'false');
		btn.setAttribute('title', titleText || labelText);
		const icon = doc.createElement('nui-icon');
		icon.setAttribute('name', iconName);
		const text = doc.createElement('span');
		text.textContent = labelText;
		btn.appendChild(icon);
		btn.appendChild(text);
		return btn;
	}

	const secBandBtn = makeBarToggle('band', 'palette', 'Band', 'Colored band background');
	const secBleedBtn = makeBarToggle('bleed', 'open_in_full', 'Bleed', 'Edge-to-edge band');
	const secInvBtn = makeBarToggle('inverted', 'invert_colors', 'Inverted', 'High-contrast inverted band');
	const secPresetTag = doc.createElement('span');
	secPresetTag.className = 'nde-opt-tag';
	secPresetTag.hidden = true;

	// Card style picker (<nui-select size="small"> wrapping a real <select>).
	const cardSelectWrap = doc.createElement('nui-select');
	cardSelectWrap.setAttribute('size', 'small');
	const cardSelect = doc.createElement('select');
	cardSelect.setAttribute('aria-label', 'Card style');
	for (const item of CARD_PRESETS) {
		const option = doc.createElement('option');
		option.value = item.value;
		option.textContent = item.label;
		cardSelect.appendChild(option);
	}
	cardSelectWrap.appendChild(cardSelect);

	// Table style picker (<nui-select size="small"> wrapping a real <select>).
	const tableSelectWrap = doc.createElement('nui-select');
	tableSelectWrap.setAttribute('size', 'small');
	const tableSelect = doc.createElement('select');
	tableSelect.setAttribute('aria-label', 'Table style');
	for (const item of TABLE_PRESETS) {
		const option = doc.createElement('option');
		option.value = item.value;
		option.textContent = item.label;
		tableSelect.appendChild(option);
	}
	tableSelectWrap.appendChild(tableSelect);

	// Paragraph / Heading level segmented control.
	const textLevelSeg = doc.createElement('div');
	textLevelSeg.className = 'nde-seg';
	textLevelSeg.setAttribute('role', 'group');
	textLevelSeg.setAttribute('aria-label', 'Text style');
	const textLevelButtons = new Map();
	for (const spec of TEXT_LEVELS) {
		const btn = doc.createElement('button');
		btn.type = 'button';
		btn.className = 'nde-seg-btn';
		btn.setAttribute('data-bar-text-cmd', spec.cmd);
		btn.setAttribute('title', spec.title);
		btn.setAttribute('aria-label', spec.title);
		btn.setAttribute('aria-pressed', 'false');
		btn.textContent = spec.label;
		textLevelButtons.set(spec.cmd, btn);
		textLevelSeg.appendChild(btn);
	}

	// Code language input in the bar.
	const barLangWrap = doc.createElement('nui-input');
	barLangWrap.setAttribute('size', 'small');
	barLangWrap.className = 'nde-bar-lang-input';
	const barLangInput = doc.createElement('input');
	barLangInput.type = 'text';
	barLangInput.placeholder = 'Language';
	barLangInput.setAttribute('aria-label', 'Code language');
	barLangWrap.appendChild(barLangInput);

	for (const el of [secLabelWrap, secBandBtn, secBleedBtn, secInvBtn, secPresetTag, cardSelectWrap, tableSelectWrap, textLevelSeg, barLangWrap]) {
		el.hidden = true;
		barOptions.appendChild(el);
	}

	// Right-aligned view controls: Density + Profile switcher + Source toggle.
	const barView = doc.createElement('div');
	barView.className = 'nde-bar-view';

	const densitySelectWrap = doc.createElement('nui-select');
	densitySelectWrap.setAttribute('size', 'small');
	const densitySelect = doc.createElement('select');
	densitySelect.setAttribute('aria-label', 'Editor spacing density');
	for (const [id, spec] of Object.entries(DENSITY_SPECS)) {
		const option = doc.createElement('option');
		option.value = id;
		option.textContent = spec.label;
		if (id === 'compact') option.selected = true;
		densitySelect.appendChild(option);
	}
	densitySelectWrap.appendChild(densitySelect);

	const profileSeg = doc.createElement('div');
	profileSeg.className = 'nde-seg';
	profileSeg.setAttribute('role', 'group');
	profileSeg.setAttribute('aria-label', 'Rendering profile');
	const profileButtons = new Map();
	for (const spec of PROFILE_SPECS) {
		const btn = doc.createElement('button');
		btn.type = 'button';
		btn.className = 'nde-seg-btn';
		btn.setAttribute('data-profile', spec.id);
		btn.setAttribute('aria-pressed', spec.id === 'web' ? 'true' : 'false');
		btn.setAttribute('title', `${spec.label} profile`);
		const icon = doc.createElement('nui-icon');
		icon.setAttribute('name', spec.icon);
		const label = doc.createElement('span');
		label.textContent = spec.label;
		btn.appendChild(icon);
		btn.appendChild(label);
		profileButtons.set(spec.id, btn);
		profileSeg.appendChild(btn);
	}

	const sourceToggle = doc.createElement('button');
	sourceToggle.type = 'button';
	sourceToggle.className = 'nde-opt-btn';
	sourceToggle.setAttribute('data-source-toggle', '');
	sourceToggle.setAttribute('aria-pressed', 'false');
	sourceToggle.setAttribute('aria-label', 'Edit Markdown source');
	sourceToggle.setAttribute('title', 'Edit Markdown source');
	const sourceIcon = doc.createElement('nui-icon');
	sourceIcon.setAttribute('name', 'code');
	const sourceTextLabel = doc.createElement('span');
	sourceTextLabel.textContent = 'Source';
	sourceToggle.appendChild(sourceIcon);
	sourceToggle.appendChild(sourceTextLabel);

	barView.appendChild(densitySelectWrap);
	barView.appendChild(profileSeg);
	barView.appendChild(sourceToggle);
	barRowTop.appendChild(barView);

	// A re-setup must never leave two surfaces behind. Destroy the old table
	// instances first: their document/window listeners are not children to remove.
	for (const table of host.querySelectorAll('table')) table._nuiTableEditor?.destroy();
	for (const stale of host.querySelectorAll('.nde-surface, .nde-chrome, .nde-source-editor, .nde-view-controls, .nde-structure-bar')) stale.remove();
	host.appendChild(structureBar);
	host.appendChild(surface);
	host.appendChild(sourceEditor);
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
	// The structural block the caret is standing in, and the band that speaks for
	// it. Both are separate from currentExtent on purpose: currentExtent is what
	// inline transforms act on, and a collapsed caret has no such extent.
	let structureFrameEl = null;
	let pendingFrameEl = null;
	let structureBand = null;
	let hoverTargetEl = null;
	let crumbTrail = [];
	let renderedCrumbKey = null;
	let dragState = null;
	let selectedVoid = null;
	let structureTarget = null;
	let selectedCellRange = null;

	let history = [];
	let historyIndex = -1;
	let inputTimer = null;
	let pendingInput = false;
	let tabEscapeArmed = false;
	let sourceMode = false;
	let sourceBeforeEdit = '';
	let sourceEol = '\n';
	let sourceText = '';
	let sourceContext = null;
	let lastLossSignature = '';
	let documentEdited = false;
	let profile = 'web';
	let density = 'compact';
	const tableEditors = new Set();
	host.dataset.ndeProfile = profile;
	host.dataset.ndeDensity = density;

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

	function trailingContainer() {
		const mains = [...surface.children].filter(el => el.tagName === 'MAIN');
		if (!mains.length) return surface;
		const main = mains[mains.length - 1];
		const sections = [...main.children].filter(el => el.tagName === 'SECTION');
		return sections[sections.length - 1] || main;
	}

	// A landing paragraph is the only place the caret can go when the document
	// ends: without it the last line is flush and there is nowhere to keep typing.
	// In a structured document it belongs to the last section, never outside main.
	function ensureTrailingSpace() {
		const container = trailingContainer();
		const marked = [...surface.querySelectorAll('p[data-nde-trailing]')];

		// A paragraph that received content is content now, not a landing spot.
		for (const p of marked) {
			if (!isEmptyParagraph(p)) p.removeAttribute('data-nde-trailing');
			else if (p.parentElement !== container) p.remove();
		}

		// At most one landing paragraph survives, and it is the last block.
		const landings = [...container.children].filter(p => p.tagName === 'P' && p.hasAttribute('data-nde-trailing'));
		for (let i = 0; i < landings.length - 1; i += 1) landings[i].remove();

		const last = container.lastElementChild;
		if (last && last.tagName === 'P' && isEmptyParagraph(last)) {
			last.setAttribute('data-nde-trailing', '');
		} else {
			container.appendChild(makeTrailingParagraph());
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
			const api = setupTableEditor(table, { editable: false, chromeHost: chrome, chromeBounds: host });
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
		for (const chromeNode of clone.querySelectorAll('[data-nde-chrome]')) chromeNode.remove();
		for (const selected of clone.querySelectorAll('[data-nde-selected]')) {
			selected.removeAttribute('data-nde-selected');
		}
		clone.removeAttribute('data-nde-object-selected');
		for (const framed of clone.querySelectorAll('[data-nde-structure-focus]')) framed.removeAttribute('data-nde-structure-focus');
		for (const hovered of clone.querySelectorAll('[data-nde-hover-target]')) hovered.removeAttribute('data-nde-hover-target');
		for (const insertion of clone.querySelectorAll('[data-nde-insertion]')) {
			if (isEmptyParagraph(insertion)) insertion.remove();
			else insertion.removeAttribute('data-nde-insertion');
		}
		return clone.innerHTML;
	}

	function isObjectBlock(el) {
		return Boolean(el && (el.tagName === 'HR' || el.tagName === 'TABLE' ||
			el.classList.contains('nui-blocks-columns') || el.classList.contains('nui-blocks-block') ||
			el.classList.contains('nui-blocks-section') || el.classList.contains('nui-blocks-col') ||
			el.classList.contains('nui-blocks-var')));
	}

	function tableWrapperOf(el) {
		if (!el) return null;
		if (el.classList.contains('nui-blocks-block') && el.classList.contains('nui-preset-table')) return el;
		if (el.tagName === 'TABLE' && el.parentElement && el.parentElement.classList.contains('nui-blocks-block')) {
			const children = [...el.parentElement.children].filter(c => !c.hasAttribute('data-nde-chrome'));
			if (children.length === 1 && children[0] === el) return el.parentElement;
		}
		return null;
	}

	function isTableTarget(block) {
		return Boolean(block && (block.tagName === 'TABLE' || Boolean(tableWrapperOf(block))));
	}

	function structureKindMeta(block) {
		if (!block) return { label: 'Block', icon: 'article' };
		if (block.classList.contains('nui-blocks-section')) return { label: 'Section', icon: 'layers' };
		if (block.classList.contains('nui-blocks-columns')) return { label: 'Columns', icon: 'view_column' };
		if (block.classList.contains('nui-preset-card')) return { label: 'Card', icon: 'sticky_note' };
		if (block.classList.contains('nui-blocks-col')) return { label: 'Column', icon: 'view_column' };
		if (block.classList.contains('nui-blocks-media')) return { label: 'Media', icon: 'image' };
		if (isTableTarget(block)) return { label: 'Table', icon: 'table_view' };
		if (block.classList.contains('nui-blocks-var')) return { label: 'Var', icon: 'code' };
		if (block.classList.contains('nui-blocks-block')) return { label: 'Block', icon: 'article' };
		const map = {
			P: { label: 'Paragraph', icon: 'article' },
			H1: { label: 'H1', icon: 'format_size' },
			H2: { label: 'H2', icon: 'format_size' },
			H3: { label: 'H3', icon: 'format_size' },
			H4: { label: 'H4', icon: 'format_size' },
			H5: { label: 'H5', icon: 'format_size' },
			H6: { label: 'H6', icon: 'format_size' },
			UL: { label: 'List', icon: 'format_list_bulleted' },
			OL: { label: 'Numbered', icon: 'format_list_numbered' },
			BLOCKQUOTE: { label: 'Quote', icon: 'format_quote' },
			PRE: { label: 'Code', icon: 'code' },
			TABLE: { label: 'Table', icon: 'table_view' },
			HR: { label: 'Divider', icon: 'drag_handle' }
		};
		return map[block.tagName] || { label: 'Block', icon: 'article' };
	}

	// What a caret highlights: its own leaf block (paragraph, heading, list, quote,
	// code, media, table). Parent containers (Card, Column, Columns, Section) sit in
	// the breadcrumb and wear their own top select rims — so editing a list inside a
	// column never hijacks the delete band to wipe out the whole Columns layout.
	function resolveSelectableBlock(el) {
		if (!el || !el.isConnected) return null;
		const media = el.closest ? el.closest('.nui-blocks-media') : null;
		if (media && surface.contains(media)) return media;
		const varEl = el.closest ? el.closest('.nui-blocks-var') : null;
		if (varEl && surface.contains(varEl)) return varEl;
		const table = el.closest ? el.closest('table') : null;
		if (table && surface.contains(table)) return tableWrapperOf(table) || table;
		if (el.classList && (el.classList.contains('nui-blocks-section') ||
			el.classList.contains('nui-blocks-columns') ||
			el.classList.contains('nui-blocks-col') ||
			el.classList.contains('nui-blocks-block'))) {
			return el;
		}
		return topLevelOf(el) || null;
	}

	function isCrumbNode(node) {
		if (!node || node.nodeType !== 1 || node === surface) return false;
		if (node.classList.contains('nui-blocks-chrome')) return false;
		if (node.classList.contains('nui-blocks-section')) return true;
		if (node.classList.contains('nui-blocks-columns')) return true;
		if (node.classList.contains('nui-blocks-col')) return true;
		if (node.classList.contains('nui-blocks-block')) return true;
		if (node.classList.contains('nui-blocks-var')) return true;
		if (node.tagName === 'TABLE' && tableWrapperOf(node)) return false;
		if (node.tagName === 'P' && node.parentElement && node.parentElement.tagName === 'BLOCKQUOTE') return false;
		if (node.closest && node.closest('.nui-blocks-media') && !node.classList.contains('nui-blocks-media')) return false;
		return Boolean(classifyElement(node)) && node.tagName !== 'MAIN';
	}

	function ancestorChain(el) {
		if (!el || !el.isConnected || !surface.contains(el)) return [];
		const chain = [];
		let node = el;
		while (node && node !== surface) {
			if (isCrumbNode(node)) chain.push(node);
			node = node.parentElement;
		}
		return chain.reverse();
	}

	function readNodeAttrs(el) {
		const out = {};
		const path = el.getAttribute('data-mb-path');
		const parsed = path && sourceContext ? sourceContext.resolve(path) : null;
		if (parsed && parsed.attrs) Object.assign(out, parsed.attrs);
		const raw = el.getAttribute('data-nde-attrs');
		if (raw) {
			try {
				const overrides = JSON.parse(raw);
				for (const [k, v] of Object.entries(overrides)) {
					if (v === null || v === undefined || v === '') delete out[k];
					else out[k] = v;
				}
			} catch { /* validated by readNodeMeta on serialize */ }
		}
		return out;
	}

	function writeNodeAttrOverride(el, key, value) {
		let overrides = {};
		const raw = el.getAttribute('data-nde-attrs');
		if (raw) {
			try { overrides = JSON.parse(raw) || {}; } catch { overrides = {}; }
		}
		overrides[key] = value === '' || value === undefined ? null : value;
		el.setAttribute('data-nde-attrs', JSON.stringify(overrides));
	}

	function sectionPreset(sec) {
		if (sec.hasAttribute('data-nde-preset')) return sec.getAttribute('data-nde-preset') || '';
		const attrs = readNodeAttrs(sec);
		if (attrs.preset) return String(attrs.preset);
		const parts = [];
		const family = [...sec.classList].find(n => n.startsWith('nui-preset-'));
		if (family) parts.push(family.slice('nui-preset-'.length));
		for (const name of sec.classList) {
			if (name.startsWith('nui-variant-')) parts.push(name.slice('nui-variant-'.length));
		}
		return parts.join(':');
	}

	function sectionLabel(sec) {
		const attrs = readNodeAttrs(sec);
		return attrs.label ? String(attrs.label) : '';
	}

	function parseSecOpts(presetStr) {
		const parts = String(presetStr || '').toLowerCase().split(':').filter(Boolean);
		const family = parts[0] || '';
		return {
			raw: String(presetStr || ''),
			family,
			modeled: SEC_FAMILIES.has(family) && family !== 'cover',
			extras: parts.filter(p => !SEC_MODELED.has(p)),
			band: family === 'band',
			bleed: parts.includes('bleed'),
			inverted: parts.includes('inverted')
		};
	}

	function composeSecPreset(opts) {
		const tail = opts.extras.map(e => ':' + e).join('');
		if (opts.band) return 'band' + (opts.bleed ? ':bleed' : '') + (opts.inverted ? ':inverted' : '') + tail;
		return '';
	}

	function cardPreset(block) {
		if (block.hasAttribute('data-nde-preset')) {
			const explicit = block.getAttribute('data-nde-preset') || '';
			if (explicit === 'card' || explicit.startsWith('card:')) return explicit;
		}
		const variant = [...block.classList].find(name => name.startsWith('nui-variant-'));
		return variant ? `card:${variant.slice('nui-variant-'.length)}` : 'card';
	}

	function tablePreset(block) {
		const wrapper = tableWrapperOf(block);
		if (!wrapper) return '';
		if (wrapper.hasAttribute('data-nde-preset')) return wrapper.getAttribute('data-nde-preset') || '';
		const attrs = readNodeAttrs(wrapper);
		if (attrs.preset) return String(attrs.preset);
		const variants = [...wrapper.classList].filter(n => n.startsWith('nui-variant-')).map(n => n.slice('nui-variant-'.length));
		if (variants.includes('specs')) return 'table:specs';
		if (variants.includes('clean') && variants.includes('fit')) return 'table:clean:fit';
		if (variants.includes('clean') || variants.includes('plain')) return 'table:clean';
		return '';
	}

	function setSelectValue(wrap, nativeSelect, value) {
		const str = String(value ?? '');
		if (typeof wrap.setValue === 'function') {
			try {
				if (wrap.getValue?.() !== str) wrap.setValue(str);
				return;
			} catch { /* fall through to native if option is custom */ }
		}
		if (nativeSelect.value !== str) nativeSelect.value = str;
	}

	function getSelectValue(wrap, nativeSelect) {
		if (typeof wrap.getValue === 'function') return String(wrap.getValue() ?? '');
		return String(nativeSelect.value ?? '');
	}

	function renderBreadcrumb(activeTarget) {
		if (sourceMode) {
			if (renderedCrumbKey === 'source') return;
			renderedCrumbKey = 'source';
			barCrumb.textContent = '';
			const pill = doc.createElement('span');
			pill.className = 'nde-bar-idle';
			const icon = doc.createElement('nui-icon');
			icon.setAttribute('name', 'code');
			const text = doc.createElement('span');
			text.textContent = 'Markdown source';
			pill.appendChild(icon);
			pill.appendChild(text);
			barCrumb.appendChild(pill);
			return;
		}
		if (!activeTarget || !activeTarget.isConnected) {
			if (renderedCrumbKey === 'idle') return;
			renderedCrumbKey = 'idle';
			barCrumb.textContent = '';
			const idle = doc.createElement('span');
			idle.className = 'nde-bar-idle';
			const icon = doc.createElement('nui-icon');
			icon.setAttribute('name', 'article');
			const text = doc.createElement('span');
			text.textContent = 'Document';
			idle.appendChild(icon);
			idle.appendChild(text);
			barCrumb.appendChild(idle);
			return;
		}

		// Preserve deeper trail when the user steps up to an ancestor so they can
		// jump both up and back down in a single click.
		const validTrail = crumbTrail.length && crumbTrail.every(n => n.isConnected && surface.contains(n));
		if (!validTrail || !crumbTrail.includes(activeTarget)) {
			crumbTrail = ancestorChain(activeTarget);
		}
		const chain = crumbTrail.length ? crumbTrail : [activeTarget];

		// Skip rebuilding when the exact same chain, labels, and active node are
		// already rendered — tearing buttons out during pointerup kills clicks.
		const nextKey = chain.map(n => `${structureKindMeta(n).label}:${n === activeTarget ? '1' : '0'}`).join('|');
		const existingBtns = [...barCrumb.querySelectorAll('.nde-crumb-btn')];
		if (renderedCrumbKey === nextKey && existingBtns.length === chain.length &&
			existingBtns.every((btn, i) => btn._crumbNode === chain[i])) {
			return;
		}
		renderedCrumbKey = nextKey;
		barCrumb.textContent = '';

		chain.forEach((node, index) => {
			if (index > 0) {
				const sep = doc.createElement('span');
				sep.className = 'nde-crumb-sep';
				sep.setAttribute('aria-hidden', 'true');
				const chev = doc.createElement('nui-icon');
				chev.setAttribute('name', 'chevron_right');
				sep.appendChild(chev);
				barCrumb.appendChild(sep);
			}
			const meta = structureKindMeta(node);
			const btn = doc.createElement('button');
			btn.type = 'button';
			btn.className = 'nde-crumb-btn';
			btn._crumbNode = node;
			const isCurrent = node === activeTarget;
			if (isCurrent) btn.setAttribute('aria-current', 'true');
			const icon = doc.createElement('nui-icon');
			icon.setAttribute('name', meta.icon);
			const text = doc.createElement('span');
			text.textContent = meta.label;
			btn.appendChild(icon);
			btn.appendChild(text);
			barCrumb.appendChild(btn);
		});
	}

	function hideAllBarOptions() {
		secLabelWrap.hidden = true;
		secBandBtn.hidden = true;
		secBleedBtn.hidden = true;
		secInvBtn.hidden = true;
		secPresetTag.hidden = true;
		cardSelectWrap.hidden = true;
		tableSelectWrap.hidden = true;
		textLevelSeg.hidden = true;
		barLangWrap.hidden = true;
	}

	// The bar is always mounted and docked flush at the top of the editor, so
	// changing its contents never reflows the document surface below it.
	function applyStructureTarget(block) {
		if (sourceMode) {
			structureTarget = null;
			hideAllBarOptions();
			barOptions.hidden = true;
			barHint.hidden = false;
			barHint.textContent = 'Editing raw Markdown source — click Source again to apply';
			renderBreadcrumb(null);
			return;
		}
		if (block && !block.isConnected) block = null;
		const changed = block !== structureTarget;
		structureTarget = block;
		renderBreadcrumb(block);
		hideAllBarOptions();

		if (!block) {
			barOptions.hidden = true;
			barHint.hidden = false;
			barHint.textContent = 'Select a block or hover its top edge to inspect options';
			return;
		}

		let hasOptions = false;
		if (block.classList.contains('nui-blocks-section')) {
			hasOptions = true;
			secLabelWrap.hidden = false;
			if (doc.activeElement !== secLabelInput) {
				const lbl = sectionLabel(block);
				if (secLabelInput.value !== lbl) secLabelInput.value = lbl;
			}
			const opts = parseSecOpts(sectionPreset(block));
			if (opts.modeled) {
				secBandBtn.hidden = false;
				secBandBtn.setAttribute('aria-pressed', opts.band ? 'true' : 'false');
				secBleedBtn.hidden = !opts.band;
				secBleedBtn.setAttribute('aria-pressed', opts.bleed ? 'true' : 'false');
				secInvBtn.hidden = !opts.band;
				secInvBtn.setAttribute('aria-pressed', opts.inverted ? 'true' : 'false');
			} else {
				secPresetTag.hidden = false;
				secPresetTag.textContent = `preset: ${opts.raw}`;
			}
		} else if (block.classList.contains('nui-preset-card')) {
			hasOptions = true;
			cardSelectWrap.hidden = false;
			if (!cardSelectWrap.contains(doc.activeElement)) {
				setSelectValue(cardSelectWrap, cardSelect, cardPreset(block));
			}
		} else if (isTableTarget(block)) {
			hasOptions = true;
			tableSelectWrap.hidden = false;
			if (!tableSelectWrap.contains(doc.activeElement)) {
				setSelectValue(tableSelectWrap, tableSelect, tablePreset(block));
			}
		} else if (block.tagName === 'P' || HEADING_TAGS.has(block.tagName)) {
			hasOptions = true;
			textLevelSeg.hidden = false;
			const tag = block.tagName.toLowerCase();
			for (const [cmd, btn] of textLevelButtons) {
				btn.setAttribute('aria-pressed', cmd === tag ? 'true' : 'false');
			}
		} else if (block.tagName === 'PRE') {
			hasOptions = true;
			barLangWrap.hidden = false;
			if (doc.activeElement !== barLangInput) {
				const code = block.querySelector('code') || block;
				const lang = code.getAttribute('data-lang') || '';
				if (barLangInput.value !== lang) barLangInput.value = lang;
			}
		}

		barOptions.hidden = !hasOptions;
		barHint.hidden = hasOptions;
		if (!hasOptions) {
			const meta = structureKindMeta(block);
			barHint.textContent = `${meta.label} — use grip to reorder, × to delete, or breadcrumb to select a parent`;
		}
		if (changed) positionGapZones();
	}

	function onSectionLabelCommit() {
		const sec = structureTarget;
		if (!sec || !sec.isConnected || !sec.classList.contains('nui-blocks-section')) return;
		const next = secLabelInput.value.trim();
		if (next === sectionLabel(sec)) return;
		flushInput();
		writeNodeAttrOverride(sec, 'label', next || null);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	function onSectionLabelKeyDown(event) {
		if (event.key === 'Enter') {
			event.preventDefault();
			const sec = structureTarget;
			onSectionLabelCommit();
			if (sec && sec.isConnected) selectVoidBlock(sec);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			const sec = structureTarget;
			secLabelInput.value = sec ? sectionLabel(sec) : '';
			if (sec && sec.isConnected) selectVoidBlock(sec);
		}
	}

	function toggleSectionOpt(optName) {
		const sec = structureTarget;
		if (!sec || !sec.isConnected || !sec.classList.contains('nui-blocks-section')) return;
		if (doc.activeElement === secLabelInput) onSectionLabelCommit();
		const opts = parseSecOpts(sectionPreset(sec));
		if (!opts.modeled) return;
		if (optName === 'band') {
			opts.band = !opts.band;
			if (!opts.band) { opts.bleed = false; opts.inverted = false; }
		} else if (optName === 'bleed') {
			if (!opts.band) return;
			opts.bleed = !opts.bleed;
		} else if (optName === 'inverted') {
			if (!opts.band) return;
			opts.inverted = !opts.inverted;
		} else {
			return;
		}
		flushInput();
		const nextPreset = composeSecPreset(opts);
		sec.classList.toggle('nui-preset-band', opts.band);
		sec.classList.toggle('nui-variant-bleed', opts.band && opts.bleed);
		sec.classList.toggle('nui-variant-inverted', opts.band && opts.inverted);
		sec.setAttribute('data-nde-preset', nextPreset);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	function onCardStyleChange() {
		const block = structureTarget;
		if (!block || !block.isConnected || !block.classList.contains('nui-preset-card')) return;
		const preset = getSelectValue(cardSelectWrap, cardSelect);
		if (!preset || preset === cardPreset(block)) return;
		flushInput();
		for (const name of [...block.classList]) {
			if (name.startsWith('nui-variant-')) block.classList.remove(name);
		}
		const variant = preset.split(':')[1];
		if (variant) block.classList.add(`nui-variant-${variant}`);
		block.setAttribute('data-nde-preset', preset);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	function onTableStyleChange() {
		const target = structureTarget;
		if (!target || !target.isConnected || !isTableTarget(target)) return;
		const nextPreset = getSelectValue(tableSelectWrap, tableSelect);
		if (nextPreset === tablePreset(target)) return;
		flushInput();
		const tableEl = target.tagName === 'TABLE' ? target : target.querySelector('table');
		if (!tableEl) return;
		let wrapper = tableWrapperOf(target);
		let nextTarget = target;

		if (!nextPreset) {
			if (wrapper) {
				for (const cls of ['nui-preset-table', 'nui-variant-clean', 'nui-variant-plain', 'nui-variant-specs', 'nui-variant-fit']) {
					wrapper.classList.remove(cls);
				}
				const isSimpleNewWrapper = wrapper.getAttribute('data-nde-kind') === 'block' &&
					!wrapper.hasAttribute('data-mb-path') && !wrapper.hasAttribute('data-nde-attrs');
				if (isSimpleNewWrapper && wrapper.parentElement) {
					wrapper.parentElement.replaceChild(tableEl, wrapper);
					nextTarget = tableEl;
				} else {
					wrapper.setAttribute('data-nde-preset', '');
					nextTarget = wrapper;
				}
			}
		} else {
			if (!wrapper) {
				ensureLayoutSurface(surface);
				wrapper = doc.createElement('div');
				wrapper.className = 'nui-blocks-block';
				wrapper.setAttribute('data-nde-kind', 'block');
				tableEl.parentElement.insertBefore(wrapper, tableEl);
				tableEl.removeAttribute('data-mb-path');
				wrapper.appendChild(tableEl);
			}
			for (const name of [...wrapper.classList]) {
				if (name.startsWith('nui-preset-') || name.startsWith('nui-variant-')) wrapper.classList.remove(name);
			}
			const parts = nextPreset.split(':');
			wrapper.classList.add(`nui-preset-${parts[0]}`);
			for (const mod of parts.slice(1)) wrapper.classList.add(`nui-variant-${mod}`);
			wrapper.setAttribute('data-nde-preset', nextPreset);
			nextTarget = wrapper;
		}

		ensureTrailingSpace();
		crumbTrail = ancestorChain(nextTarget);
		if (selectedVoid) selectVoidBlock(nextTarget);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	function onBarTextLevel(cmd) {
		const block = structureTarget;
		if (!block || !block.isConnected) return;
		if (block.tagName !== 'P' && !HEADING_TAGS.has(block.tagName)) return;
		if (block.tagName.toLowerCase() === cmd) return;
		const wasVoid = selectedVoid === block;
		flushInput();
		const saved = saveSelection(surface);
		if (history[historyIndex]) history[historyIndex].saved = saved;
		const res = executeDocCommand(surface, cmd, { blockEl: block, doc });
		if (!res || !res.changed) return;
		ensureTrailingSpace();
		const created = res.focusEl || block;
		crumbTrail = ancestorChain(created);
		if (wasVoid) selectVoidBlock(created);
		else if (created) placeCaret(created, saved ? saved.focus.offset : 0);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	function onBarLangCommit() {
		const pre = structureTarget;
		if (!pre || !pre.isConnected || pre.tagName !== 'PRE') return;
		flushInput();
		const saved = saveSelection(surface);
		if (history[historyIndex]) history[historyIndex].saved = saved;
		const res = setCodeLanguage(pre, barLangInput.value);
		barLangInput.value = res.lang;
		if (!res.changed) return;
		pushHistory();
		emitChange('format');
		syncChrome();
	}

	function onBarLangKeyDown(event) {
		if (event.key === 'Enter') {
			event.preventDefault();
			const pre = structureTarget;
			onBarLangCommit();
			if (pre && pre.tagName === 'PRE' && pre.isConnected) {
				const code = pre.querySelector('code') || pre;
				placeCaret(pre, (code.textContent || '').length);
			}
		} else if (event.key === 'Escape') {
			event.preventDefault();
			const pre = structureTarget;
			if (pre && pre.tagName === 'PRE' && pre.isConnected) {
				const code = pre.querySelector('code') || pre;
				barLangInput.value = code.getAttribute('data-lang') || '';
				placeCaret(pre, (code.textContent || '').length);
			}
		}
	}

	function onStructureBarMouseDown(event) {
		const target = event.target;
		if (!target || !target.closest) return;
		if (target.closest('.nde-crumb-btn, .nde-opt-btn, .nde-seg-btn')) event.preventDefault();
	}

	function onStructureBarClick(event) {
		const target = event.target;
		if (!target || !target.closest) return;

		const crumb = target.closest('.nde-crumb-btn');
		if (crumb && crumb._crumbNode && crumb._crumbNode.isConnected) {
			selectVoidBlock(crumb._crumbNode);
			return;
		}
		const secOpt = target.closest('[data-sec-opt]');
		if (secOpt) {
			toggleSectionOpt(secOpt.getAttribute('data-sec-opt'));
			return;
		}
		const textCmd = target.closest('[data-bar-text-cmd]');
		if (textCmd) {
			onBarTextLevel(textCmd.getAttribute('data-bar-text-cmd'));
			return;
		}
		const profBtn = target.closest('[data-profile]');
		if (profBtn) {
			setProfile(profBtn.getAttribute('data-profile'));
			return;
		}
		if (target.closest('[data-source-toggle]')) {
			onSourceToggle();
		}
	}

	// Internal NUI components inside the sticky bar dispatch their own nui-change
	// / nui-input events; keep them from leaking out as document edits.
	function absorbBarNuiEvent(event) {
		if (event.target === host) return;
		event.stopPropagation();
	}

	// ── spatially honest click zones (top = select, bottom = add) ──────────
	// Every element owns its own top breathing room (select THIS element) and its
	// own bottom edge (add AFTER this element). All zones live inside .nde-zones
	// in .nde-chrome (outside contenteditable), measured against host coordinates.

	function placeFrameTag(tagEl, targetEl) {
		if (!targetEl || !targetEl.isConnected || sourceMode) {
			tagEl.classList.remove('is-visible');
			return;
		}
		const rect = targetEl.getBoundingClientRect();
		const base = host.getBoundingClientRect();
		if (!rect.width && !rect.height) {
			tagEl.classList.remove('is-visible');
			return;
		}
		const label = structureKindMeta(targetEl).label;
		if (tagEl.textContent !== label) tagEl.textContent = label;
		const offset = 4;
		const tagH = tagEl.offsetHeight || 18;
		tagEl.style.left = Math.round(rect.left - base.left - offset) + 'px';
		tagEl.style.top = Math.round(rect.top - base.top - offset - tagH) + 'px';
		tagEl.classList.add('is-visible');
	}

	function syncFrameTags() {
		const activeEl = selectedVoid || structureFrameEl;
		placeFrameTag(activeFrameTag, activeEl);
		const hoverEl = hoverTargetEl && hoverTargetEl !== activeEl ? hoverTargetEl : null;
		placeFrameTag(hoverFrameTag, hoverEl);
	}

	function applyHoverTarget(el) {
		if (el && !el.isConnected) el = null;
		if (el === hoverTargetEl) return;
		if (hoverTargetEl) hoverTargetEl.removeAttribute('data-nde-hover-target');
		hoverTargetEl = el;
		if (el) el.setAttribute('data-nde-hover-target', 'true');
		syncFrameTags();
	}

	function isHoverableContainer(el) {
		if (!el || el.nodeType !== 1 || !surface.contains(el)) return false;
		if (el.closest('.nui-blocks-chrome')) return false;
		return el.classList.contains('nui-blocks-section') ||
			el.classList.contains('nui-blocks-columns') ||
			el.classList.contains('nui-blocks-col') ||
			el.classList.contains('nui-blocks-block');
	}

	function onSurfacePointerMove(event) {
		if (isPointerDown || dragState || menuState) return;
		const target = event.target;
		applyHoverTarget(isHoverableContainer(target) ? target : null);
	}

	function onSurfacePointerLeave() {
		applyHoverTarget(null);
	}

	function zoneContainers() {
		const mains = [...surface.querySelectorAll('.nui-blocks-main')];
		if (!mains.length) return [surface];
		return [
			...mains,
			...[...surface.querySelectorAll('.nui-blocks-section, .nui-blocks-col, .nui-blocks-block:not(.nui-blocks-media):not(.nui-preset-table)')]
				.filter(el => !el.closest('.nui-blocks-chrome'))
		];
	}

	function zoneChildren(container) {
		return [...container.children].filter(child =>
			!child.hasAttribute('data-nde-insertion') &&
			!child.hasAttribute('data-nde-trailing') &&
			!child.hasAttribute('data-nde-chrome') &&
			!child.classList.contains('nui-blocks-chrome') &&
			classifyElement(child)
		);
	}

	function makeSelectZone(target, meta = {}) {
		const zone = doc.createElement('div');
		zone.className = 'nde-zone-select';
		zone.setAttribute('aria-hidden', 'true');
		const info = structureKindMeta(target);
		zone.title = `Select ${info.label}`;
		zone._target = target;
		zone._meta = meta;
		return zone;
	}

	function makeInsertZone(container, afterEl, beforeEl, kind = 'block') {
		const zone = doc.createElement('div');
		zone.className = 'nde-zone-insert';
		zone.setAttribute('aria-hidden', 'true');
		if (kind === 'section') {
			zone.setAttribute('data-nde-insert-kind', 'section');
			zone.title = 'Add section';
		} else {
			zone.title = 'Add block';
		}
		zone._container = container;
		zone._after = afterEl;
		zone._before = beforeEl;
		zone._insertKind = kind;
		return zone;
	}

	function refreshGapZones() {
		applyHoverTarget(null);
		zonesLayer.textContent = '';
		if (sourceMode) return;
		const frag = doc.createDocumentFragment();
		for (const container of zoneContainers()) {
			const children = zoneChildren(container);
			if (!children.length) continue;
			const isMain = container.classList.contains('nui-blocks-main');
			const insertKind = isMain ? 'section' : 'block';

			children.forEach((child, idx) => {
				const prev = idx > 0 ? children[idx - 1] : null;
				const next = idx + 1 < children.length ? children[idx + 1] : null;

				// Every block — including Section and Columns — gets a uniform H-tall
				// Select bar directly above it and a uniform H-tall Add bar below it.
				frag.appendChild(makeSelectZone(child, { prev }));
				frag.appendChild(makeInsertZone(container, child, next, insertKind));
			});
		}
		zonesLayer.appendChild(frag);
		positionGapZones();
	}

	function positionGapZones() {
		if (sourceMode || !zonesLayer.firstChild) return;
		const base = host.getBoundingClientRect();
		if (!base.width && !base.height) return;
		const d = DENSITY_SPECS[density] || DENSITY_SPECS.compact;

		for (const zone of zonesLayer.children) {
			if (zone.classList.contains('nde-zone-select')) {
				const target = zone._target;
				if (!target || !target.isConnected) continue;
				const rect = target.getBoundingClientRect();
				zone.style.left = Math.round(rect.left - base.left) + 'px';
				zone.style.width = Math.round(rect.width) + 'px';
				zone.style.top = (Math.round(rect.top - base.top) - d.selectH) + 'px';
				zone.style.height = d.selectH + 'px';
			} else if (zone.classList.contains('nde-zone-insert')) {
				const after = zone._after;
				if (!after || !after.isConnected) continue;
				const afterRect = after.getBoundingClientRect();
				zone.style.left = Math.round(afterRect.left - base.left) + 'px';
				zone.style.width = Math.round(afterRect.width) + 'px';
				zone.style.top = Math.round(afterRect.bottom - base.top) + 'px';
				zone.style.height = d.insertH + 'px';
			}
		}
	}

	function removeEmptyInsertions(except = null) {
		for (const p of surface.querySelectorAll('p[data-nde-insertion]')) {
			if (p !== except && isEmptyParagraph(p)) p.remove();
		}
	}

	function insertNewSectionAfter(afterSection) {
		if (!afterSection || !afterSection.isConnected || !afterSection.parentElement) return;
		removeEmptyInsertions();
		clearVoidSelection();
		closeMenu();
		flushInput();
		if (history[historyIndex]) history[historyIndex].saved = saveSelection(surface);
		const section = doc.createElement('section');
		section.className = 'nui-blocks-section';
		section.setAttribute('data-nde-kind', 'section');
		const p = doc.createElement('p');
		p.appendChild(doc.createElement('br'));
		section.appendChild(p);
		afterSection.parentElement.insertBefore(section, afterSection.nextSibling);
		ensureTrailingSpace();
		placeCaret(p, 0);
		pushHistory();
		emitChange('input');
		syncChrome();
	}

	function insertAfterBlock(container, afterEl, beforeEl) {
		if (!container || !container.isConnected) return;
		removeEmptyInsertions();
		clearVoidSelection();
		closeMenu();
		const p = doc.createElement('p');
		p.setAttribute('data-nde-insertion', '');
		p.appendChild(doc.createElement('br'));
		if (beforeEl && beforeEl.parentElement === container) container.insertBefore(p, beforeEl);
		else if (afterEl && afterEl.parentElement === container) container.insertBefore(p, afterEl.nextSibling);
		else container.appendChild(p);
		placeCaret(p, 0);
		refreshGapZones();
		const items = commandsFor(p, '');
		if (items.length) {
			openMenu({ blockEl: p, slashRange: null, items, activeIndex: 0 });
		}
		syncChrome();
	}

	function onZonesPointerMove(event) {
		const selZone = event.target && event.target.closest ? event.target.closest('.nde-zone-select') : null;
		applyHoverTarget(selZone ? selZone._target : null);
	}

	function onZonesPointerLeave() {
		applyHoverTarget(null);
	}

	// A press on a zone must not place a browser caret before our click runs.
	function onZonesMouseDown(event) {
		if (event.target && event.target.closest && event.target.closest('.nde-zone-select, .nde-zone-insert')) {
			event.preventDefault();
		}
	}

	function onZonesClick(event) {
		const target = event.target;
		if (!target || !target.closest) return;
		const selectZone = target.closest('.nde-zone-select');
		if (selectZone && selectZone._target && selectZone._target.isConnected) {
			applyHoverTarget(null);
			removeEmptyInsertions();
			closeMenu();
			selectVoidBlock(selectZone._target);
			return;
		}
		const insertZone = target.closest('.nde-zone-insert');
		if (insertZone) {
			applyHoverTarget(null);
			if (insertZone._insertKind === 'section') insertNewSectionAfter(insertZone._after);
			else insertAfterBlock(insertZone._container, insertZone._after, insertZone._before);
		}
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

	// ── parent-block controls ──────────────────────────────────────────────

	function contextButton(cmd, label, opts = {}) {
		const title = opts.title || label;
		const scope = currentExtent.blockEl ? nearestScope(currentExtent.blockEl, surface) : null;
		const denied = scope && !commandAllowed(scope.kind, cmd);
		const crossScope = currentExtent.kind === 'multi-block' && currentExtent.crossScope;
		return makeContextButton(doc, {
			icon: opts.icon || null,
			text: opts.icon ? null : label,
			label: title,
			pressed: opts.pressed ? true : null,
			disabled: Boolean(opts.disabled || denied || crossScope),
			attrs: { 'data-block-cmd': cmd }
		});
	}

	// Rebuilding the row on every scroll frame would tear buttons out from under a
	// press; the signature decides whether anything actually changed.
	let contextSignature = '';

	function renderContextRow(extent) {
		const scopeKind = extent.blockEl ? nearestScope(extent.blockEl, surface).kind : '';
		const signature = [extent.kind, extent.blockKind, scopeKind, extent.crossScope ? 1 : 0, extent.canIndent ? 1 : 0, extent.canOutdent ? 1 : 0].join('|');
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

	// A structural frame can be a whole section: taller than the viewport, and its
	// top can sit above the scroller. Its band is clamped to what is actually on
	// screen, so the handle stays reachable and the band never paints over the
	// structure bar or the page above the host. The explicit whole-block band is
	// left alone — it names a block the user just selected in full.
	function visibleRectOf(el) {
		const rect = el.getBoundingClientRect();
		const top = Math.max(rect.top, 0);
		const bottom = Math.min(rect.bottom, window.innerHeight);
		// 16px keeps a one-line paragraph banded while still dropping a block that
		// has scrolled almost entirely out of view.
		if (bottom - top < 16) return null;
		return { top, bottom, height: bottom - top };
	}

	// The frame is paint only, applied through an attribute so nothing about the
	// block's box or flow changes when it appears or leaves. One application
	// point: the sync resolves the target, this writes it.
	function applyStructureFrame(el) {
		if (el && !el.isConnected) el = null;
		if (el !== structureFrameEl) {
			if (structureFrameEl) structureFrameEl.removeAttribute('data-nde-structure-focus');
			structureFrameEl = el;
			if (el) el.setAttribute('data-nde-structure-focus', 'true');
		}
		syncFrameTags();
	}

	// A caret hands its enclosing structure the frame and the bands. A table is
	// the table component's own surface — its cell is not the document's to frame,
	// and two owners for one handle lane is exactly the collision to avoid.
	function frameStructure(structure, blockEl) {
		if (!structure || !structure.isConnected || (blockEl && blockEl.closest('table'))) {
			hideBandHandles();
			return;
		}
		const extent = {
			kind: 'structure',
			blockEl: structure,
			topBlock: structure,
			bandTarget: structure,
			blockKind: structure.tagName.toLowerCase(),
			clampBand: true
		};
		pendingFrameEl = structure;
		structureBand = extent;
		showBandHandles(extent);
	}

	// Which band the grip and the × act on: an explicit selection when one exists,
	// otherwise the structure the caret is standing in.
	function activeBand() {
		return structureBand || currentExtent;
	}

	function reorderBlocksFor(block) {
		if (!block || !block.parentElement) return [];
		const scoped = getTopLevelBlocks(surface).filter(candidate => candidate.parentElement === block.parentElement);
		if (scoped.includes(block)) return scoped;
		return [...block.parentElement.children].filter(candidate =>
			!candidate.hasAttribute('data-nde-trailing') &&
			!candidate.hasAttribute('data-nde-chrome') &&
			!candidate.classList.contains('nui-blocks-chrome') &&
			classifyElement(candidate)
		);
	}

	function showBandHandles(extent) {
		const target = extent.bandTarget;
		if (!target || !target.isConnected) { hideBandHandles(); return; }
		const hostRect = host.getBoundingClientRect();
		const targetRect = extent.clampBand ? visibleRectOf(target) : target.getBoundingClientRect();
		if (!targetRect) { hideBandHandles(); return; }
		const height = Math.max(24, targetRect.height);
		// A divider is a hairline: its rect is the line, not a block, so the band
		// is centred on it instead of hanging below it.
		const centring = extent.blockKind === 'hr' ? (height - targetRect.height) / 2 : 0;
		const top = Math.round(targetRect.top - hostRect.top - centring);
		// A grip that cannot move anything would be a lie: reorder stays inside
		// the selected block's own layout scope.
		const siblings = reorderBlocksFor(extent.topBlock);
		if (siblings.length > 1) {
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
		surface.removeAttribute('data-nde-object-selected');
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
		surface.setAttribute('data-nde-object-selected', 'true');
		if (block.tagName === 'TABLE') block._nuiTableEditor?.clearSelection();
		// Object selection lives outside the browser's text selection, while the
		// focused surface continues to receive Backspace, arrows and Escape.
		const sel = window.getSelection();
		if (sel) sel.removeAllRanges();
		surface.focus({ preventScroll: true });
		syncChrome();
	}

	// The divider the pointer is on: the element itself, or the gap around it
	// (the hit band reaches into the margins, and the surface is what sits there).
	function voidBlockFromEvent(event) {
		const target = event.target;
		if (!target || !surface.contains(target)) return null;
		const media = target.closest('.nui-blocks-media');
		if (media && (target === media || target.closest('img, video, audio, nui-media-player'))) return media;
		if (target.classList.contains('nui-blocks-section')) return target;
		if (target.classList.contains('nui-blocks-columns')) return target;
		if (target.classList.contains('nui-blocks-block') && !target.closest('.nui-blocks-chrome')) return target;
		if (target.classList.contains('nui-blocks-col')) return target;
		if (target.tagName === 'HR') return getTopLevelBlocks(surface).includes(target) ? target : null;
		if (target !== surface && !target.matches('.nui-blocks-main, .nui-blocks-section, .nui-blocks-col')) return null;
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

	function isTextBlock(el) {
		return Boolean(el) && (HEADING_TAGS.has(el.tagName) || el.tagName === 'P' || el.tagName === 'PRE' ||
			el.tagName === 'BLOCKQUOTE' || LIST_TAGS.has(el.tagName));
	}

	function moveCaretOutOfVoid(direction) {
		const blocks = getEditableBlocks(surface).filter(block => !selectedVoid.contains(block));
		const candidates = blocks.filter(block => {
			const position = selectedVoid.compareDocumentPosition(block);
			return direction < 0
				? Boolean(position & Node.DOCUMENT_POSITION_PRECEDING)
				: Boolean(position & Node.DOCUMENT_POSITION_FOLLOWING);
		});
		const target = direction < 0 ? candidates[candidates.length - 1] : candidates[0];
		clearVoidSelection();
		if (target) placeCaret(target, direction < 0 ? blockTextLength(target) : 0);
		else surface.focus({ preventScroll: true });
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
		// A text block selected through a gap is still text: the first printable key
		// enters it at its end instead of dying on a selection that has no caret.
		// Object blocks — table, divider, media, layout — stay objects.
		if (!mod && !event.altKey && selectedVoid && isTextBlock(selectedVoid) && (event.key.length === 1 || event.key === 'Enter')) {
			const block = selectedVoid;
			clearVoidSelection();
			placeCaret(block, blockTextLength(block));
			syncChrome();
			return false;
		}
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
			const chain = ancestorChain(selectedVoid);
			const idx = chain.indexOf(selectedVoid);
			if (idx > 0) selectVoidBlock(chain[idx - 1]);
			else {
				clearVoidSelection();
				syncChrome();
			}
			return true;
		}
		if (event.altKey && !mod && event.key === 'ArrowUp') {
			event.preventDefault();
			const chain = ancestorChain(selectedVoid);
			const idx = chain.indexOf(selectedVoid);
			if (idx > 0) selectVoidBlock(chain[idx - 1]);
			return true;
		}
		return false;
	}

	// ── whole-block actions ────────────────────────────────────────────────

	function topLevelOf(el) {
		return topLevelBlockOf(surface, el);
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
		surface.focus({ preventScroll: true });
		return restoreSelection(surface, span);
	}

	function selectBlockRange(firstEl, lastEl) {
		const span = blockRangeSaved(firstEl, lastEl);
		if (!span) return false;
		surface.focus({ preventScroll: true });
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
		syncChrome();
	}

	function deleteBandTarget() {
		const extent = activeBand();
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
			surface.focus({ preventScroll: true });
		}
	}

	function onLangBlur() {
		commitLang();
	}

	// ── whole-block drag reorder ───────────────────────────────────────────

	function onGripPointerDown(event) {
		if (event.button !== 0) return;
		const extent = activeBand();
		if (!extent || !extent.topBlock || !extent.bandTarget || !extent.topBlock.isConnected) return;
		const fromIndex = reorderBlocksFor(extent.topBlock).indexOf(extent.topBlock);
		if (fromIndex === -1) return;
		event.preventDefault();
		dragState = {
			block: extent.topBlock,
			fromIndex,
			boundary: fromIndex,
			// A structure keeps the caret inside it across the move; an explicit
			// whole-block selection is re-stated on the moved block instead.
			isStructure: extent.kind === 'structure'
		};
		blockGrip.classList.add('is-dragging');
		hideToolbar();
		document.addEventListener('pointermove', onDragMove, true);
		document.addEventListener('pointerup', onDragEnd, true);
		document.addEventListener('pointercancel', onDragEnd, true);
	}

	function onDragMove(event) {
		if (!dragState) return;
		const blocks = reorderBlocksFor(dragState.block);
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
			// A structure is dragged by the caret inside it, so the caret has to
			// survive the move. Its document-wide block index shifts when whole
			// sections swap places, so the position is re-resolved against the
			// structure's own blocks instead.
			const blocksBefore = getEditableBlocks(surface);
			const caretBlock = saved ? blocksBefore[saved.focus.block] : null;
			const caretOffset = saved ? saved.focus.offset : 0;
			const innerIndex = state.isStructure && caretBlock && state.block.contains(caretBlock)
				? blocksBefore.filter(block => state.block.contains(block)).indexOf(caretBlock)
				: -1;
			const res = moveTopBlock(surface, state.block, state.boundary);
			if (res.changed) {
				ensureTrailingSpace();
				if (state.isStructure) {
					const innerAfter = getEditableBlocks(surface).filter(block => state.block.contains(block));
					const target = innerAfter[innerIndex] || innerAfter[0];
					if (target) placeCaret(target, caretOffset);
				} else if (selectedVoid === state.block || isObjectBlock(state.block)) selectVoidBlock(state.block);
				// Re-selecting the moved block keeps the band handles on what the
				// user just dragged, instead of dropping the chrome behind.
				else selectWholeBlock(state.block);
				pushHistory();
				emitChange('input');
			}
		}
		syncChrome();
	}

	// ── unified chrome sync ────────────────────────────────────────────────

	function syncChrome() {
		if (toolbar.dataset.mode === 'link') return;
		if (doc.activeElement === langInput) return;
		if (dragState) return;
		// A focus still inside the bar keeps its target: the style picker and the
		// delete button act on a block the caret has already left.
		const focusedStructure = structureTarget && structureBar.contains(doc.activeElement) ? structureTarget : null;
		const structure = resolveStructureTarget();
		applyStructureTarget(structure || focusedStructure);
		applyStructureFrame(pendingFrameEl);
	}

	// The structure the selection speaks for, resolved instead of painted so the
	// bar is touched once per sync rather than once per branch.
	function resolveStructureTarget() {
		if (selectedVoid && !selectedVoid.isConnected) selectedVoid = null;

		if (isPointerDown || menuState) {
			hideToolbar();
			hideBandHandles();
			// A gesture in progress keeps whatever the bar says: every sync here
			// would otherwise blank it for the duration of the press and rewrite it
			// on release — a blink for a target that never changed.
			return structureTarget;
		}

		const activeElement = doc.activeElement;
		const inStructureBar = structureBar.contains(activeElement);
		// Every branch below either owns an explicit extent — which keeps its own
		// handles and must not compete with a parent frame — or resolves the caret's
		// structure into these two. Reset here, set in the caret branches.
		pendingFrameEl = null;
		structureBand = null;
		if (!inStructureBar && activeElement !== surface && !surface.contains(activeElement)) {
			syncTableControls(null);
			selectedCellRange = null;
			clearVoidSelection();
			hideToolbar();
			hideBandHandles();
			currentExtent = { kind: 'none' };
			return null;
		}

		if (selectedVoid) {
			syncTableControls({ kind: 'whole-block', topBlock: selectedVoid });
			// Object selection has no inline extent: its own band handles are the
			// whole chrome. The extent below is what the grip and the × act on.
			hideToolbar();
			const extent = {
				kind: 'object-block',
				blockEl: selectedVoid,
				topBlock: selectedVoid,
				bandTarget: selectedVoid,
				blockKind: selectedVoid.tagName.toLowerCase(),
				// A section is taller than the screen; its band clamps to what is
				// visible, exactly as the caret's own frame does.
				clampBand: selectedVoid.classList.contains('nui-blocks-section')
			};
			currentExtent = extent;
			showBandHandles(extent);
			return selectedVoid;
		}

		// When the user moves focus into the sticky bar (e.g. typing a Section label
		// or opening the Card/Table style select), keep the target framed and its
		// bands intact instead of blinking them off.
		if (inStructureBar && structureTarget && structureTarget.isConnected) {
			hideToolbar();
			frameStructure(structureTarget, null);
			return structureTarget;
		}

		if (selectedCellRange && !selectedCellRange.isConnected) selectedCellRange = null;
		if (selectedCellRange) {
			// A table range owns the intent even if Chromium creates a caret during
			// pointer-up/click. Never let that caret reopen inline document chrome.
			currentExtent = { kind: 'none' };
			hideToolbar();
			hideBandHandles();
			syncTableControls(null);
			return null;
		}

		const saved = saveSelection(surface);
		const extent = detectSelectionExtent(surface, saved);
		currentExtent = extent;
		syncTableControls(extent);

		if (extent.kind === 'none') {
			hideToolbar();
			hideBandHandles();
			return null;
		}

		if (extent.kind === 'empty-caret') {
			hideToolbar();
			const structure = resolveSelectableBlock(extent.blockEl);
			frameStructure(structure, extent.blockEl);
			return structure;
		}

		if (extent.kind === 'block-caret') {
			const structure = resolveSelectableBlock(extent.blockEl);
			if (extent.topBlock && extent.topBlock.tagName === 'TABLE') {
				hideBandHandles();
				hideToolbar();
				return structure;
			}
			frameStructure(structure, extent.blockEl);
			hideToolbar();
			return structure;
		}

		hideBandHandles();

		if (extent.kind === 'whole-block') {
			if (extent.blockKind === 'table') {
				hideToolbar();
				showBandHandles(extent);
				return null;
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
			// A whole-block selection is a block selection: the bar names the same
			// thing the bands act on.
			return extent.bandTarget || null;
		}

		if (extent.kind === 'multi-block') {
			lastSelection = saved;
			syncToolbarState(querySelectionState(surface, saved));
			if (!extent.hasTable) renderContextRow(extent);
			toolbar.dataset.mode = extent.hasTable ? 'inline' : 'whole-block';
			positionToolbar(null, saved);
			toolbar.open = true;
			return null;
		}

		lastSelection = saved;
		syncToolbarState(querySelectionState(surface, saved));
		toolbar.dataset.mode = 'inline';
		positionToolbar(null, saved);
		toolbar.open = true;
		return null;
	}

	function onSelectionChange() {
		if (toolbar.dataset.mode === 'link') return;
		syncChrome();
		// The slash query lives in the text before the caret, so a caret move
		// can change it — the menu has to follow.
		if (menuState) checkSlashTrigger();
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
			surface.focus({ preventScroll: true });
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
		surface.focus({ preventScroll: true });
		const result = applyFormatToSelection(surface, saved, url ? 'link' : 'unlink', url || null);
		if (result.changed) {
			pushHistory(result.saved);
			emitChange('format');
		}
		closeLinkBar(false);
	}

	// ── slash command menu (Slice 2) ───────────────────────────────────────

	const slashMenu = doc.createElement('div');
	slashMenu.className = 'nde-slash-menu';
	slashMenu.setAttribute('role', 'listbox');
	slashMenu.setAttribute('aria-label', 'Block commands');

	chrome.appendChild(slashMenu);

	// { blockEl, slashRange, items, activeIndex }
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
		const rect = caretLineRect() || blockRect;
		if (!rect) return;
		const anchorLeft = (!menuState.slashRange || menuState.slashRange.start === 0) ? blockRect.left : rect.left;
		const anchorTop = rect.top;
		const anchorBottom = rect.bottom;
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
		positionMenu();
	}

	function closeMenu() {
		menuState = null;
		slashMenu.classList.remove('is-open');
		slashMenu.textContent = '';
	}

	function caretInsideCode() {
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0) return false;
		const node = sel.getRangeAt(0).startContainer;
		const el = node.nodeType === 1 ? node : node.parentElement;
		return Boolean(el && el.closest && el.closest('code'));
	}

	function commandsFor(blockEl, query = '') {
		const scope = nearestScope(blockEl, surface);
		return filterDocCommands(query).filter(command => commandAllowed(scope.kind, command.id));
	}

	function checkSlashTrigger(fromInput = false) {
		const saved = saveSelection(surface);
		if (!saved || !saved.collapsed) {
			if (menuState) closeMenu();
			return;
		}
		const blockEl = getEditableBlocks(surface)[saved.focus.block];
		if (!blockEl || blockEl.tagName === 'PRE' || blockEl.closest('code') || blockEl.closest('table') || caretInsideCode()) {
			if (menuState) closeMenu();
			return;
		}
		const textBeforeCaret = (blockEl.textContent || '').slice(0, saved.anchor.offset);
		// A menu opened by clicking the bottom `+` insert zone has no slash range;
		// keep it open while the caret stays in that empty line, and let typing
		// plain prose dismiss it seamlessly (or `/` transition into filtered search).
		if (menuState && !menuState.slashRange && !fromInput &&
			blockEl === menuState.blockEl && !textBeforeCaret.length) {
			return;
		}
		const hit = parseSlashTrigger(textBeforeCaret);
		if (!hit) {
			if (menuState) closeMenu();
			return;
		}
		const items = commandsFor(blockEl, hit.query);
		if (!items.length) {
			if (menuState) closeMenu();
			return;
		}
		openMenu({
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
			surface.focus({ preventScroll: true });
			if (restoreSelection(surface, { anchor: point, focus: point, collapsed: true })) return;
		}
		surface.focus({ preventScroll: true });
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
		if (!res || !res.changed) {
			if (res && res.message) {
				console.warn('[nui-doc-editor]', res.message);
				host.dispatchEvent(new CustomEvent('nui-doc-notice', {
					bubbles: true,
					detail: { message: res.message }
				}));
			}
			syncChrome();
			return;
		}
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
			saved: savedOverride ?? saveSelection(surface),
			edited: documentEdited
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
		entry.edited = true;
		documentEdited = true;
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
		documentEdited = entry.edited === true;
		clearVoidSelection();
		selectedCellRange = null;
		ensureTrailingSpace();
		surface.focus({ preventScroll: true });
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
		refreshGapZones();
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
		for (const p of surface.querySelectorAll('p[data-nde-insertion]')) {
			if (!isEmptyParagraph(p)) p.removeAttribute('data-nde-insertion');
		}
		cleanupGhostBlockquotes();
		ensureTrailingSpace();
		pendingInput = true;
		if (inputTimer) clearTimeout(inputTimer);
		inputTimer = setTimeout(flushInput, INPUT_FLUSH_DELAY);
		checkSlashTrigger(true);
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
			const path = wrapper.getAttribute('data-mb-path');
			for (const button of [...wrapper.querySelectorAll('.nui-code-copy')]) button.remove();
			// The renderer emits both shapes; a wrapper that already holds the block
			// only needs the component out of the way.
			if (!script) {
				const kids = [...wrapper.childNodes];
				const pre = wrapper.querySelector('pre');
				if (pre && path) pre.setAttribute('data-mb-path', path);
				wrapper.replaceWith(...kids);
				continue;
			}
			const lang = script.getAttribute('data-lang');
			const pre = doc.createElement('pre');
			const code = doc.createElement('code');
			if (path) pre.setAttribute('data-mb-path', path);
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
		const topBlock = blockEl ? nearestTopBlock(blockEl, surface) : null;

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

	function constrainPaste(container, scope) {
		const allowed = [];
		const rejected = [];
		const collectAllowed = node => {
			const kind = classifyElement(node);
			if (kind && canInsert(scope.kind, kind)) {
				allowed.push(node);
				return;
			}
			rejected.push(kind || node.tagName.toLowerCase());
			for (const child of [...node.children]) collectAllowed(child);
		};
		for (const node of [...container.children]) collectAllowed(node);
		if (!allowed.length && container.textContent.trim()) {
			const p = doc.createElement('p');
			p.textContent = container.textContent.trim();
			allowed.push(p);
		}
		container.replaceChildren(...allowed);
		if (rejected.length) {
			console.warn(`[nui-doc-editor] paste adapted to ${scope.kind} containment`, [...new Set(rejected)]);
		}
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
		constrainPaste(temp, nearestScope(range.startContainer, surface));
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
			surface.focus({ preventScroll: true });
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
		if (event.altKey && !mod && event.key === 'ArrowUp') {
			const block = currentBlock();
			const target = block ? resolveSelectableBlock(block) : structureTarget;
			const chain = target ? ancestorChain(target) : [];
			const idx = chain.indexOf(target);
			if (idx > 0) {
				event.preventDefault();
				selectVoidBlock(chain[idx - 1]);
				return;
			}
		}
		if (event.key === 'Escape') {
			if (toolbar.dataset.mode === 'link') { closeLinkBar(true); return; }
			const toolbarWasOpen = toolbar.open;
			hideToolbar();
			// With nothing open to dismiss, Escape arms a one-shot Tab inside lists
			// and tables (WCAG 2.1.2). Elsewhere, it steps the highlight up one
			// container level so parent structures stay reachable from the keyboard.
			if (!toolbarWasOpen) {
				const block = currentBlock();
				if (block && (block.tagName === 'LI' || block.tagName === 'TD' || block.tagName === 'TH')) {
					tabEscapeArmed = true;
				} else if (block) {
					const target = resolveSelectableBlock(block);
					const chain = target ? ancestorChain(target) : [];
					const idx = chain.indexOf(target);
					if (idx > 0) {
						event.preventDefault();
						selectVoidBlock(chain[idx - 1]);
					}
				}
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
		removeEmptyInsertions();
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
		if (related && (chrome.contains(related) || structureBar.contains(related))) return;
		removeEmptyInsertions();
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
		const container = event.target;
		if (container !== surface && !container.matches('.nui-blocks-section, .nui-blocks-col, .nui-blocks-block')) return;
		const sel = window.getSelection();
		if (sel && !sel.isCollapsed) return;
		for (const table of [...container.children].filter(child => child.tagName === 'TABLE')) {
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
		if (!isPointerDown) return;
		isPointerDown = false;
		syncChrome();
	}

	function onViewportChange() {
		syncChrome();
		if (menuState) positionMenu();
	}

	// Blocks move when the surface re-measures — a width change, a late image, a font
	// swap. The gaps are measured from the blocks, so they follow here; scrolling needs
	// no recompute, because an overlay in the surface's own space scrolls with it.
	function onLayoutChange() {
		positionGapZones();
		syncFrameTags();
		onViewportChange();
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

	// The menu is chrome: a mousedown on it must not move the caret out of the
	// surface, or the command would lose its target.
	function keepCaret(event) {
		event.preventDefault();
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
	surface.addEventListener('pointermove', onSurfacePointerMove);
	surface.addEventListener('pointerleave', onSurfacePointerLeave);
	surface.addEventListener('click', onSurfaceClick);
	surface.addEventListener('blur', onSurfaceBlur);
	surface.addEventListener('focus', onSurfaceFocus);

	linkInput.addEventListener('keydown', onLinkKeyDown);
	linkInput.addEventListener('input', onLinkInput);

	langInput.addEventListener('keydown', onLangKeyDown);
	langInput.addEventListener('blur', onLangBlur);

	sourceEditor.addEventListener('input', onSourceInput);

	structureBar.addEventListener('mousedown', onStructureBarMouseDown);
	structureBar.addEventListener('click', onStructureBarClick);
	structureBar.addEventListener('nui-change', absorbBarNuiEvent);
	structureBar.addEventListener('nui-input', absorbBarNuiEvent);
	structureBar.addEventListener('nui-open', absorbBarNuiEvent);
	structureBar.addEventListener('nui-close', absorbBarNuiEvent);
	structureBar.addEventListener('nui-clear', absorbBarNuiEvent);

	secLabelInput.addEventListener('keydown', onSectionLabelKeyDown);
	secLabelInput.addEventListener('blur', onSectionLabelCommit);
	barLangInput.addEventListener('keydown', onBarLangKeyDown);
	barLangInput.addEventListener('blur', onBarLangCommit);

	cardSelectWrap.addEventListener('nui-change', onCardStyleChange);
	cardSelect.addEventListener('change', onCardStyleChange);
	tableSelectWrap.addEventListener('nui-change', onTableStyleChange);
	tableSelect.addEventListener('change', onTableStyleChange);
	densitySelectWrap.addEventListener('nui-change', onDensityChange);
	densitySelect.addEventListener('change', onDensityChange);

	zonesLayer.addEventListener('pointermove', onZonesPointerMove);
	zonesLayer.addEventListener('pointerleave', onZonesPointerLeave);
	zonesLayer.addEventListener('mousedown', onZonesMouseDown);
	zonesLayer.addEventListener('click', onZonesClick);

	toolbar.addEventListener('pointerdown', captureSelection);
	toolbar.addEventListener('mousedown', keepSelection);
	toolbar.addEventListener('click', onToolbarClick);

	blockGrip.addEventListener('pointerdown', onGripPointerDown);
	blockDel.addEventListener('mousedown', keepCaret);
	blockDel.addEventListener('click', deleteBandTarget);

	slashMenu.addEventListener('mousedown', keepCaret);
	slashMenu.addEventListener('mousemove', onMenuMove);
	slashMenu.addEventListener('click', onMenuClick);

	function onDocPointerDown(event) {
		if (toolbar.dataset.mode === 'link' && !toolbar.contains(event.target)) {
			closeLinkBar(false);
		}
		if (menuState && !slashMenu.contains(event.target)) closeMenu();
	}

	document.addEventListener('selectionchange', onSelectionChange);
	document.addEventListener('pointerdown', onDocPointerDown);
	document.addEventListener('pointerup', onPointerUp);
	document.addEventListener('pointercancel', onPointerUp);
	window.addEventListener('resize', onLayoutChange);
	window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });

	const resizeObserver = typeof window.ResizeObserver === 'function'
		? new window.ResizeObserver(onLayoutChange)
		: null;
	if (resizeObserver) resizeObserver.observe(host);

	ensureTrailingSpace();
	history = [{ html: snapshotHtml(), saved: null }];
	historyIndex = 0;
	renderBreadcrumb(null);

	// ── public surface ─────────────────────────────────────────────────────

	function showVisualSurface() {
		sourceMode = false;
		sourceEditor.hidden = true;
		surface.hidden = false;
		chrome.hidden = false;
		sourceToggle.setAttribute('aria-pressed', 'false');
		sourceToggle.setAttribute('aria-label', 'Edit Markdown source');
		sourceToggle.setAttribute('title', 'Edit Markdown source');
		delete host.dataset.ndeSource;
		// Zones are measured against host/surface rects; while the surface was
		// hidden every measurement collapsed to zero.
		refreshGapZones();
	}

	function sourceEditorValue() {
		return sourceEditor.value.replace(/\r\n|\r|\n/g, sourceEol);
	}

	function setSourceMode(active) {
		const next = Boolean(active);
		if (next === sourceMode) return;
		if (next) {
			flushInput();
			closeLinkBar(false);
			closeMenu();
			applyHoverTarget(null);
			sourceBeforeEdit = serialize();
			sourceEol = sourceBeforeEdit.includes('\r\n') ? '\r\n' : sourceBeforeEdit.includes('\r') ? '\r' : '\n';
			sourceEditor.value = sourceBeforeEdit;
			sourceMode = true;
			sourceEditor.hidden = false;
			surface.hidden = true;
			chrome.hidden = true;
			sourceToggle.setAttribute('aria-pressed', 'true');
			sourceToggle.setAttribute('aria-label', 'Return to visual editor');
			sourceToggle.setAttribute('title', 'Return to visual editor');
			host.dataset.ndeSource = 'true';
			applyStructureTarget(null);
			sourceEditor.focus();
			return;
		}
		const changed = sourceEditorValue() !== sourceBeforeEdit;
		const nextSource = sourceEditorValue();
		showVisualSurface();
		if (changed) {
			load(nextSource);
			emitChange('source');
		} else {
			surface.focus({ preventScroll: true });
			syncChrome();
		}
	}

	function setProfile(value) {
		const next = String(value || '').toLowerCase();
		if (!['web', 'print', 'slides'].includes(next)) {
			throw new RangeError(`Unknown document profile "${value}"; expected web, print or slides`);
		}
		profile = next;
		for (const [id, btn] of profileButtons) {
			btn.setAttribute('aria-pressed', id === next ? 'true' : 'false');
		}
		host.dataset.ndeProfile = next;
		positionGapZones();
		host.dispatchEvent(new CustomEvent('nui-profile-change', {
			bubbles: true,
			detail: { profile: next }
		}));
	}

	function setDensity(value) {
		const next = String(value || '').toLowerCase();
		if (!Object.prototype.hasOwnProperty.call(DENSITY_SPECS, next)) {
			throw new RangeError(`Unknown editor density "${value}"; expected compact, cozy or touch`);
		}
		density = next;
		host.dataset.ndeDensity = next;
		setSelectValue(densitySelectWrap, densitySelect, next);
		positionGapZones();
		syncChrome();
		host.dispatchEvent(new CustomEvent('nui-density-change', {
			bubbles: true,
			detail: { density: next }
		}));
	}

	function onDensityChange() {
		const next = getSelectValue(densitySelectWrap, densitySelect);
		if (next && next !== density && Object.prototype.hasOwnProperty.call(DENSITY_SPECS, next)) {
			setDensity(next);
		}
	}

	function onSourceInput() {
		emitChange('source');
	}

	function onSourceToggle() {
		setSourceMode(!sourceMode);
	}

	function load(markdown) {
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		pendingInput = false;
		showVisualSurface();
		closeLinkBar(false);
		closeMenu();
		destroyTableEditors();
		sourceText = String(markdown ?? '');
		documentEdited = false;
		sourceEditor.value = sourceText;
		surface.innerHTML = markdownToHtml(sourceText, { frontmatter: 'strip', sourceMap: true });
		toEditableBlocks(surface);
		ensureTrailingSpace();
		sourceContext = createSourceContext(sourceText, { surface });
		refreshGapZones();
		lastLossSignature = '';
		history = [{ html: snapshotHtml(), saved: null }];
		historyIndex = 0;
		lastSelection = null;
		currentExtent = { kind: 'none' };
		structureFrameEl = null;
		structureBand = null;
		crumbTrail = [];
		renderedCrumbKey = null;
		applyHoverTarget(null);
		clearVoidSelection();
		selectedCellRange = null;
		hideToolbar();
		hideBandHandles();
		syncChrome();
	}

	function serialize() {
		if (sourceMode) return sourceEditorValue();
		flushInput();
		const result = serializeDocumentDetailed(surface, sourceContext);
		const signature = JSON.stringify(result.losses);
		if (signature !== lastLossSignature) {
			lastLossSignature = signature;
			if (result.losses.length) {
				console.warn('[nui-doc-editor] unsupported edits kept their source bytes', result.losses);
				host.dispatchEvent(new CustomEvent('nui-doc-losses', {
					bubbles: true,
					detail: { losses: result.losses }
				}));
			}
		}
		return result.markdown;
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
		surface.removeEventListener('pointermove', onSurfacePointerMove);
		surface.removeEventListener('pointerleave', onSurfacePointerLeave);
		surface.removeEventListener('click', onSurfaceClick);
		surface.removeEventListener('blur', onSurfaceBlur);
		surface.removeEventListener('focus', onSurfaceFocus);

		linkInput.removeEventListener('keydown', onLinkKeyDown);
		linkInput.removeEventListener('input', onLinkInput);

		langInput.removeEventListener('keydown', onLangKeyDown);
		langInput.removeEventListener('blur', onLangBlur);

		sourceEditor.removeEventListener('input', onSourceInput);

		structureBar.removeEventListener('mousedown', onStructureBarMouseDown);
		structureBar.removeEventListener('click', onStructureBarClick);
		structureBar.removeEventListener('nui-change', absorbBarNuiEvent);
		structureBar.removeEventListener('nui-input', absorbBarNuiEvent);
		structureBar.removeEventListener('nui-open', absorbBarNuiEvent);
		structureBar.removeEventListener('nui-close', absorbBarNuiEvent);
		structureBar.removeEventListener('nui-clear', absorbBarNuiEvent);

		secLabelInput.removeEventListener('keydown', onSectionLabelKeyDown);
		secLabelInput.removeEventListener('blur', onSectionLabelCommit);
		barLangInput.removeEventListener('keydown', onBarLangKeyDown);
		barLangInput.removeEventListener('blur', onBarLangCommit);

		cardSelectWrap.removeEventListener('nui-change', onCardStyleChange);
		cardSelect.removeEventListener('change', onCardStyleChange);
		tableSelectWrap.removeEventListener('nui-change', onTableStyleChange);
		tableSelect.removeEventListener('change', onTableStyleChange);
		densitySelectWrap.removeEventListener('nui-change', onDensityChange);
		densitySelect.removeEventListener('change', onDensityChange);

		zonesLayer.removeEventListener('pointermove', onZonesPointerMove);
		zonesLayer.removeEventListener('pointerleave', onZonesPointerLeave);
		zonesLayer.removeEventListener('mousedown', onZonesMouseDown);
		zonesLayer.removeEventListener('click', onZonesClick);

		toolbar.removeEventListener('pointerdown', captureSelection);
		toolbar.removeEventListener('mousedown', keepSelection);
		toolbar.removeEventListener('click', onToolbarClick);

		blockGrip.removeEventListener('pointerdown', onGripPointerDown);
		blockDel.removeEventListener('mousedown', keepCaret);
		blockDel.removeEventListener('click', deleteBandTarget);

		slashMenu.removeEventListener('mousedown', keepCaret);
		slashMenu.removeEventListener('mousemove', onMenuMove);
		slashMenu.removeEventListener('click', onMenuClick);

		// An in-flight drag outlives its own listeners otherwise.
		document.removeEventListener('pointermove', onDragMove, true);
		document.removeEventListener('pointerup', onDragEnd, true);
		document.removeEventListener('pointercancel', onDragEnd, true);
		dragState = null;

		closeMenu();
		hideBandHandles();
		applyStructureFrame(null);
		applyHoverTarget(null);
		structureBand = null;
		crumbTrail = [];
		clearVoidSelection();
		destroyTableEditors();

		document.removeEventListener('selectionchange', onSelectionChange);
		document.removeEventListener('pointerdown', onDocPointerDown);
		document.removeEventListener('pointerup', onPointerUp);
		document.removeEventListener('pointercancel', onPointerUp);
		window.removeEventListener('resize', onLayoutChange);
		window.removeEventListener('scroll', onViewportChange, true);

		structureBar.remove();
		surface.remove();
		sourceEditor.remove();
		chrome.remove();
	}

	return {
		load, serialize, undo, redo, destroy, setSourceMode, setProfile, setDensity,
		getProfile: () => profile,
		getDensity: () => density,
		isSourceMode: () => sourceMode
	};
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

	setSourceMode(active) {
		if (this._editor) this._editor.setSourceMode(active);
	}

	isSourceMode() {
		return this._editor ? this._editor.isSourceMode() : false;
	}

	setProfile(profile) {
		if (this._editor) this._editor.setProfile(profile);
	}

	getProfile() {
		return this._editor ? this._editor.getProfile() : 'web';
	}

	setDensity(density) {
		if (this._editor) this._editor.setDensity(density);
	}

	getDensity() {
		return this._editor ? this._editor.getDensity() : 'compact';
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
