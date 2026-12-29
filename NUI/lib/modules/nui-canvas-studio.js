/*
	<nui-canvas-studio> — a standalone, ratio-native canvas studio.

	One rule everywhere: a page is a ratio-native surface (short edge = 1000 viewBox units)
	and every item on it is a placed box holding Markdown flow or an image. There is no
	flow/canvas hybrid, no host document to negotiate with and no DOM-derived state: the
	element owns a plain `pages[] → boxes[]` model, so undo/redo, page operations and
	serialisation are deterministic.

	Source format is standard MD-Blocks: frontmatter `title` / `surface`, pages separated by
	a root-level `---`, one `<!-- mb:section data:surface="…" -->` per page, and one
	`<!-- mb:block data:box=[x,y,w,h] … -->` per box.
*/

import { makeContextButton, makeContextSeparator } from './nui-context-toolbar.js';
import { domToMarkdown } from './nui-doc-inline.js';
import { markdownToHtml } from '../../markdown.js';
import '../../md-blocks.js';

// md-blocks.js is a UMD factory — it publishes its API on `globalThis.MDBlocks` rather than
// through ESM named exports, so the side-effect import above is what makes `parse` reachable.
const MD_BLOCKS = globalThis.MDBlocks;
if (!MD_BLOCKS || typeof MD_BLOCKS.parse !== 'function') {
	throw new Error('nui-canvas-studio: NUI/md-blocks.js did not publish MDBlocks.parse');
}
const parseMdBlocks = (source, options) => MD_BLOCKS.parse(source, options);

export const SURFACE_VIEWBOXES = Object.freeze({
	'16:9:landscape': Object.freeze({ w: 1778, h: 1000 }),
	'16:9:portrait': Object.freeze({ w: 1000, h: 1778 }),
	'a4:portrait': Object.freeze({ w: 1000, h: 1414 }),
	'a4:landscape': Object.freeze({ w: 1414, h: 1000 }),
	'letter:portrait': Object.freeze({ w: 1000, h: 1294 }),
	'letter:landscape': Object.freeze({ w: 1294, h: 1000 })
});

const SURFACES = Object.freeze([
	Object.freeze({ key: '16:9:landscape', label: '16:9 Landscape', token: '16:9 landscape' }),
	Object.freeze({ key: '16:9:portrait', label: '16:9 Portrait', token: '16:9 portrait' }),
	Object.freeze({ key: 'a4:portrait', label: 'A4 Portrait', token: 'a4 portrait' }),
	Object.freeze({ key: 'a4:landscape', label: 'A4 Landscape', token: 'a4 landscape' }),
	Object.freeze({ key: 'letter:portrait', label: 'Letter Portrait', token: 'letter portrait' }),
	Object.freeze({ key: 'letter:landscape', label: 'Letter Landscape', token: 'letter landscape' })
]);

const ZOOM_OPTIONS = Object.freeze([
	Object.freeze({ value: 'fit', label: 'Fit' }),
	Object.freeze({ value: '50', label: '50%' }),
	Object.freeze({ value: '75', label: '75%' }),
	Object.freeze({ value: '100', label: '100%' })
]);

const SNAP_GRID = 20;
const SNAP_THRESHOLD = 14;
const MIN_W = 80;
const MIN_H = 60;
const DRAG_THRESHOLD = 3;
const OVERFLOW_SLACK = 2;
const PILL_GAP = 10;
const HISTORY_LIMIT = 120;
const DEFAULT_SURFACE = '16:9:landscape';
const DEFAULT_TITLE = 'Untitled';

const HANDLE_DIRECTIONS = ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'];

// Every icon below is a symbol that exists in NUI/assets/material-icons-sprite.svg.
const DOCK_PRESETS = Object.freeze([
	Object.freeze({ id: 'heading', icon: 'format_size', label: 'Heading' }),
	Object.freeze({ id: 'card', icon: 'article', label: 'Card' }),
	Object.freeze({ id: 'stat', icon: 'analytics', label: 'Stat' }),
	Object.freeze({ id: 'quote', icon: 'format_quote', label: 'Quote' }),
	Object.freeze({ id: 'table', icon: 'table_view', label: 'Table' }),
	Object.freeze({ id: 'image', icon: 'image', label: 'Image' })
]);

const BOX_PRESETS = Object.freeze({
	heading: Object.freeze({
		w: 900, h: 180,
		attrs: Object.freeze({ fill: 'none', pad: 'sm' }),
		markdown: '# Headline\n\nA short subtitle that frames the idea.'
	}),
	card: Object.freeze({
		w: 560, h: 320,
		attrs: Object.freeze({ fill: 'card', border: 'subtle', shadow: 'sm', radius: 'md', pad: 'md' }),
		markdown: '### Card Title\n\nSupporting copy that explains what this card holds.'
	}),
	stat: Object.freeze({
		w: 360, h: 240,
		attrs: Object.freeze({ fill: 'subtle', border: 'subtle', radius: 'md', align: 'center', valign: 'center', pad: 'md' }),
		markdown: '# 99.9%\n\nKey metric caption'
	}),
	quote: Object.freeze({
		w: 760, h: 180,
		attrs: Object.freeze({ fill: 'accent', radius: 'md', align: 'center', valign: 'center', pad: 'md' }),
		markdown: '> Key insight worth remembering.'
	}),
	table: Object.freeze({
		w: 700, h: 300,
		attrs: Object.freeze({ fill: 'card', border: 'subtle', radius: 'md', pad: 'sm' }),
		markdown: '| Column | Column | Column |\n| --- | --- | --- |\n| Row one | Value | Value |\n| Row two | Value | Value |\n| Row three | Value | Value |'
	}),
	image: Object.freeze({
		w: 600, h: 360,
		attrs: Object.freeze({ fill: 'subtle', border: 'subtle', radius: 'md', pad: 'sm', fit: 'contain' }),
		markdown: '',
		kind: 'image'
	})
});

const FILL_OPTIONS = [
	{ value: 'none', label: 'None' },
	{ value: 'subtle', label: 'Subtle' },
	{ value: 'card', label: 'Card' },
	{ value: 'accent', label: 'Accent' },
	{ value: 'scrim', label: 'Scrim' },
	{ value: 'inverted', label: 'Inverted' }
];
const RADIUS_OPTIONS = [
	{ value: 'none', label: 'None', token: '0' },
	{ value: 'sm', label: 'Small', token: 'S' },
	{ value: 'md', label: 'Medium', token: 'M' },
	{ value: 'lg', label: 'Large', token: 'L' },
	{ value: 'pill', label: 'Pill', token: 'Pill' }
];
const BORDER_OPTIONS = [{ value: 'none', label: 'None' }, { value: 'subtle', label: 'Subtle' }, { value: 'strong', label: 'Strong' }];
const SHADOW_OPTIONS = [
	{ value: 'none', label: 'None' },
	{ value: 'sm', label: 'Small', token: 'Soft' },
	{ value: 'md', label: 'Medium', token: 'Lift' }
];
const PAD_OPTIONS = [
	{ value: 'none', label: 'None', token: '0' },
	{ value: 'sm', label: 'Small', token: 'S' },
	{ value: 'md', label: 'Medium', token: 'M' },
	{ value: 'lg', label: 'Large', token: 'L' }
];
const MODE_OPTIONS = [{ value: 'auto', label: 'Auto' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }];
const FIT_OPTIONS = [{ value: 'contain', label: 'Contain' }, { value: 'cover', label: 'Cover' }];
const ALIGN_OPTIONS = [
	{ value: 'start', label: 'Start', icon: 'format_align_left' },
	{ value: 'center', label: 'Center', icon: 'format_align_center' },
	{ value: 'end', label: 'End', icon: 'format_align_right' }
];
// The sprite carries no vertical-align family, so those three glyphs are drawn in CSS.
const VALIGN_OPTIONS = [
	{ value: 'start', label: 'Start', glyph: 'vstart' },
	{ value: 'center', label: 'Center', glyph: 'vcenter' },
	{ value: 'end', label: 'End', glyph: 'vend' }
];
const MULTI_ALIGN_OPTIONS = [
	{ id: 'left', label: 'Align left', icon: 'format_align_left' },
	{ id: 'center', label: 'Center horizontally', icon: 'format_align_center' },
	{ id: 'right', label: 'Align right', icon: 'format_align_right' },
	{ id: 'top', label: 'Align top', glyph: 'vstart' },
	{ id: 'middle', label: 'Center vertically', glyph: 'vcenter' },
	{ id: 'bottom', label: 'Align bottom', glyph: 'vend' }
];

// The box attributes the format round-trips, in the order they are written.
const STYLE_FIELDS = ['fill', 'radius', 'border', 'shadow', 'pad', 'align', 'valign', 'mode', 'fit'];

const SURFACE_TOKEN_RE = /^(16[:x]9|a4|letter)[\s:/-]*(landscape|portrait)?$/;
const DEFAULT_ORIENTATION = Object.freeze({ '16:9': 'landscape', a4: 'portrait', letter: 'portrait' });
const IMAGE_MD_RE = /!\[[^\]]*\]\(/;

function cloneState(state) {
	return structuredClone(state);
}

export function parseBoxAttr(raw) {
	if (raw == null) return null;
	let parts;
	if (Array.isArray(raw)) parts = raw;
	else if (typeof raw === 'string') {
		const text = raw.trim();
		if (!text) return null;
		parts = text.replace(/[[\]]/g, '').split(/[\s,]+/).filter(Boolean);
	} else return null;
	if (parts.length !== 4) return null;
	const box = [];
	for (const part of parts) {
		const value = typeof part === 'number' ? part : Number(String(part).trim());
		if (!Number.isFinite(value)) return null;
		box.push(Math.round(value));
	}
	return box;
}

function normalizeSurfaceKey(raw) {
	const text = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\s+/g, ' ');
	if (!text) return null;
	if (Object.prototype.hasOwnProperty.call(SURFACE_VIEWBOXES, text)) return text;
	const match = SURFACE_TOKEN_RE.exec(text);
	if (!match) return null;
	const surface = match[1].replace('x', ':');
	const orientation = match[2] || DEFAULT_ORIENTATION[surface];
	const key = `${surface}:${orientation}`;
	return Object.prototype.hasOwnProperty.call(SURFACE_VIEWBOXES, key) ? key : null;
}

function surfaceToken(key) {
	const entry = SURFACES.find(item => item.key === key);
	return entry ? entry.token : '16:9 landscape';
}

function surfaceLabel(key) {
	const entry = SURFACES.find(item => item.key === key);
	return entry ? entry.label : key;
}

function serializeAttrValue(value) {
	if (typeof value === 'number') return String(value);
	if (typeof value === 'boolean') return value ? 'true' : 'false';
	const text = String(value);
	return /^[A-Za-z0-9_.:-]+$/.test(text) ? text : JSON.stringify(text);
}

function makeBox(partial) {
	return {
		id: partial.id,
		box: partial.box ? [...partial.box] : null,
		z: partial.z == null ? null : partial.z,
		group: partial.group == null ? null : String(partial.group),
		lock: partial.lock === true,
		fill: partial.fill || null,
		radius: partial.radius || null,
		border: partial.border || null,
		shadow: partial.shadow || null,
		pad: partial.pad || null,
		align: partial.align || null,
		valign: partial.valign || null,
		mode: partial.mode || null,
		fit: partial.fit || null,
		kind: partial.kind === 'image' ? 'image' : null,
		markdown: typeof partial.markdown === 'string' ? partial.markdown : ''
	};
}

function readBlockBox(node, id) {
	const attrs = node.attrs || {};
	const box = makeBox({ id, box: parseBoxAttr(attrs['data:box']), markdown: node.markdown || '' });
	const z = attrs['data:z'];
	if (z !== undefined && z !== null && Number.isFinite(Number(z))) box.z = Math.round(Number(z));
	if (attrs['data:group'] !== undefined && attrs['data:group'] !== null && attrs['data:group'] !== '') {
		box.group = String(attrs['data:group']);
	}
	box.lock = attrs['data:lock'] === true || attrs['data:lock'] === 'true';
	for (const field of STYLE_FIELDS) {
		const value = attrs[`data:${field}`];
		if (value !== undefined && value !== null && value !== '') box[field] = String(value);
	}
	const preset = node.preset != null ? String(node.preset) : (attrs.preset != null ? String(attrs.preset) : '');
	if (preset.split(':')[0] === 'image') box.kind = 'image';
	return box;
}

function fallbackBox(viewBox, index, origin) {
	const margin = 60;
	const width = Math.max(MIN_W, viewBox.w - margin * 2);
	const height = Math.max(MIN_H, Math.round(viewBox.h * 0.2));
	return [margin, Math.min(origin + index * (height + SNAP_GRID), Math.max(margin, viewBox.h - height - margin)), width, height];
}

function hasImage(box) {
	return IMAGE_MD_RE.test(box.markdown || '');
}

function snippetOf(markdown) {
	const line = String(markdown || '').split('\n').map(part => part.trim()).find(Boolean);
	if (!line) return '';
	return line
		.replace(/^#{1,6}\s*/, '')
		.replace(/^[>*+-]\s*/, '')
		.replace(/^\|/, '')
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[*_`]/g, '')
		.trim();
}

function snapEdge(value, candidates, disableSnap) {
	if (disableSnap) return { value: Math.round(value), guide: null };
	let best = null;
	for (const candidate of candidates) {
		const delta = Math.abs(candidate - value);
		if (delta > SNAP_THRESHOLD) continue;
		if (!best || delta < best.delta) best = { delta, candidate };
	}
	if (best) return { value: Math.round(best.candidate), guide: best.candidate };
	return { value: Math.round(value / SNAP_GRID) * SNAP_GRID, guide: null };
}

function snapAxis(raw, size, candidates, disableSnap) {
	if (disableSnap) return { value: Math.round(raw), guide: null };
	let best = null;
	for (const offset of [0, size / 2, size]) {
		const edge = raw + offset;
		for (const candidate of candidates) {
			const shift = candidate - edge;
			if (Math.abs(shift) > SNAP_THRESHOLD) continue;
			if (!best || Math.abs(shift) < Math.abs(best.shift)) best = { shift, guide: candidate };
		}
	}
	if (best) return { value: Math.round(raw + best.shift), guide: best.guide };
	return { value: Math.round(raw / SNAP_GRID) * SNAP_GRID, guide: null };
}

class NuiCanvasStudio extends HTMLElement {
	constructor() {
		super();
		this.state = { title: DEFAULT_TITLE, surface: DEFAULT_SURFACE, nextId: 1, pages: [{ surface: DEFAULT_SURFACE, boxes: [] }] };
		this.activePage = 0;
		this.zoom = 'fit';
		this.scale = 1;
		this.selection = new Set();
		this.editingId = null;
		this.sourceMode = false;
		this.gesture = null;
		this.undoStack = [];
		this.redoStack = [];
		this.built = false;
		this.destroyed = false;
		this.els = {};
		this.boxElements = new Map();
		this.frames = new Map();
		this.popoverOpeners = new Map();
		this.popover = null;
		this.openPopoverId = null;
		this.guideEls = [];
		this.marqueeEl = null;
		this.sizeBadge = null;
		this.resizeObserver = null;
		this.imageTargetId = null;
		this.pendingGuides = [];
		this.lastActive = false;
		this.onDocumentPointerDown = this.onDocumentPointerDown.bind(this);
		this.onDocumentKeyDown = this.onDocumentKeyDown.bind(this);
		this.onGestureMove = this.onGestureMove.bind(this);
		this.onGestureUp = this.onGestureUp.bind(this);
	}

	// ── lifecycle ──────────────────────────────────────────────────────────

	connectedCallback() {
		if (this.destroyed) return;
		if (this.built) {
			this.attachDocument();
			return;
		}
		const seed = this.querySelector('script[type="text/markdown"]');
		const markdown = seed ? seed.textContent : null;
		this.build();
		this.load(markdown == null ? '' : markdown, { resetHistory: true });
	}

	disconnectedCallback() {
		this.detach();
	}

	destroy() {
		if (this.destroyed) return;
		this.detach();
		this.destroyed = true;
		this.built = false;
		this.textContent = '';
		this.els = {};
		this.boxElements.clear();
		this.frames.clear();
		this.popoverOpeners.clear();
	}

	build() {
		const doc = this.ownerDocument;
		this.textContent = '';

		const root = doc.createElement('div');
		root.className = 'ncs-root';

		// top bar
		const topbar = doc.createElement('div');
		topbar.className = 'ncs-topbar';

		const left = doc.createElement('div');
		left.className = 'ncs-topbar-group';
		this.els.undo = this.iconButton('undo', 'Undo', 'data-ncs-act', 'undo');
		this.els.redo = this.iconButton('redo', 'Redo', 'data-ncs-act', 'redo');
		this.els.pageIndicator = doc.createElement('span');
		this.els.pageIndicator.className = 'ncs-page-indicator';
		this.els.pageIndicator.setAttribute('aria-live', 'polite');
		left.append(this.els.undo, this.els.redo, this.els.pageIndicator);

		const center = doc.createElement('div');
		center.className = 'ncs-topbar-group ncs-topbar-center';
		this.els.surfaceSelect = this.select('Page surface', SURFACES.map(item => ({ value: item.key, label: item.label })));
		this.els.zoomSelect = this.select('Zoom', ZOOM_OPTIONS.map(item => ({ value: item.value, label: item.label })));
		center.append(this.els.surfaceSelect, this.els.zoomSelect);

		const right = doc.createElement('div');
		right.className = 'ncs-topbar-group';
		this.els.sourceButton = this.iconButton('code', 'Source', 'data-ncs-act', 'source');
		this.els.sourceButton.setAttribute('aria-pressed', 'false');
		right.append(this.els.sourceButton);

		topbar.append(left, center, right);

		// body
		const body = doc.createElement('div');
		body.className = 'ncs-body';

		const rail = doc.createElement('aside');
		rail.className = 'ncs-rail';
		rail.setAttribute('aria-label', 'Pages');
		this.els.railList = doc.createElement('div');
		this.els.railList.className = 'ncs-rail-list';
		this.els.newPage = doc.createElement('button');
		this.els.newPage.type = 'button';
		this.els.newPage.className = 'ncs-new-page';
		this.els.newPage.setAttribute('data-ncs-act', 'new-page');
		const newIcon = doc.createElement('nui-icon');
		newIcon.setAttribute('name', 'add');
		const newLabel = doc.createElement('span');
		newLabel.textContent = 'New Page';
		this.els.newPage.append(newIcon, newLabel);
		rail.append(this.els.railList, this.els.newPage);

		const stage = doc.createElement('div');
		stage.className = 'ncs-stage';
		this.els.stage = stage;
		this.els.scroll = doc.createElement('div');
		this.els.scroll.className = 'ncs-scroll';
		this.els.surface = doc.createElement('div');
		this.els.surface.className = 'ncs-surface';
		this.els.surface.setAttribute('role', 'application');
		this.els.surface.setAttribute('aria-label', 'Page canvas');
		this.els.scroll.append(this.els.surface);

		this.els.chrome = doc.createElement('div');
		this.els.chrome.className = 'ncs-chrome';

		this.els.pill = doc.createElement('nui-context-toolbar');
		this.els.pill.className = 'ncs-pill';
		this.els.chrome.append(this.els.pill);

		this.els.dock = doc.createElement('div');
		this.els.dock.className = 'ncs-dock';
		this.els.dock.setAttribute('role', 'toolbar');
		this.els.dock.setAttribute('aria-label', 'Quick insert');
		for (const preset of DOCK_PRESETS) {
			const button = makeContextButton(doc, {
				icon: preset.icon,
				text: preset.label,
				label: `Insert ${preset.label}`,
				attrs: { 'data-ncs-dock': preset.id }
			});
			this.els.dock.append(button);
		}

		stage.append(this.els.scroll, this.els.chrome, this.els.dock);
		body.append(rail, stage);

		// source editor
		this.els.source = doc.createElement('div');
		this.els.source.className = 'ncs-source';
		this.els.source.hidden = true;
		this.els.sourceText = doc.createElement('textarea');
		this.els.sourceText.className = 'ncs-source-text';
		this.els.sourceText.setAttribute('aria-label', 'MD-Blocks source');
		this.els.sourceText.spellcheck = false;
		this.els.source.append(this.els.sourceText);

		this.els.fileInput = doc.createElement('input');
		this.els.fileInput.type = 'file';
		this.els.fileInput.accept = 'image/*';
		this.els.fileInput.hidden = true;
		this.els.fileInput.className = 'ncs-file-input';

		root.append(topbar, body, this.els.source, this.els.fileInput);
		this.append(root);
		this.els.root = root;

		this.attach();
		this.built = true;
	}

	attach() {
		const doc = this.ownerDocument;
		this.els.surface.addEventListener('pointerdown', event => this.onSurfacePointerDown(event));
		this.els.surface.addEventListener('dblclick', event => this.onSurfaceDoubleClick(event));
		this.els.chrome.addEventListener('pointerdown', event => this.onChromePointerDown(event));
		this.els.scroll.addEventListener('scroll', () => this.positionChrome(), { passive: true });
		this.els.dock.addEventListener('click', event => this.onDockClick(event));
		this.els.root.addEventListener('click', event => this.onRootClick(event));
		this.els.root.addEventListener('keydown', event => this.onRootKeyDown(event));
		this.els.surfaceSelect.addEventListener('change', event => this.setSurface(event.target.value));
		this.els.zoomSelect.addEventListener('change', event => { this.zoom = event.target.value; this.renderAll(); });
		this.els.fileInput.addEventListener('change', event => this.onFilePicked(event));
		this.attachDocument();
	}

	// Document-level wiring survives a disconnect/reconnect cycle; the element-level
	// listeners above are bound once, to nodes this element owns for its whole life.
	attachDocument() {
		const doc = this.ownerDocument;
		const view = doc.defaultView || globalThis;
		doc.addEventListener('pointerdown', this.onDocumentPointerDown, true);
		doc.addEventListener('keydown', this.onDocumentKeyDown);
		if (typeof view.ResizeObserver === 'function' && !this.resizeObserver) {
			this.resizeObserver = new view.ResizeObserver(() => {
				this.applyScale();
				this.refreshOverflow();
				this.positionChrome();
			});
			this.resizeObserver.observe(this.els.scroll);
		}
	}

	detach() {
		const doc = this.ownerDocument;
		if (this.gesture) {
			this.gesture = null;
			this.detachGesture();
		}
		doc.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
		doc.removeEventListener('keydown', this.onDocumentKeyDown);
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
	}

	// ── small builders ─────────────────────────────────────────────────────

	iconButton(icon, label, attrName, attrValue) {
		const doc = this.ownerDocument;
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'ncs-icon-btn';
		button.setAttribute('aria-label', label);
		button.setAttribute('title', label);
		button.setAttribute(attrName, attrValue);
		const glyph = doc.createElement('nui-icon');
		glyph.setAttribute('name', icon);
		button.append(glyph);
		return button;
	}

	select(label, options) {
		const doc = this.ownerDocument;
		const element = doc.createElement('select');
		element.className = 'ncs-select';
		element.setAttribute('aria-label', label);
		for (const option of options) {
			const node = doc.createElement('option');
			node.value = option.value;
			node.textContent = option.label;
			element.append(node);
		}
		return element;
	}

	badge(className, icon, title) {
		const doc = this.ownerDocument;
		const el = doc.createElement('span');
		el.className = className;
		el.setAttribute('title', title);
		const glyph = doc.createElement('nui-icon');
		glyph.setAttribute('name', icon);
		el.append(glyph);
		return el;
	}

	// ── model helpers ──────────────────────────────────────────────────────

	page() {
		return this.state.pages[this.activePage] || null;
	}

	viewBox() {
		const page = this.page();
		return SURFACE_VIEWBOXES[page ? page.surface : DEFAULT_SURFACE] || SURFACE_VIEWBOXES[DEFAULT_SURFACE];
	}

	boxById(id) {
		const page = this.page();
		if (!page) return null;
		return page.boxes.find(box => box.id === id) || null;
	}

	selectedBoxes() {
		const out = [];
		for (const id of this.selection) {
			const box = this.boxById(id);
			if (box) out.push(box);
		}
		return out;
	}

	effectiveZ(box, index) {
		return box.z == null ? index + 1 : box.z;
	}

	isImageBox(box) {
		return box.kind === 'image' || hasImage(box);
	}

	needsImage(box) {
		return box.kind === 'image' && !hasImage(box);
	}

	groupMembers(id) {
		const box = this.boxById(id);
		if (!box || !box.group) return [id];
		return this.page().boxes.filter(other => other.group === box.group).map(other => other.id);
	}

	sharedGroupId(boxes) {
		const first = boxes[0] ? boxes[0].group : null;
		if (!first) return null;
		return boxes.every(box => box.group === first) ? first : null;
	}

	// ── history ────────────────────────────────────────────────────────────

	pushHistory(before) {
		this.undoStack.push(before);
		if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
		this.redoStack.length = 0;
	}

	commit(mutate) {
		const before = cloneState(this.state);
		mutate();
		if (JSON.stringify(before) === JSON.stringify(this.state)) return false;
		this.pushHistory(before);
		return true;
	}

	applyMutation(mutate) {
		const changed = this.commit(mutate);
		this.afterStateChange();
		return changed;
	}

	afterStateChange() {
		this.clampActivePage();
		this.dropMissingSelection();
		this.renderAll();
		this.notify();
	}

	clampActivePage() {
		if (this.activePage >= this.state.pages.length) this.activePage = Math.max(0, this.state.pages.length - 1);
		if (this.activePage < 0) this.activePage = 0;
	}

	dropMissingSelection() {
		const page = this.page();
		const ids = new Set(page ? page.boxes.map(box => box.id) : []);
		for (const id of [...this.selection]) if (!ids.has(id)) this.selection.delete(id);
		if (this.editingId && !ids.has(this.editingId)) this.editingId = null;
	}

	undo() {
		if (!this.undoStack.length) return false;
		this.commitEditing();
		this.redoStack.push(cloneState(this.state));
		this.state = this.undoStack.pop();
		this.afterStateChange();
		return true;
	}

	redo() {
		if (!this.redoStack.length) return false;
		this.commitEditing();
		this.undoStack.push(cloneState(this.state));
		this.state = this.redoStack.pop();
		this.afterStateChange();
		return true;
	}

	notify() {
		this.dispatchEvent(new CustomEvent('nui-canvas-studio-change', {
			bubbles: true,
			detail: { pages: this.state.pages.length, activePage: this.activePage }
		}));
	}

	// ── public API ─────────────────────────────────────────────────────────

	load(markdown, options = {}) {
		if (!this.built) throw new Error('load: <nui-canvas-studio> is not connected');
		this.commitEditing();
		const source = String(markdown == null ? '' : markdown);
		const doc = parseMdBlocks(source);
		const frontmatter = doc.frontmatter && doc.frontmatter.data ? doc.frontmatter.data : {};
		const title = frontmatter.title == null ? DEFAULT_TITLE : String(frontmatter.title);
		const docSurface = normalizeSurfaceKey(frontmatter.surface) || DEFAULT_SURFACE;

		const pages = [];
		let nextId = 1;
		for (const main of doc.mains) {
			for (const section of main.sections) {
				const surface = normalizeSurfaceKey(section.attrs && section.attrs['data:surface']) || docSurface;
				const viewBox = SURFACE_VIEWBOXES[surface];
				const entries = [];
				for (const child of section.children) {
					if (child.type === 'block') {
						entries.push({ box: readBlockBox(child, `b${nextId++}`), loose: false });
					} else if (child.type === 'markdown' && String(child.markdown || '').trim()) {
						entries.push({ box: makeBox({ id: `b${nextId++}`, markdown: child.markdown }), loose: true });
					}
				}
				let origin = 60;
				for (const entry of entries) {
					if (entry.box.box) origin = Math.max(origin, entry.box.box[1] + entry.box.box[3] + SNAP_GRID);
				}
				let looseIndex = 0;
				const boxes = entries.map(entry => {
					if (!entry.box.box) entry.box.box = fallbackBox(viewBox, looseIndex++, origin);
					return entry.box;
				});
				pages.push({ surface, boxes });
			}
		}
		if (!pages.length) pages.push({ surface: docSurface, boxes: [] });

		const before = cloneState(this.state);
		this.state = { title, surface: docSurface, nextId, pages };
		this.activePage = 0;
		this.selection.clear();
		this.editingId = null;
		if (options.resetHistory) {
			this.undoStack.length = 0;
			this.redoStack.length = 0;
		} else if (JSON.stringify(before) !== JSON.stringify(this.state)) {
			this.pushHistory(before);
		}
		this.renderAll();
		this.notify();
	}

	serialize() {
		const lines = ['---', `title: ${JSON.stringify(String(this.state.title || DEFAULT_TITLE))}`, `surface: ${surfaceToken(this.state.surface)}`, '---', ''];
		this.state.pages.forEach((page, index) => {
			if (index > 0) {
				lines.push('---', '');
			}
			lines.push(`<!-- mb:section data:surface="${surfaceToken(page.surface)}" -->`, '');
			for (const box of page.boxes) {
				lines.push(this.blockOpen(box));
				const body = String(box.markdown || '').replace(/^\n+/, '').replace(/\n+$/, '');
				if (body) lines.push(body);
				lines.push('<!-- mb:/block -->', '');
			}
		});
		return `${lines.join('\n').replace(/\s+$/, '')}\n`;
	}

	blockOpen(box) {
		const parts = [`data:box=[${box.box.join(',')}]`];
		if (box.z != null) parts.push(`data:z=${box.z}`);
		if (box.group) parts.push(`data:group=${serializeAttrValue(box.group)}`);
		if (box.lock) parts.push('data:lock=true');
		for (const field of STYLE_FIELDS) {
			if (box[field]) parts.push(`data:${field}=${serializeAttrValue(box[field])}`);
		}
		if (box.kind === 'image') parts.push('preset=image');
		return `<!-- mb:block ${parts.join(' ')} -->`;
	}

	setSurface(key) {
		const normalized = normalizeSurfaceKey(key);
		if (!normalized) {
			throw new RangeError(`setSurface: unknown surface "${key}" — expected one of ${SURFACES.map(item => item.key).join(', ')}`);
		}
		this.commitEditing();
		const page = this.page();
		this.applyMutation(() => {
			this.state.surface = normalized;
			if (page) page.surface = normalized;
		});
	}

	getSurface() {
		const page = this.page();
		return page ? page.surface : this.state.surface;
	}

	getPageCount() {
		return this.state.pages.length;
	}

	getActivePageIndex() {
		return this.activePage;
	}

	addPage() {
		this.commitEditing();
		const surface = this.getSurface();
		const index = this.state.pages.length;
		this.applyMutation(() => {
			this.state.pages.push({ surface, boxes: [] });
		});
		this.activePage = index;
		this.selection.clear();
		this.renderAll();
		this.notify();
		return index;
	}

	duplicatePage(index) {
		const source = this.state.pages[index];
		if (!source) throw new RangeError(`duplicatePage: no page at index ${index}`);
		this.commitEditing();
		const before = cloneState(this.state);
		const copy = { surface: source.surface, boxes: source.boxes.map(box => makeBox({ ...box, id: `b${this.state.nextId++}` })) };
		this.state.pages.splice(index + 1, 0, copy);
		this.pushHistory(before);
		this.activePage = index + 1;
		this.selection.clear();
		this.afterStateChange();
		return index + 1;
	}

	deletePage(index) {
		if (this.state.pages.length <= 1) return false;
		if (!this.state.pages[index]) throw new RangeError(`deletePage: no page at index ${index}`);
		this.commitEditing();
		const before = cloneState(this.state);
		this.state.pages.splice(index, 1);
		this.pushHistory(before);
		this.activePage = Math.min(this.activePage >= index ? this.activePage - 1 : this.activePage, this.state.pages.length - 1);
		if (this.activePage < 0) this.activePage = 0;
		this.selection.clear();
		this.afterStateChange();
		return true;
	}

	selectPage(index) {
		if (!this.state.pages[index]) throw new RangeError(`selectPage: no page at index ${index}`);
		this.commitEditing();
		this.activePage = index;
		this.selection.clear();
		this.renderAll();
	}

	addBox(preset = 'card') {
		if (!Object.prototype.hasOwnProperty.call(BOX_PRESETS, preset)) {
			throw new RangeError(`addBox: unknown preset "${preset}" — expected one of ${Object.keys(BOX_PRESETS).join(', ')}`);
		}
		this.commitEditing();
		const spec = BOX_PRESETS[preset];
		const page = this.page();
		const viewBox = this.viewBox();
		const margin = 40;
		const width = Math.min(spec.w, Math.max(MIN_W, viewBox.w - margin * 2));
		const height = Math.min(spec.h, Math.max(MIN_H, viewBox.h - margin * 2));
		const startX = Math.round((viewBox.w - width) / 2 / SNAP_GRID) * SNAP_GRID;
		const startY = Math.round((viewBox.h - height) / 2 / SNAP_GRID) * SNAP_GRID;
		const taken = new Set(page.boxes.map(box => `${box.box[0]},${box.box[1]}`));
		let x = startX;
		let y = startY;
		for (let step = 0; step < 40 && taken.has(`${x},${y}`); step += 1) {
			x += SNAP_GRID;
			y += SNAP_GRID;
		}
		const id = `b${this.state.nextId++}`;
		const box = makeBox({ id, box: [x, y, width, height], markdown: spec.markdown, kind: spec.kind });
		for (const [field, value] of Object.entries(spec.attrs)) box[field] = value;
		this.applyMutation(() => { page.boxes.push(box); });
		this.selection = new Set([id]);
		this.paintSelection();
		return box;
	}

	setSourceMode(on) {
		const value = Boolean(on);
		if (value === this.sourceMode) return;
		this.commitEditing();
		if (value) {
			this.sourceMode = true;
			this.els.sourceText.value = this.serialize();
			this.els.source.hidden = false;
			this.els.root.setAttribute('data-ncs-source', 'true');
			this.els.sourceButton.setAttribute('aria-pressed', 'true');
			this.closePopover();
			this.els.pill.toggleAttribute('open', false);
			return;
		}
		const text = this.els.sourceText.value;
		this.sourceMode = false;
		this.els.source.hidden = true;
		this.els.root.removeAttribute('data-ncs-source');
		this.els.sourceButton.setAttribute('aria-pressed', 'false');
		this.load(text);
	}

	isSourceMode() {
		return this.sourceMode;
	}

	// ── rendering ──────────────────────────────────────────────────────────

	renderAll() {
		if (!this.built) return;
		this.renderTopbar();
		this.renderRail();
		this.applyScale();
		this.renderBoxes();
		this.paintSelection();
	}

	renderTopbar() {
		this.els.pageIndicator.textContent = `Page ${this.activePage + 1} / ${this.state.pages.length}`;
		this.els.undo.disabled = !this.undoStack.length;
		this.els.redo.disabled = !this.redoStack.length;
		this.els.surfaceSelect.value = this.getSurface();
		this.els.zoomSelect.value = this.zoom;
	}

	renderRail() {
		const doc = this.ownerDocument;
		const list = this.els.railList;
		list.textContent = '';
		const only = this.state.pages.length === 1;
		this.state.pages.forEach((page, index) => {
			const card = doc.createElement('div');
			card.className = 'ncs-page-card';
			if (index === this.activePage) card.setAttribute('data-ncs-current', 'true');

			const main = doc.createElement('button');
			main.type = 'button';
			main.className = 'ncs-page-card-main';
			main.setAttribute('data-ncs-page', String(index));
			if (index === this.activePage) main.setAttribute('aria-current', 'true');

			const number = doc.createElement('span');
			number.className = 'ncs-page-num';
			number.textContent = `Page ${index + 1}`;

			const title = doc.createElement('span');
			title.className = 'ncs-page-title';
			const snippet = page.boxes.map(box => snippetOf(box.markdown)).find(Boolean);
			title.textContent = snippet || 'Empty page';

			const meta = doc.createElement('span');
			meta.className = 'ncs-page-meta';
			const count = page.boxes.length;
			meta.textContent = `${count} box${count === 1 ? '' : 'es'} · ${surfaceLabel(page.surface)}`;

			main.append(number, title, meta);

			const actions = doc.createElement('div');
			actions.className = 'ncs-page-card-actions';
			const duplicate = this.iconButton('content_copy', `Duplicate page ${index + 1}`, 'data-ncs-page-act', 'duplicate');
			duplicate.dataset.ncsPage = String(index);
			const remove = this.iconButton('delete', `Delete page ${index + 1}`, 'data-ncs-page-act', 'delete');
			remove.dataset.ncsPage = String(index);
			remove.disabled = only;
			actions.append(duplicate, remove);

			card.append(main, actions);
			list.append(card);
		});
	}

	applyScale() {
		if (!this.built) return;
		const scroll = this.els.scroll;
		const viewBox = this.viewBox();
		const style = this.ownerDocument.defaultView.getComputedStyle(scroll);
		const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
		const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
		const dockReserve = (this.els.dock.offsetHeight || 56) + 32;
		const availW = Math.max(160, scroll.clientWidth - padX);
		const availH = Math.max(120, scroll.clientHeight - padY - dockReserve);
		const scale = this.zoom === 'fit'
			? Math.min(availW / viewBox.w, availH / viewBox.h)
			: Number(this.zoom) / 100;
		this.scale = Number.isFinite(scale) && scale > 0 ? scale : 1;
		const width = Math.max(1, Math.round(viewBox.w * this.scale));
		const height = Math.max(1, Math.round(viewBox.h * this.scale));
		this.els.surface.style.width = `${width}px`;
		this.els.surface.style.height = `${height}px`;
		this.els.surface.style.setProperty('--ncs-vw', String(viewBox.w));
		this.els.surface.style.setProperty('--ncs-vh', String(viewBox.h));
	}

	renderBoxes() {
		const doc = this.ownerDocument;
		const surface = this.els.surface;
		surface.textContent = '';
		this.boxElements.clear();
		const page = this.page();
		if (!page) return;
		if (!page.boxes.length) {
			const empty = doc.createElement('div');
			empty.className = 'ncs-empty';
			empty.setAttribute('aria-hidden', 'true');
			const glyph = doc.createElement('nui-icon');
			glyph.setAttribute('name', 'aspect_ratio');
			const text = doc.createElement('p');
			text.textContent = 'Click any item below to start designing';
			empty.append(glyph, text);
			surface.append(empty);
		}
		page.boxes.forEach((box, index) => {
			const el = doc.createElement('div');
			el.className = 'ncs-box';
			el.dataset.ncsId = box.id;
			for (const field of STYLE_FIELDS) if (box[field]) el.setAttribute(`data-${field}`, box[field]);
			if (box.lock) el.setAttribute('data-lock', 'true');
			if (box.group) el.setAttribute('data-group', box.group);
			if (this.isImageBox(box)) el.setAttribute('data-ncs-image', 'true');
			const body = doc.createElement('div');
			body.className = 'ncs-box-body';
			if (this.needsImage(box)) body.append(this.buildDropzone(box));
			else body.innerHTML = markdownToHtml(box.markdown, { frontmatter: false });
			el.append(body);
			surface.append(el);
			this.boxElements.set(box.id, el);
			this.applyBoxGeometry(box, index);
		});
		for (const box of page.boxes) this.checkOverflow(box.id);
	}

	applyBoxGeometry(box, index) {
		const el = this.boxElements.get(box.id);
		if (!el) return;
		el.style.setProperty('--ncs-x', String(box.box[0]));
		el.style.setProperty('--ncs-y', String(box.box[1]));
		el.style.setProperty('--ncs-w', String(box.box[2]));
		el.style.setProperty('--ncs-h', String(box.box[3]));
		if (index != null) el.style.setProperty('--ncs-z', String(this.effectiveZ(box, index)));
	}

	checkOverflow(id) {
		const el = this.boxElements.get(id);
		if (!el) return;
		if (el.scrollHeight > el.clientHeight + OVERFLOW_SLACK) el.setAttribute('data-ncs-overflow', 'true');
		else el.removeAttribute('data-ncs-overflow');
	}

	refreshOverflow() {
		const page = this.page();
		if (!page) return;
		for (const box of page.boxes) this.checkOverflow(box.id);
		this.paintFrames();
	}

	buildDropzone(box) {
		const doc = this.ownerDocument;
		const zone = doc.createElement('div');
		zone.className = 'ncs-dropzone';
		zone.setAttribute('data-ncs-dropzone', box.id);

		const glyph = doc.createElement('nui-icon');
		glyph.setAttribute('name', 'image');
		const hint = doc.createElement('p');
		hint.className = 'ncs-dropzone-hint';
		hint.textContent = 'Drop an image here, or';

		const actions = doc.createElement('div');
		actions.className = 'ncs-dropzone-actions';
		const pick = doc.createElement('button');
		pick.type = 'button';
		pick.className = 'ncs-btn';
		pick.setAttribute('data-ncs-drop-act', 'pick');
		pick.textContent = 'Choose image file';
		const url = doc.createElement('input');
		url.type = 'url';
		url.className = 'ncs-input';
		url.placeholder = 'Paste URL';
		url.setAttribute('aria-label', 'Image URL');
		url.setAttribute('data-ncs-drop-url', box.id);
		const use = doc.createElement('button');
		use.type = 'button';
		use.className = 'ncs-btn';
		use.setAttribute('data-ncs-drop-act', 'url');
		use.textContent = 'Use URL';
		actions.append(pick, url, use);

		zone.append(glyph, hint, actions);

		zone.addEventListener('dragover', event => { event.preventDefault(); zone.setAttribute('data-ncs-dragover', 'true'); });
		zone.addEventListener('dragleave', () => zone.removeAttribute('data-ncs-dragover'));
		zone.addEventListener('drop', event => {
			event.preventDefault();
			zone.removeAttribute('data-ncs-dragover');
			const file = event.dataTransfer && event.dataTransfer.files ? event.dataTransfer.files[0] : null;
			if (file) this.readImageFile(file, box.id);
		});
		return zone;
	}

	// ── selection chrome ───────────────────────────────────────────────────

	paintSelection() {
		this.paintFrames();
		this.renderPill();
		this.positionChrome();
	}

	paintFrames() {
		const doc = this.ownerDocument;
		for (const frame of this.frames.values()) frame.remove();
		this.frames.clear();
		for (const [id, el] of this.boxElements) {
			if (this.selection.has(id)) el.setAttribute('data-ncs-selected', 'true');
			else el.removeAttribute('data-ncs-selected');
		}
		if (this.sourceMode) return;
		const single = this.selection.size === 1;
		for (const id of this.selection) {
			const box = this.boxById(id);
			const el = this.boxElements.get(id);
			if (!box || !el) continue;
			const frame = doc.createElement('div');
			frame.className = 'ncs-selection-box';
			frame.dataset.ncsId = id;
			if (box.lock) frame.classList.add('is-locked');
			if (el.hasAttribute('data-ncs-overflow')) {
				frame.append(this.badge('ncs-overflow-badge', 'warning', 'Content overflows this box'));
			}
			if (box.lock) frame.append(this.badge('ncs-lock-badge', 'lock', 'Locked'));
			if (single && !box.lock) {
				for (const dir of HANDLE_DIRECTIONS) {
					const handle = doc.createElement('span');
					handle.className = 'ncs-handle';
					handle.setAttribute('data-ncs-handle', dir);
					frame.append(handle);
				}
			}
			this.els.chrome.append(frame);
			this.frames.set(id, frame);
		}
	}

	surfaceRect() {
		const surface = this.els.surface.getBoundingClientRect();
		const chrome = this.els.chrome.getBoundingClientRect();
		return { left: surface.left - chrome.left, top: surface.top - chrome.top, width: surface.width, height: surface.height };
	}

	positionChrome() {
		if (!this.built || this.sourceMode) return;
		const rect = this.surfaceRect();
		const viewBox = this.viewBox();
		const unit = rect.width / viewBox.w;
		for (const [id, frame] of this.frames) {
			const box = this.boxById(id);
			if (!box) continue;
			frame.style.left = `${rect.left + box.box[0] * unit}px`;
			frame.style.top = `${rect.top + box.box[1] * unit}px`;
			frame.style.width = `${box.box[2] * unit}px`;
			frame.style.height = `${box.box[3] * unit}px`;
		}
		this.positionPill(rect, unit);
		this.positionPopover();
		this.paintGuides();
	}

	selectionBounds(rect, unit) {
		let left = Infinity;
		let top = Infinity;
		let right = -Infinity;
		let bottom = -Infinity;
		for (const box of this.selectedBoxes()) {
			left = Math.min(left, box.box[0]);
			top = Math.min(top, box.box[1]);
			right = Math.max(right, box.box[0] + box.box[2]);
			bottom = Math.max(bottom, box.box[1] + box.box[3]);
		}
		if (!Number.isFinite(left)) return null;
		return {
			left: rect.left + left * unit,
			top: rect.top + top * unit,
			right: rect.left + right * unit,
			bottom: rect.top + bottom * unit,
			width: (right - left) * unit,
			height: (bottom - top) * unit
		};
	}

	positionPill(rect, unit) {
		const pill = this.els.pill;
		const bounds = this.selectionBounds(rect, unit);
		const open = Boolean(bounds) && !this.editingId && !this.gesture && !this.sourceMode;
		// The attribute, not the property: the element may not be upgraded yet, and the
		// stylesheet keys visibility off `nui-context-toolbar[open]`.
		pill.toggleAttribute('open', open);
		if (!open) {
			this.closePopover();
			return;
		}
		const width = pill.offsetWidth || 240;
		const height = pill.offsetHeight || 40;
		const above = bounds.top - height - PILL_GAP;
		const top = above < 0 ? bounds.bottom + PILL_GAP : above;
		pill.style.left = `${Math.round(bounds.left + bounds.width / 2 - width / 2)}px`;
		pill.style.top = `${Math.round(top)}px`;
	}

	positionPopover() {
		if (!this.popover || !this.openPopoverId) return;
		const opener = this.popoverOpeners.get(this.openPopoverId);
		if (!opener || !opener.button.isConnected) {
			this.closePopover();
			return;
		}
		const buttonRect = opener.button.getBoundingClientRect();
		const chromeRect = this.els.chrome.getBoundingClientRect();
		const popHeight = this.popover.offsetHeight || 0;
		const spaceBelow = chromeRect.bottom - buttonRect.bottom - 8;
		const spaceAbove = buttonRect.top - chromeRect.top - 8;
		const flip = popHeight > spaceBelow && spaceAbove > spaceBelow;
		const top = flip
			? Math.max(8, buttonRect.top - chromeRect.top - popHeight - 6)
			: buttonRect.bottom - chromeRect.top + 6;
		this.popover.style.left = `${Math.round(buttonRect.left - chromeRect.left)}px`;
		this.popover.style.top = `${Math.round(top)}px`;
	}

	paintGuides(guides) {
		if (guides) this.pendingGuides = guides;
		const active = this.pendingGuides || [];
		const doc = this.ownerDocument;
		for (const el of this.guideEls) el.remove();
		this.guideEls = [];
		if (!active.length) return;
		const rect = this.surfaceRect();
		const viewBox = this.viewBox();
		const unit = rect.width / viewBox.w;
		for (const guide of active) {
			const el = doc.createElement('div');
			el.className = 'ncs-guide';
			el.setAttribute('data-ncs-axis', guide.axis);
			if (guide.axis === 'x') {
				el.style.left = `${rect.left + guide.value * unit}px`;
				el.style.top = `${rect.top}px`;
				el.style.height = `${rect.height}px`;
			} else {
				el.style.top = `${rect.top + guide.value * unit}px`;
				el.style.left = `${rect.left}px`;
				el.style.width = `${rect.width}px`;
			}
			this.els.chrome.append(el);
			this.guideEls.push(el);
		}
	}

	clearGuides() {
		this.pendingGuides = [];
		for (const el of this.guideEls) el.remove();
		this.guideEls = [];
	}

	showSizeBadge(box) {
		if (!this.sizeBadge) {
			this.sizeBadge = this.ownerDocument.createElement('div');
			this.sizeBadge.className = 'ncs-size-badge';
			this.els.chrome.append(this.sizeBadge);
		}
		const rect = this.surfaceRect();
		const viewBox = this.viewBox();
		const unit = rect.width / viewBox.w;
		this.sizeBadge.hidden = false;
		this.sizeBadge.textContent = `${Math.round(box.box[2])} × ${Math.round(box.box[3])}`;
		this.sizeBadge.style.left = `${Math.round(rect.left + (box.box[0] + box.box[2]) * unit + 8)}px`;
		this.sizeBadge.style.top = `${Math.round(rect.top + (box.box[1] + box.box[3]) * unit + 8)}px`;
	}

	hideSizeBadge() {
		if (this.sizeBadge) this.sizeBadge.hidden = true;
	}

	// ── pill toolbar ───────────────────────────────────────────────────────

	pillButton({ icon = null, text = null, label, onClick }) {
		const button = makeContextButton(this.ownerDocument, { icon, text, label });
		button.addEventListener('click', event => {
			event.stopPropagation();
			onClick(event);
		});
		return button;
	}

	popoverButton(id, icon, text, build) {
		const button = makeContextButton(this.ownerDocument, {
			icon,
			text,
			label: `${text} options`,
			attrs: { 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-ncs-popover': id }
		});
		this.popoverOpeners.set(id, { button, build });
		button.addEventListener('click', event => {
			event.stopPropagation();
			if (this.openPopoverId === id) this.closePopover();
			else this.openPopover(id);
		});
		return button;
	}

	segmentGroup(label, boxes, field, options) {
		return {
			label,
			kind: 'segment',
			options: options.map(option => ({
				value: option.value,
				label: option.label,
				token: option.token || null,
				icon: option.icon || null,
				glyph: option.glyph || null,
				current: boxes[0][field] === option.value,
				apply: value => this.setField(boxes.map(box => box.id), field, value)
			}))
		};
	}

	swatchGroup(label, boxes, field, options) {
		const group = this.segmentGroup(label, boxes, field, options);
		group.kind = 'swatch';
		return group;
	}

	optionButton(group, option) {
		const doc = this.ownerDocument;
		const button = doc.createElement('button');
		button.type = 'button';
		const decorative = Boolean(option.token || option.icon || option.glyph);
		const graphical = Boolean(option.icon || option.glyph);
		button.className = ['ncs-option', graphical ? 'ncs-option-icon' : '', group.kind === 'swatch' ? 'ncs-swatch' : ''].filter(Boolean).join(' ');
		if (option.token) button.setAttribute('data-ncs-token', option.token);
		const label = `${group.label}: ${option.label}`;
		button.setAttribute('title', label);
		button.setAttribute('aria-label', label);
		button.setAttribute('aria-pressed', String(Boolean(option.current)));
		if (group.kind === 'swatch') {
			const chip = doc.createElement('span');
			chip.className = 'ncs-swatch-chip';
			chip.setAttribute('data-ncs-swatch', option.value);
			chip.setAttribute('aria-hidden', 'true');
			button.append(chip);
		}
		if (option.icon) {
			const glyph = doc.createElement('nui-icon');
			glyph.setAttribute('name', option.icon);
			button.append(glyph);
		}
		if (option.glyph) {
			const glyph = doc.createElement('span');
			glyph.className = 'ncs-glyph';
			glyph.setAttribute('data-ncs-glyph', option.glyph);
			glyph.setAttribute('aria-hidden', 'true');
			button.append(glyph);
		}
		const word = doc.createElement('span');
		word.className = decorative ? 'ncs-option-word' : 'ncs-option-label';
		word.textContent = option.label;
		button.append(word);
		button.addEventListener('click', event => {
			event.stopPropagation();
			option.apply(option.value);
		});
		return button;
	}

	buildPopoverGroup(group) {
		const doc = this.ownerDocument;
		const wrap = doc.createElement('div');
		wrap.className = group.kind === 'swatch' ? 'ncs-popover-group ncs-popover-group--swatches' : 'ncs-popover-group';
		wrap.setAttribute('role', 'group');
		wrap.setAttribute('aria-label', group.label);
		const label = doc.createElement('span');
		label.className = 'ncs-popover-label';
		label.textContent = group.label;
		wrap.append(label);
		const options = doc.createElement('div');
		options.className = 'ncs-popover-options';
		for (const option of group.options) options.append(this.optionButton(group, option));
		wrap.append(options);
		return wrap;
	}

	openPopover(id) {
		const opener = this.popoverOpeners.get(id);
		if (!opener || !opener.button.isConnected) return;
		this.closePopover();
		const panel = this.ownerDocument.createElement('div');
		panel.className = 'ncs-popover';
		panel.setAttribute('role', 'dialog');
		panel.setAttribute('aria-label', opener.button.getAttribute('aria-label') || 'Options');
		for (const group of opener.build()) panel.append(this.buildPopoverGroup(group));
		this.els.chrome.append(panel);
		this.popover = panel;
		this.openPopoverId = id;
		opener.button.setAttribute('aria-expanded', 'true');
		this.positionPopover();
	}

	closePopover() {
		if (this.popover) this.popover.remove();
		this.popover = null;
		const opener = this.openPopoverId ? this.popoverOpeners.get(this.openPopoverId) : null;
		if (opener && opener.button.isConnected) opener.button.setAttribute('aria-expanded', 'false');
		this.openPopoverId = null;
	}

	renderPill() {
		const pill = this.els.pill;
		if (!pill) return;
		const keep = this.openPopoverId;
		this.closePopover();
		pill.textContent = '';
		this.popoverOpeners.clear();
		const boxes = this.selectedBoxes();
		const open = Boolean(boxes.length) && !this.editingId && !this.gesture && !this.sourceMode;
		pill.toggleAttribute('open', open);
		if (!open) return;

		if (boxes.length === 1) {
			const box = boxes[0];
			if (box.lock) {
				pill.append(this.pillButton({
					icon: 'lock',
					text: 'Unlock',
					label: 'Unlock this box',
					onClick: () => this.setField([box.id], 'lock', false)
				}));
			} else {
				pill.append(this.popoverButton('fill', 'palette', 'Fill', () => [this.swatchGroup('Fill', [box], 'fill', FILL_OPTIONS)]));
				pill.append(this.popoverButton('style', 'tune', 'Style', () => {
					const groups = [
						this.segmentGroup('Corners', [box], 'radius', RADIUS_OPTIONS),
						this.segmentGroup('Border', [box], 'border', BORDER_OPTIONS),
						this.segmentGroup('Shadow', [box], 'shadow', SHADOW_OPTIONS),
						this.segmentGroup('Padding', [box], 'pad', PAD_OPTIONS),
						this.segmentGroup('Scheme', [box], 'mode', MODE_OPTIONS)
					];
					if (this.isImageBox(box)) {
						groups.push(this.segmentGroup('Fit', [box], 'fit', FIT_OPTIONS));
						groups.push({
							label: 'Image',
							kind: 'segment',
							options: [{
								value: 'replace',
								label: 'Replace image',
								icon: 'upload',
								current: false,
								apply: () => this.pickImageFor(box.id)
							}]
						});
					}
					return groups;
				}));
				pill.append(this.popoverButton('align', 'format_align_left', 'Align', () => [
					this.segmentGroup('Horizontal', [box], 'align', ALIGN_OPTIONS),
					this.segmentGroup('Vertical', [box], 'valign', VALIGN_OPTIONS)
				]));
				pill.append(makeContextSeparator(this.ownerDocument));
				pill.append(this.pillButton({ text: '+1', label: 'Bring forward', onClick: () => this.nudgeLayer(box, 1) }));
				pill.append(this.pillButton({ text: '-1', label: 'Send backward', onClick: () => this.nudgeLayer(box, -1) }));
				pill.append(makeContextSeparator(this.ownerDocument));
				pill.append(this.pillButton({ icon: 'lock', label: 'Lock this box', onClick: () => this.setField([box.id], 'lock', true) }));
				pill.append(this.pillButton({ icon: 'content_copy', label: 'Duplicate', onClick: () => this.duplicateSelection() }));
				pill.append(this.pillButton({ icon: 'delete', label: 'Delete', onClick: () => this.deleteSelection() }));
			}
		} else {
			const groupId = this.sharedGroupId(boxes);
			pill.append(this.pillButton({
				icon: 'layers',
				text: groupId ? 'Ungroup' : 'Group',
				label: groupId ? 'Ungroup these boxes' : 'Group these boxes',
				onClick: () => (groupId ? this.ungroupSelection(boxes) : this.groupSelection(boxes))
			}));
			pill.append(this.popoverButton('align-multi', 'format_align_left', 'Align', () => [{
				label: 'Align selection',
				kind: 'segment',
				options: MULTI_ALIGN_OPTIONS.map(option => ({
					value: option.id,
					label: option.label,
					icon: option.icon || null,
					glyph: option.glyph || null,
					current: false,
					apply: value => this.alignSelection(boxes, value)
				}))
			}]));
			pill.append(makeContextSeparator(this.ownerDocument));
			pill.append(this.pillButton({ icon: 'content_copy', label: 'Duplicate', onClick: () => this.duplicateSelection() }));
			pill.append(this.pillButton({ icon: 'delete', label: 'Delete', onClick: () => this.deleteSelection() }));
		}

		if (keep && this.popoverOpeners.has(keep)) this.openPopover(keep);
	}

	// ── box mutations ──────────────────────────────────────────────────────

	setField(ids, field, value) {
		this.applyMutation(() => {
			for (const id of ids) {
				const box = this.boxById(id);
				if (box) box[field] = value;
			}
		});
	}

	nudgeLayer(box, delta) {
		const page = this.page();
		const index = page.boxes.indexOf(box);
		const next = this.effectiveZ(box, index) + delta;
		this.applyMutation(() => { box.z = next; });
	}

	groupSelection(boxes) {
		const id = `g-${Math.random().toString(36).slice(2, 8)}`;
		this.applyMutation(() => { for (const box of boxes) box.group = id; });
	}

	ungroupSelection(boxes) {
		this.applyMutation(() => { for (const box of boxes) box.group = null; });
	}

	alignSelection(boxes, mode) {
		const rects = boxes.map(box => box.box);
		const left = Math.min(...rects.map(rect => rect[0]));
		const right = Math.max(...rects.map(rect => rect[0] + rect[2]));
		const top = Math.min(...rects.map(rect => rect[1]));
		const bottom = Math.max(...rects.map(rect => rect[1] + rect[3]));
		this.applyMutation(() => {
			boxes.forEach((box, index) => {
				const [x, y, w, h] = rects[index];
				if (mode === 'left') box.box = [left, y, w, h];
				else if (mode === 'center') box.box = [Math.round((left + right) / 2 - w / 2), y, w, h];
				else if (mode === 'right') box.box = [right - w, y, w, h];
				else if (mode === 'top') box.box = [x, top, w, h];
				else if (mode === 'middle') box.box = [x, Math.round((top + bottom) / 2 - h / 2), w, h];
				else if (mode === 'bottom') box.box = [x, bottom - h, w, h];
			});
		});
	}

	duplicateSelection() {
		const boxes = this.selectedBoxes();
		if (!boxes.length) return;
		const page = this.page();
		const clones = [];
		this.applyMutation(() => {
			for (const box of boxes) {
				const clone = makeBox({ ...box, id: `b${this.state.nextId++}`, box: [box.box[0] + SNAP_GRID, box.box[1] + SNAP_GRID, box.box[2], box.box[3]] });
				page.boxes.push(clone);
				clones.push(clone.id);
			}
		});
		this.selection = new Set(clones);
		this.paintSelection();
	}

	deleteSelection() {
		const boxes = this.selectedBoxes();
		if (!boxes.length) return;
		const ids = new Set(boxes.map(box => box.id));
		this.selection.clear();
		this.applyMutation(() => {
			const page = this.page();
			page.boxes = page.boxes.filter(box => !ids.has(box.id));
		});
	}

	pickImageFor(id) {
		this.imageTargetId = id;
		this.els.fileInput.value = '';
		this.els.fileInput.click();
	}

	onFilePicked(event) {
		const file = event.target.files && event.target.files[0];
		const id = this.imageTargetId;
		this.imageTargetId = null;
		if (!file || !id) return;
		this.readImageFile(file, id);
	}

	readImageFile(file, id) {
		const reader = new FileReader();
		reader.addEventListener('load', () => this.setBoxImage(id, String(reader.result || '')));
		reader.addEventListener('error', () => { throw new Error(`nui-canvas-studio: could not read image file "${file.name}"`); });
		reader.readAsDataURL(file);
	}

	setBoxImage(id, src) {
		const box = this.boxById(id);
		if (!box) return;
		const clean = String(src || '').trim();
		if (!clean) return;
		this.commitEditing();
		const dest = clean.replace(/[\s<>]/g, char => encodeURIComponent(char));
		this.applyMutation(() => {
			box.kind = 'image';
			box.markdown = `![Image](${dest})`;
			if (!box.fit) box.fit = 'contain';
		});
	}

	// ── editing ────────────────────────────────────────────────────────────

	enterEditing(id, event) {
		const box = this.boxById(id);
		const el = this.boxElements.get(id);
		if (!box || !el || box.lock) return;
		// `domToMarkdown` reads text runs only — an image inside an edited box would be lost on
		// commit, so an image box offers the image workflow instead of text editing.
		if (this.isImageBox(box)) return;
		this.commitEditing();
		this.editingId = id;
		const body = el.querySelector('.ncs-box-body') || el;
		body.setAttribute('contenteditable', 'true');
		body.setAttribute('data-ncs-editing', 'true');
		el.setAttribute('data-ncs-editing', 'true');
		body.focus({ preventScroll: true });
		this.placeCaret(body, event);
		this.paintSelection();
	}

	placeCaret(root, event) {
		const doc = this.ownerDocument;
		const view = doc.defaultView || globalThis;
		const selectionApi = typeof view.getSelection === 'function' ? view.getSelection() : null;
		if (!selectionApi) return;
		let range = null;
		if (event && typeof doc.caretRangeFromPoint === 'function') {
			range = doc.caretRangeFromPoint(event.clientX, event.clientY);
		}
		if (!range || !root.contains(range.startContainer)) {
			range = doc.createRange();
			range.selectNodeContents(root);
			range.collapse(true);
		}
		selectionApi.removeAllRanges();
		selectionApi.addRange(range);
	}

	commitEditing() {
		const id = this.editingId;
		if (!id) return;
		this.editingId = null;
		const el = this.boxElements.get(id);
		const box = this.boxById(id);
		if (!el || !box) return;
		const body = el.querySelector('.ncs-box-body') || el;
		body.removeAttribute('contenteditable');
		body.removeAttribute('data-ncs-editing');
		el.removeAttribute('data-ncs-editing');
		const markdown = domToMarkdown(body);
		if (markdown === box.markdown) {
			this.paintSelection();
			return;
		}
		this.applyMutation(() => { box.markdown = markdown; });
	}

	// ── gestures ───────────────────────────────────────────────────────────

	snapCandidates(excluded) {
		const viewBox = this.viewBox();
		const xs = [0, viewBox.w / 2, viewBox.w];
		const ys = [0, viewBox.h / 2, viewBox.h];
		for (const box of this.page().boxes) {
			if (excluded.has(box.id)) continue;
			xs.push(box.box[0], box.box[0] + box.box[2] / 2, box.box[0] + box.box[2]);
			ys.push(box.box[1], box.box[1] + box.box[3] / 2, box.box[1] + box.box[3]);
		}
		return { xs, ys };
	}

	attachGesture() {
		const doc = this.ownerDocument;
		doc.addEventListener('pointermove', this.onGestureMove);
		doc.addEventListener('pointerup', this.onGestureUp);
		doc.addEventListener('pointercancel', this.onGestureUp);
	}

	detachGesture() {
		const doc = this.ownerDocument;
		doc.removeEventListener('pointermove', this.onGestureMove);
		doc.removeEventListener('pointerup', this.onGestureUp);
		doc.removeEventListener('pointercancel', this.onGestureUp);
	}

	setDragging(on) {
		for (const id of this.selection) {
			const el = this.boxElements.get(id);
			if (!el) continue;
			if (on) el.setAttribute('data-ncs-dragging', 'true');
			else el.removeAttribute('data-ncs-dragging');
		}
	}

	startMove(event) {
		const items = this.selectedBoxes()
			.filter(box => !box.lock)
			.map(box => ({ id: box.id, start: [...box.box] }));
		if (!items.length) return;
		this.gesture = {
			type: 'move',
			items,
			startX: event.clientX,
			startY: event.clientY,
			alt: event.altKey,
			moved: false,
			duplicated: false,
			before: cloneState(this.state)
		};
		this.attachGesture();
	}

	startResize(event, dir) {
		const box = this.selectedBoxes()[0];
		if (!box || box.lock || this.selection.size !== 1) return;
		this.gesture = {
			type: 'resize',
			dir,
			items: [{ id: box.id, start: [...box.box] }],
			startX: event.clientX,
			startY: event.clientY,
			moved: false,
			duplicated: false,
			before: cloneState(this.state)
		};
		this.attachGesture();
	}

	startMarquee(event) {
		this.gesture = {
			type: 'marquee',
			startX: event.clientX,
			startY: event.clientY,
			moved: false,
			rect: null,
			before: cloneState(this.state)
		};
		this.attachGesture();
	}

	beginAltDuplicate(gesture) {
		const page = this.page();
		const clones = [];
		for (const item of gesture.items) {
			const source = this.boxById(item.id);
			if (!source) continue;
			const clone = makeBox({ ...source, id: `b${this.state.nextId++}`, box: [...item.start] });
			page.boxes.push(clone);
			clones.push({ id: clone.id, start: [...item.start] });
		}
		if (!clones.length) return;
		gesture.items = clones;
		gesture.duplicated = true;
		this.selection = new Set(clones.map(item => item.id));
		this.renderBoxes();
		this.paintFrames();
	}

	applyMove(gesture, vx, vy, disableSnap) {
		const candidates = this.snapCandidates(new Set(gesture.items.map(item => item.id)));
		const primary = gesture.items[0];
		const snappedX = snapAxis(primary.start[0] + vx, primary.start[2], candidates.xs, disableSnap);
		const snappedY = snapAxis(primary.start[1] + vy, primary.start[3], candidates.ys, disableSnap);
		const appliedX = snappedX.value - primary.start[0];
		const appliedY = snappedY.value - primary.start[1];
		for (const item of gesture.items) {
			const box = this.boxById(item.id);
			if (!box) continue;
			box.box = [Math.round(item.start[0] + appliedX), Math.round(item.start[1] + appliedY), item.start[2], item.start[3]];
			this.applyBoxGeometry(box);
			this.checkOverflow(box.id);
		}
		const guides = [];
		if (snappedX.guide !== null) guides.push({ axis: 'x', value: snappedX.guide });
		if (snappedY.guide !== null) guides.push({ axis: 'y', value: snappedY.guide });
		this.pendingGuides = guides;
	}

	applyResize(gesture, vx, vy, disableSnap) {
		const item = gesture.items[0];
		const box = this.boxById(item.id);
		if (!box) return;
		const [sx, sy, sw, sh] = item.start;
		const candidates = this.snapCandidates(new Set([item.id]));
		const guides = [];
		let left = sx;
		let right = sx + sw;
		let top = sy;
		let bottom = sy + sh;
		if (gesture.dir.includes('w')) {
			const snapped = snapEdge(sx + vx, candidates.xs, disableSnap);
			left = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'x', value: snapped.guide });
		}
		if (gesture.dir.includes('e')) {
			const snapped = snapEdge(sx + sw + vx, candidates.xs, disableSnap);
			right = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'x', value: snapped.guide });
		}
		if (gesture.dir.includes('n')) {
			const snapped = snapEdge(sy + vy, candidates.ys, disableSnap);
			top = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'y', value: snapped.guide });
		}
		if (gesture.dir.includes('s')) {
			const snapped = snapEdge(sy + sh + vy, candidates.ys, disableSnap);
			bottom = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'y', value: snapped.guide });
		}
		if (right - left < MIN_W) {
			if (gesture.dir.includes('w')) left = right - MIN_W;
			else right = left + MIN_W;
		}
		if (bottom - top < MIN_H) {
			if (gesture.dir.includes('n')) top = bottom - MIN_H;
			else bottom = top + MIN_H;
		}
		box.box = [Math.round(left), Math.round(top), Math.round(right - left), Math.round(bottom - top)];
		this.applyBoxGeometry(box);
		this.checkOverflow(box.id);
		this.showSizeBadge(box);
		this.pendingGuides = guides;
	}

	applyMarquee(gesture, event) {
		if (!this.marqueeEl) {
			this.marqueeEl = this.ownerDocument.createElement('div');
			this.marqueeEl.className = 'ncs-marquee';
			this.els.chrome.append(this.marqueeEl);
		}
		const chromeRect = this.els.chrome.getBoundingClientRect();
		const left = Math.min(gesture.startX, event.clientX);
		const top = Math.min(gesture.startY, event.clientY);
		const right = Math.max(gesture.startX, event.clientX);
		const bottom = Math.max(gesture.startY, event.clientY);
		gesture.rect = { left, top, right, bottom };
		this.marqueeEl.hidden = false;
		this.marqueeEl.style.left = `${Math.round(left - chromeRect.left)}px`;
		this.marqueeEl.style.top = `${Math.round(top - chromeRect.top)}px`;
		this.marqueeEl.style.width = `${Math.round(right - left)}px`;
		this.marqueeEl.style.height = `${Math.round(bottom - top)}px`;
	}

	onGestureMove(event) {
		const gesture = this.gesture;
		if (!gesture) return;
		const dx = event.clientX - gesture.startX;
		const dy = event.clientY - gesture.startY;
		if (!gesture.moved) {
			if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
			gesture.moved = true;
			if (gesture.type === 'move' && gesture.alt && !gesture.duplicated) this.beginAltDuplicate(gesture);
			if (gesture.type !== 'marquee') this.setDragging(true);
		}
		if (gesture.type === 'marquee') {
			this.applyMarquee(gesture, event);
			return;
		}
		const rect = this.els.surface.getBoundingClientRect();
		const viewBox = this.viewBox();
		const vx = dx * (viewBox.w / (rect.width || 1));
		const vy = dy * (viewBox.h / (rect.height || 1));
		const disableSnap = event.ctrlKey || event.metaKey;
		if (gesture.type === 'move') this.applyMove(gesture, vx, vy, disableSnap);
		else this.applyResize(gesture, vx, vy, disableSnap);
		this.positionChrome();
	}

	onGestureUp() {
		const gesture = this.gesture;
		this.gesture = null;
		this.detachGesture();
		this.clearGuides();
		this.hideSizeBadge();
		if (this.marqueeEl) this.marqueeEl.hidden = true;

		if (gesture.type === 'marquee') {
			if (!gesture.moved || !gesture.rect) {
				this.selection.clear();
				this.paintSelection();
				return;
			}
			const rect = gesture.rect;
			const picked = this.page().boxes.filter(box => {
				if (box.lock) return false;
				const el = this.boxElements.get(box.id);
				if (!el) return false;
				const boxRect = el.getBoundingClientRect();
				return !(boxRect.right < rect.left || boxRect.left > rect.right || boxRect.bottom < rect.top || boxRect.top > rect.bottom);
			});
			this.selection = new Set(picked.map(box => box.id));
			this.paintSelection();
			return;
		}

		this.setDragging(false);
		// A click that never moved must leave the surface DOM alone — the `dblclick` that
		// follows a double pointerdown targets the box element, and re-rendering here would
		// replace it before that event fires.
		if (!gesture.moved) {
			this.paintSelection();
			return;
		}
		if (JSON.stringify(gesture.before) !== JSON.stringify(this.state)) this.pushHistory(gesture.before);
		this.renderBoxes();
		this.paintSelection();
		this.notify();
	}

	// ── events ─────────────────────────────────────────────────────────────

	onSurfacePointerDown(event) {
		if (event.button !== 0 || this.gesture || this.sourceMode) return;
		const target = event.target;
		const boxEl = target && target.closest ? target.closest('.ncs-box') : null;
		if (boxEl && this.els.surface.contains(boxEl)) {
			const id = boxEl.dataset.ncsId;
			const box = this.boxById(id);
			if (!box) return;
			if (this.editingId === id) return;
			if (this.editingId) this.commitEditing();
			if (target.closest('.ncs-dropzone')) {
				if (event.shiftKey) this.toggleSelection(id);
				else if (!this.selection.has(id)) this.selection = new Set(this.groupMembers(id));
				this.paintSelection();
				return;
			}
			if (event.shiftKey) this.toggleSelection(id);
			else if (!this.selection.has(id)) this.selection = new Set(this.groupMembers(id));
			this.paintSelection();
			event.preventDefault();
			if (!box.lock) this.startMove(event);
			return;
		}
		if (this.editingId) this.commitEditing();
		event.preventDefault();
		this.startMarquee(event);
	}

	toggleSelection(id) {
		if (this.selection.has(id)) this.selection.delete(id);
		else this.selection.add(id);
	}

	onSurfaceDoubleClick(event) {
		if (this.sourceMode) return;
		const target = event.target;
		const boxEl = target && target.closest ? target.closest('.ncs-box') : null;
		if (!boxEl || !this.els.surface.contains(boxEl)) return;
		if (target.closest('.ncs-dropzone')) return;
		event.preventDefault();
		this.enterEditing(boxEl.dataset.ncsId, event);
	}

	onChromePointerDown(event) {
		if (event.button !== 0 || this.gesture || this.sourceMode) return;
		const handle = event.target && event.target.closest ? event.target.closest('.ncs-handle') : null;
		if (!handle) return;
		event.preventDefault();
		this.startResize(event, handle.getAttribute('data-ncs-handle'));
	}

	onDockClick(event) {
		const button = event.target && event.target.closest ? event.target.closest('[data-ncs-dock]') : null;
		if (!button) return;
		this.addBox(button.getAttribute('data-ncs-dock'));
	}

	onRootClick(event) {
		const target = event.target;
		if (!target || !target.closest) return;
		const dropAct = target.closest('[data-ncs-drop-act]');
		if (dropAct) {
			this.applyDropzoneAction(dropAct);
			return;
		}
		const act = target.closest('[data-ncs-act]');
		if (act) {
			const name = act.getAttribute('data-ncs-act');
			if (name === 'undo') this.undo();
			else if (name === 'redo') this.redo();
			else if (name === 'source') this.setSourceMode(!this.sourceMode);
			else if (name === 'new-page') this.addPage();
			return;
		}
		const pageAct = target.closest('[data-ncs-page-act]');
		if (pageAct) {
			const index = Number(pageAct.dataset.ncsPage);
			if (pageAct.getAttribute('data-ncs-page-act') === 'duplicate') this.duplicatePage(index);
			else this.deletePage(index);
			return;
		}
		const pageButton = target.closest('[data-ncs-page]');
		if (pageButton) this.selectPage(Number(pageButton.getAttribute('data-ncs-page')));
	}

	onRootKeyDown(event) {
		const target = event.target;
		if (event.key !== 'Enter' || !target || !target.matches || !target.matches('[data-ncs-drop-url]')) return;
		event.preventDefault();
		const id = target.getAttribute('data-ncs-drop-url');
		const value = target.value.trim();
		if (id && value) this.setBoxImage(id, value);
	}

	applyDropzoneAction(button) {
		const zone = button.closest('.ncs-dropzone');
		if (!zone) return;
		const id = zone.getAttribute('data-ncs-dropzone');
		if (!id) return;
		if (button.getAttribute('data-ncs-drop-act') === 'pick') {
			this.pickImageFor(id);
			return;
		}
		const input = zone.querySelector('[data-ncs-drop-url]');
		const value = input ? input.value.trim() : '';
		if (value) this.setBoxImage(id, value);
	}

	onDocumentPointerDown(event) {
		const inside = this.els.root ? this.els.root.contains(event.target) : false;
		this.lastActive = inside;
		if (this.editingId) {
			const el = this.boxElements.get(this.editingId);
			if (!el || !el.contains(event.target)) this.commitEditing();
		}
	}

	onDocumentKeyDown(event) {
		if (!this.lastActive || this.destroyed) return;
		const target = event.target;
		const tag = target && target.nodeType === 1 ? target.tagName : '';
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
		if (this.sourceMode) return;

		if (this.editingId) {
			if (event.key === 'Escape') {
				event.preventDefault();
				this.commitEditing();
				this.paintSelection();
			}
			return;
		}

		const mod = event.ctrlKey || event.metaKey;
		if (mod && event.key.toLowerCase() === 'z') {
			event.preventDefault();
			if (event.shiftKey) this.redo();
			else this.undo();
			return;
		}
		if (mod && event.key.toLowerCase() === 'y') {
			event.preventDefault();
			this.redo();
			return;
		}
		if (event.key === 'Escape') {
			if (this.selection.size) {
				event.preventDefault();
				this.selection.clear();
				this.paintSelection();
			}
			return;
		}
		if (!this.selection.size) return;

		if (event.key === 'Delete' || event.key === 'Backspace') {
			if (mod || event.altKey) return;
			event.preventDefault();
			this.deleteSelection();
			return;
		}
		const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
		const delta = deltas[event.key];
		if (!delta) return;
		event.preventDefault();
		const step = event.shiftKey ? 20 : 10;
		this.applyMutation(() => {
			for (const box of this.selectedBoxes()) {
				if (box.lock) continue;
				box.box = [box.box[0] + delta[0] * step, box.box[1] + delta[1] * step, box.box[2], box.box[3]];
			}
		});
	}
}

if (!customElements.get('nui-canvas-studio')) {
	customElements.define('nui-canvas-studio', NuiCanvasStudio);
}

export { NuiCanvasStudio };
export default NuiCanvasStudio;
