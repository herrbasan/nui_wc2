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
import {
	applyFormatToSelection,
	domToMarkdown,
	getEditableBlocks,
	querySelectionState,
	restoreSelection,
	saveSelection
} from './nui-doc-inline.js';
import { markdownToHtml, markdownPresetClasses, serializeYaml } from '../../markdown.js';
import '../../md-blocks.js';
import './nui-doc-studio.js';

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
	Object.freeze({ value: '100', label: '100%' }),
	Object.freeze({ value: '125', label: '125%' }),
	Object.freeze({ value: '150', label: '150%' })
]);

const ZOOM_STEPS = Object.freeze([50, 75, 100, 125, 150]);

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

const SHAPE_OPTIONS = Object.freeze([
	Object.freeze({ value: 'rect', label: 'Rectangle', token: 'Rect' }),
	Object.freeze({ value: 'circle', label: 'Circle', token: 'Circle' }),
	Object.freeze({ value: 'triangle', label: 'Triangle', token: 'Tri' }),
	Object.freeze({ value: 'diamond', label: 'Diamond', token: 'Diam' }),
	Object.freeze({ value: 'pill', label: 'Pill', token: 'Pill' }),
	Object.freeze({ value: 'line', label: 'Line', token: 'Line' }),
	Object.freeze({ value: 'arrow', label: 'Arrow', token: 'Arrow' })
]);

const TEMPLATE_PRESETS = Object.freeze([
	Object.freeze({ id: 'heading', icon: 'format_size', label: 'Heading' }),
	Object.freeze({ id: 'card', icon: 'article', label: 'Card' }),
	Object.freeze({ id: 'stat', icon: 'analytics', label: 'Stat' }),
	Object.freeze({ id: 'quote', icon: 'format_quote', label: 'Quote' }),
	Object.freeze({ id: 'table', icon: 'table_view', label: 'Table' })
]);

const BOX_PRESETS = Object.freeze({
	box: Object.freeze({
		w: 520, h: 280,
		attrs: Object.freeze({ fill: 'card', border: 'subtle', radius: 'md', pad: 'md' }),
		markdown: '### New Box\n\nDouble-click to edit Markdown.'
	}),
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
	}),
	shape: Object.freeze({
		w: 280, h: 280,
		attrs: Object.freeze({ fill: 'accent', border: 'none', align: 'center', valign: 'center', pad: 'md', shape: 'circle' }),
		markdown: '',
		kind: 'shape'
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
const DISTRIBUTE_OPTIONS = [
	{ id: 'horizontal', label: 'Distribute horizontally', token: 'H' },
	{ id: 'vertical', label: 'Distribute vertically', token: 'V' }
];
const MATCH_SIZE_OPTIONS = [
	{ id: 'width', label: 'Match width', token: 'W' },
	{ id: 'height', label: 'Match height', token: 'H' }
];
const LAYER_OPTIONS = [
	{ id: 'front', label: 'Bring to front', token: 'Front' },
	{ id: 'forward', label: 'Bring forward', token: '+1' },
	{ id: 'backward', label: 'Send backward', token: '-1' },
	{ id: 'back', label: 'Send to back', token: 'Back' }
];
const BLOCK_TAG_OPTIONS = [
	{ tag: 'H1', label: 'Heading 1', token: 'H1' },
	{ tag: 'H2', label: 'Heading 2', token: 'H2' },
	{ tag: 'H3', label: 'Heading 3', token: 'H3' },
	{ tag: 'P', label: 'Paragraph', token: 'P' }
];

// The box attributes the format round-trips, in the order they are written.
const STYLE_FIELDS = ['shape', 'fill', 'radius', 'border', 'shadow', 'pad', 'align', 'valign', 'mode', 'fit'];

const SVG_NS = 'http://www.w3.org/2000/svg';

function normalizeAngle(raw) {
	if (raw == null || raw === '') return null;
	const n = Math.round(Number(raw));
	if (!Number.isFinite(n)) return null;
	const norm = ((n % 360) + 360) % 360;
	return norm === 0 ? null : norm;
}

function buildShapeSvg(doc, shape) {
	const svg = doc.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('class', 'ncs-shape-svg');
	svg.setAttribute('viewBox', '0 0 100 100');
	svg.setAttribute('preserveAspectRatio', 'none');
	svg.setAttribute('aria-hidden', 'true');
	let geom;
	if (shape === 'circle') {
		geom = doc.createElementNS(SVG_NS, 'ellipse');
		geom.setAttribute('cx', '50');
		geom.setAttribute('cy', '50');
		geom.setAttribute('rx', '48');
		geom.setAttribute('ry', '48');
	} else if (shape === 'triangle') {
		geom = doc.createElementNS(SVG_NS, 'polygon');
		geom.setAttribute('points', '50,3 97,97 3,97');
	} else if (shape === 'diamond') {
		geom = doc.createElementNS(SVG_NS, 'polygon');
		geom.setAttribute('points', '50,2 98,50 50,98 2,50');
	} else if (shape === 'pill') {
		geom = doc.createElementNS(SVG_NS, 'rect');
		geom.setAttribute('x', '2');
		geom.setAttribute('y', '2');
		geom.setAttribute('width', '96');
		geom.setAttribute('height', '96');
		geom.setAttribute('rx', '48');
		geom.setAttribute('ry', '48');
	} else if (shape === 'line') {
		geom = doc.createElementNS(SVG_NS, 'line');
		geom.setAttribute('x1', '2');
		geom.setAttribute('y1', '50');
		geom.setAttribute('x2', '98');
		geom.setAttribute('y2', '50');
	} else if (shape === 'arrow') {
		geom = doc.createElementNS(SVG_NS, 'path');
		geom.setAttribute('d', 'M 2 50 L 94 50 M 78 24 L 96 50 L 78 76');
	} else {
		geom = doc.createElementNS(SVG_NS, 'rect');
		geom.setAttribute('x', '2');
		geom.setAttribute('y', '2');
		geom.setAttribute('width', '96');
		geom.setAttribute('height', '96');
		geom.setAttribute('rx', '4');
		geom.setAttribute('ry', '4');
	}
	geom.setAttribute('class', 'ncs-shape-geom');
	geom.setAttribute('vector-effect', 'non-scaling-stroke');
	svg.append(geom);
	return svg;
}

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
	const shape = partial.shape || null;
	const kind = partial.kind === 'image' ? 'image' : (partial.kind === 'shape' || shape ? 'shape' : null);
	return {
		id: partial.id,
		box: partial.box ? [...partial.box] : null,
		z: partial.z == null ? null : partial.z,
		rotate: normalizeAngle(partial.rotate),
		group: partial.group == null ? null : String(partial.group),
		lock: partial.lock === true,
		shape,
		fill: partial.fill || null,
		radius: partial.radius || null,
		border: partial.border || null,
		shadow: partial.shadow || null,
		pad: partial.pad || null,
		align: partial.align || null,
		valign: partial.valign || null,
		mode: partial.mode || null,
		fit: partial.fit || null,
		kind,
		// The preset is kept VERBATIM. A Box is an `mb:block`, and the block's preset
		// is part of the document, not a Canvas concept: dropping the modifier
		// ("card:note" -> nothing, "image:hero" -> "image") silently degraded every
		// deck that was loaded and saved.
		preset: partial.preset == null ? null : String(partial.preset),
		markdown: typeof partial.markdown === 'string' ? partial.markdown : ''
	};
}

function readBlockBox(node, id) {
	const attrs = node.attrs || {};
	const box = makeBox({ id, box: parseBoxAttr(attrs['data:box']), markdown: node.markdown || '' });
	const z = attrs['data:z'];
	if (z !== undefined && z !== null && Number.isFinite(Number(z))) box.z = Math.round(Number(z));
	box.rotate = normalizeAngle(attrs['data:rotate']);
	if (attrs['data:group'] !== undefined && attrs['data:group'] !== null && attrs['data:group'] !== '') {
		box.group = String(attrs['data:group']);
	}
	box.lock = attrs['data:lock'] === true || attrs['data:lock'] === 'true';
	for (const field of STYLE_FIELDS) {
		const value = attrs[`data:${field}`];
		if (value !== undefined && value !== null && value !== '') box[field] = String(value);
	}
	const preset = node.preset != null ? String(node.preset) : (attrs.preset != null ? String(attrs.preset) : '');
	if (preset) box.preset = preset;
	if (preset.split(':')[0] === 'image') box.kind = 'image';
	else if (box.shape) box.kind = 'shape';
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
		this.state = { title: DEFAULT_TITLE, surface: DEFAULT_SURFACE, meta: null, nextId: 1, pages: [{ surface: DEFAULT_SURFACE, boxes: [] }] };
		this.activePage = 0;
		this.zoom = 'fit';
		this.scale = 1;
		this.selection = new Set();
		this.editingId = null;
		this.embeddedEditor = null;
		// The Table Editor's controls and the Box editing pill are both anchored above
		// the edited box, so they land in the same rect and one occludes the other.
		// While the table owns a selection its toolbar takes the space and the pill
		// yields; `nui-table-selection-change` carries the range (null when cleared).
		this.tableSelectionActive = false;
		this.sourceMode = false;
		this.gridVisible = false;
		this.presentMode = false;
		this.clipboard = null;
		this.pasteCount = 0;
		this.dragPageIndex = null;
		this.gesture = null;
		this.undoStack = [];
		this.redoStack = [];
		this.built = false;
		this.destroyed = false;
		this.els = {};
		this.boxElements = new Map();
		this.frames = new Map();
		this.popoverOpeners = new Map();
		this.editFormatButtons = new Map();
		this.popoverEl = null;
		this.openPopoverId = null;
		this.topMenuEl = null;
		this.openTopMenuId = null;
		this.guideEls = [];
		this.marqueeEl = null;
		this.sizeBadge = null;
		this.resizeObserver = null;
		this.imageTargetId = null;
		this.pendingGuides = [];
		this.lastActive = false;
		this.onDocumentPointerDown = this.onDocumentPointerDown.bind(this);
		this.onDocumentKeyDown = this.onDocumentKeyDown.bind(this);
		this.onDocumentSelectionChange = this.onDocumentSelectionChange.bind(this);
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
		if (this.embeddedEditor) {
			this.embeddedEditor.destroy();
			this.embeddedEditor = null;
		}
		clearTimeout(this.noticeTimer);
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
		this.els.undo = this.iconButton('undo', 'Undo (Ctrl+Z)', 'data-ncs-act', 'undo');
		this.els.redo = this.iconButton('redo', 'Redo (Ctrl+Y)', 'data-ncs-act', 'redo');
		this.els.titleInput = doc.createElement('input');
		this.els.titleInput.type = 'text';
		this.els.titleInput.className = 'ncs-title-input';
		this.els.titleInput.setAttribute('aria-label', 'Document title');
		this.els.titleInput.placeholder = DEFAULT_TITLE;
		this.els.pageIndicator = doc.createElement('span');
		this.els.pageIndicator.className = 'ncs-page-indicator';
		this.els.pageIndicator.setAttribute('aria-live', 'polite');
		left.append(this.els.undo, this.els.redo, this.els.titleInput, this.els.pageIndicator);

		const center = doc.createElement('div');
		center.className = 'ncs-topbar-group ncs-topbar-center';
		center.setAttribute('role', 'toolbar');
		center.setAttribute('aria-label', 'Insert primitives and templates');
		this.els.insertBox = this.topInsertButton('article', 'Box', 'Insert Box', { 'data-ncs-insert': 'box' });
		this.els.insertImage = this.topInsertButton('image', 'Image', 'Insert Image', { 'data-ncs-insert': 'image' });
		this.els.insertShape = this.topInsertButton('aspect_ratio', 'Shape', 'Insert Shape', {
			'data-ncs-menu': 'shape',
			'aria-haspopup': 'menu',
			'aria-expanded': 'false'
		});
		this.els.insertTemplates = this.topInsertButton('wysiwyg', 'Templates', 'Insert Template', {
			'data-ncs-menu': 'templates',
			'aria-haspopup': 'menu',
			'aria-expanded': 'false'
		});
		center.append(this.els.insertBox, this.els.insertImage, this.els.insertShape, this.els.insertTemplates);

		const right = doc.createElement('div');
		right.className = 'ncs-topbar-group';
		this.els.surfaceSelect = this.select('Page surface', SURFACES.map(item => ({ value: item.key, label: item.label })));
		this.els.zoomSelect = this.select('Zoom', ZOOM_OPTIONS.map(item => ({ value: item.value, label: item.label })));
		this.els.gridButton = this.iconButton('grid_on', 'Toggle grid', 'data-ncs-act', 'grid');
		this.els.gridButton.setAttribute('aria-pressed', 'false');
		this.els.presentButton = this.iconButton('play', 'Present slideshow', 'data-ncs-act', 'present');
		this.els.presentButton.setAttribute('aria-pressed', 'false');
		this.els.sourceButton = this.iconButton('code', 'Source', 'data-ncs-act', 'source');
		this.els.sourceButton.setAttribute('aria-pressed', 'false');
		right.append(this.els.surfaceSelect, this.els.zoomSelect, this.els.gridButton, this.els.presentButton, this.els.sourceButton);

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

		// present-mode HUD
		this.els.presentHud = doc.createElement('div');
		this.els.presentHud.className = 'ncs-present-hud';
		this.els.presentHud.setAttribute('role', 'toolbar');
		this.els.presentHud.setAttribute('aria-label', 'Presentation controls');
		this.els.presentHud.hidden = true;
		this.els.presentPrev = this.iconButton('chevron_left', 'Previous page', 'data-ncs-act', 'present-prev');
		this.els.presentCounter = doc.createElement('span');
		this.els.presentCounter.className = 'ncs-present-counter';
		this.els.presentNext = this.iconButton('chevron_right', 'Next page', 'data-ncs-act', 'present-next');
		this.els.presentExit = this.iconButton('close', 'Exit presentation (Esc)', 'data-ncs-act', 'present-exit');
		this.els.presentHud.append(this.els.presentPrev, this.els.presentCounter, this.els.presentNext, this.els.presentExit);

		stage.append(this.els.scroll, this.els.chrome, this.els.presentHud);
		body.append(rail, stage);

		// The studio's message surface. The embedded Doc Studio reports refusals
		// ("cannot be inserted here", "pasted HTML simplified", "N nodes kept as
		// source text") through its `nui-notice` event, because its own toast is a
		// page-level element that an embedded studio does not show. Without a home
		// for those messages, every refusal inside a Box was silent.
		this.els.notice = doc.createElement('div');
		this.els.notice.className = 'ncs-notice';
		this.els.notice.setAttribute('role', 'status');
		this.els.notice.hidden = true;
		// The message and the dismiss control are separate nodes: a sticky
		// diagnostic must be dismissible, and `textContent` would wipe a button.
		this.els.noticeText = doc.createElement('span');
		this.els.noticeText.className = 'ncs-notice-text';
		this.els.noticeClose = doc.createElement('button');
		this.els.noticeClose.type = 'button';
		this.els.noticeClose.className = 'ncs-notice-close';
		this.els.noticeClose.setAttribute('aria-label', 'Dismiss message');
		this.els.noticeClose.textContent = '×';
		this.els.noticeClose.addEventListener('click', () => { this.hideNotice(); });
		this.els.notice.append(this.els.noticeText, this.els.noticeClose);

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

		root.append(topbar, body, this.els.source, this.els.notice, this.els.fileInput);
		this.append(root);
		this.els.root = root;

		this.attach();
		this.built = true;
	}

	attach() {
		this.els.surface.addEventListener('pointerdown', event => this.onSurfacePointerDown(event));
		this.els.surface.addEventListener('dblclick', event => this.onSurfaceDoubleClick(event));
		this.els.chrome.addEventListener('pointerdown', event => this.onChromePointerDown(event));
		this.els.chrome.addEventListener('dblclick', event => this.onChromeDoubleClick(event));
		this.els.scroll.addEventListener('scroll', () => this.positionChrome(), { passive: true });
		this.els.scroll.addEventListener('wheel', event => this.onStageWheel(event), { passive: false });
		this.els.root.addEventListener('click', event => this.onRootClick(event));
		this.els.root.addEventListener('keydown', event => this.onRootKeyDown(event));
		this.els.titleInput.addEventListener('change', event => this.setTitle(event.target.value));
		this.els.titleInput.addEventListener('keydown', event => {
			if (event.key === 'Enter') {
				event.preventDefault();
				this.els.titleInput.blur();
			}
		});
		this.els.surfaceSelect.addEventListener('change', event => this.setSurface(event.target.value));
		this.els.zoomSelect.addEventListener('change', event => this.setZoom(event.target.value));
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
		doc.addEventListener('selectionchange', this.onDocumentSelectionChange);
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
		doc.removeEventListener('selectionchange', this.onDocumentSelectionChange);
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
	}

	// ── small builders ─────────────────────────────────────────────────────

	topInsertButton(icon, text, label, attrs) {
		const doc = this.ownerDocument;
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'ncs-tool-btn';
		button.setAttribute('aria-label', label);
		button.setAttribute('title', label);
		for (const [key, val] of Object.entries(attrs || {})) button.setAttribute(key, val);
		const glyph = doc.createElement('nui-icon');
		glyph.setAttribute('name', icon);
		const span = doc.createElement('span');
		span.textContent = text;
		button.append(glyph, span);
		return button;
	}

	openTopMenu(id, anchor) {
		if (this.openTopMenuId === id) {
			this.closeTopMenu();
			return;
		}
		this.closeTopMenu();
		const doc = this.ownerDocument;
		const menu = doc.createElement('div');
		menu.className = 'ncs-top-menu';
		menu.setAttribute('role', 'menu');
		menu.setAttribute('aria-label', id === 'shape' ? 'Insert shape' : 'Insert template');
		if (id === 'shape') {
			for (const opt of SHAPE_OPTIONS) {
				const item = doc.createElement('button');
				item.type = 'button';
				item.className = 'ncs-top-menu-item';
				item.setAttribute('role', 'menuitem');
				item.setAttribute('data-ncs-shape-pick', opt.value);
				const preview = buildShapeSvg(doc, opt.value);
				preview.classList.add('ncs-menu-shape-icon');
				const span = doc.createElement('span');
				span.textContent = opt.label;
				item.append(preview, span);
				menu.append(item);
			}
		} else {
			for (const preset of TEMPLATE_PRESETS) {
				const item = doc.createElement('button');
				item.type = 'button';
				item.className = 'ncs-top-menu-item';
				item.setAttribute('role', 'menuitem');
				item.setAttribute('data-ncs-insert', preset.id);
				const glyph = doc.createElement('nui-icon');
				glyph.setAttribute('name', preset.icon);
				const span = doc.createElement('span');
				span.textContent = preset.label;
				item.append(glyph, span);
				menu.append(item);
			}
		}
		this.els.root.append(menu);
		const rootRect = this.els.root.getBoundingClientRect();
		const anchorRect = anchor.getBoundingClientRect();
		const maxLeft = Math.max(8, rootRect.width - (menu.offsetWidth || 160) - 8);
		menu.style.left = `${Math.min(maxLeft, Math.max(8, Math.round(anchorRect.left - rootRect.left)))}px`;
		menu.style.top = `${Math.round(anchorRect.bottom - rootRect.top + 4)}px`;
		anchor.setAttribute('aria-expanded', 'true');
		this.topMenuEl = menu;
		this.openTopMenuId = id;
	}

	closeTopMenu() {
		if (this.topMenuEl) this.topMenuEl.remove();
		this.topMenuEl = null;
		if (this.els.insertShape) this.els.insertShape.setAttribute('aria-expanded', 'false');
		if (this.els.insertTemplates) this.els.insertTemplates.setAttribute('aria-expanded', 'false');
		this.openTopMenuId = null;
	}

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

	// A message for the whole canvas. The embedded Doc Studio's own toast is a
	// page-level element it does not show when embedded, so refusals inside a Box
	// arrive here as `nui-notice` events instead. It auto-dismisses, and a new
	// message replaces the old one rather than queueing behind it.
	//
	// `sticky` marks a message that describes a STANDING property of what is
	// open — a parser diagnostic about the loaded document, not a transient
	// refusal. A transient message expires; a standing one waits to be dismissed,
	// because the user may not be looking at the canvas when it appears.
	showNotice(message, { sticky = false } = {}) {
		const notice = this.els.notice;
		if (!notice) return;
		const text = String(message == null ? '' : message);
		if (!text) return;
		this.els.noticeText.textContent = text;
		notice.hidden = false;
		notice.classList.toggle('ncs-notice-sticky', sticky);
		clearTimeout(this.noticeTimer);
		this.noticeTimer = null;
		if (!sticky) {
			this.noticeTimer = setTimeout(() => { this.hideNotice(); }, 5000);
		}
	}

	hideNotice() {
		const notice = this.els.notice;
		if (!notice) return;
		clearTimeout(this.noticeTimer);
		this.noticeTimer = null;
		notice.hidden = true;
		notice.classList.remove('ncs-notice-sticky');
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
		return Boolean(box && box.kind === 'image');
	}

	isShapeBox(box) {
		return Boolean(box && (box.kind === 'shape' || box.shape));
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
		// The Canvas manages `title` and `surface`; every OTHER frontmatter key
		// belongs to the document and is carried through untouched. A deck's
		// author, date, tags and custom metadata were destroyed on every save.
		const meta = {};
		for (const [key, value] of Object.entries(frontmatter)) {
			if (key === 'title' || key === 'surface') continue;
			meta[key] = value;
		}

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
		this.state = { title, surface: docSurface, meta, nextId, pages };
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
		// The parser's diagnostics are the ONLY account of what the Canvas could not
		// carry. A block holds Markdown only (MD-Blocks §4.4), so a nested directive
		// is dropped from the Box — and §1.1 invariant 5 requires that degradation to
		// be reported: "they never disappear silently". Discarding the report made
		// every such document lose structure with no word.
		//
		// A load REPLACES the document, so it also replaces the report: a stale
		// diagnostic from the previous document must not outlive it.
		this.hideNotice();
		this.reportDiagnostics(doc.diagnostics);
	}

	// A short, honest line about what the load could not carry. The parser's own
	// codes are the authority ("nested-columns", "directive-in-block"), so the
	// message names the problem and the line it was on.
	reportDiagnostics(diagnostics) {
		if (!Array.isArray(diagnostics) || !diagnostics.length) return;
		const errors = diagnostics.filter(entry => entry && entry.severity === 'error');
		if (!errors.length) return;
		const first = errors[0];
		const where = first.line ? ` (line ${first.line})` : '';
		const more = errors.length > 1 ? ` and ${errors.length - 1} more` : '';
		// Sticky: the structure is missing from the OPEN DOCUMENT, so the message
		// describes a standing condition — it waits to be dismissed rather than
		// expiring into the same silence the diagnostic was meant to end.
		this.showNotice(`${first.message}${where}${more}.`, { sticky: true });
	}

	serialize() {
		// `title` and `surface` are the Canvas' own; every other frontmatter key is
		// carried through verbatim, so a deck's author, date, tags and custom
		// metadata survive a load -> save round trip.
		// The title keeps its quoted form: a title may hold a colon, and a saved
		// deck's bytes should not shift because the Canvas touched them.
		const lines = ['---', `title: ${JSON.stringify(String(this.state.title || DEFAULT_TITLE))}`, `surface: ${surfaceToken(this.state.surface)}`];
		const meta = this.state.meta;
		if (meta && Object.keys(meta).length) {
			const extra = {};
			for (const [key, value] of Object.entries(meta)) {
				if (key === 'title' || key === 'surface') continue;
				extra[key] = value;
			}
			if (Object.keys(extra).length) lines.push(serializeYaml(extra));
		}
		lines.push('---', '');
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
		if (box.rotate != null) parts.push(`data:rotate=${box.rotate}`);
		if (box.group) parts.push(`data:group=${serializeAttrValue(box.group)}`);
		if (box.lock) parts.push('data:lock=true');
		for (const field of STYLE_FIELDS) {
			if (box[field]) parts.push(`data:${field}=${serializeAttrValue(box[field])}`);
		}
			// The preset is written back VERBATIM, so a deck that was loaded and saved
			// keeps its presets. An image Box still gets `preset=image` when it has no
			// preset of its own — that is what makes it an image primitive.
			if (box.preset) parts.push(`preset=${serializeAttrValue(box.preset)}`);
			else if (box.kind === 'image') parts.push('preset=image');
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

	setTitle(title) {
		const clean = String(title == null ? '' : title).trim() || DEFAULT_TITLE;
		if (clean === this.state.title) {
			if (this.els.titleInput) this.els.titleInput.value = clean;
			return;
		}
		this.commitEditing();
		this.applyMutation(() => { this.state.title = clean; });
	}

	getTitle() {
		return this.state.title;
	}

	setZoom(value) {
		const key = String(value);
		if (!ZOOM_OPTIONS.some(option => option.value === key)) {
			throw new RangeError(`setZoom: unknown zoom "${value}" — expected one of ${ZOOM_OPTIONS.map(o => o.value).join(', ')}`);
		}
		this.zoom = key;
		this.renderAll();
	}

	stepZoom(direction) {
		const currentPct = this.zoom === 'fit' ? Math.round(this.scale * 100) : Number(this.zoom);
		let next;
		if (direction > 0) {
			next = ZOOM_STEPS.find(step => step > currentPct + 2) || ZOOM_STEPS[ZOOM_STEPS.length - 1];
		} else {
			const lower = [...ZOOM_STEPS].reverse().find(step => step < currentPct - 2);
			next = lower || ZOOM_STEPS[0];
		}
		this.setZoom(String(next));
	}

	setGrid(on) {
		const value = Boolean(on);
		if (value === this.gridVisible) return;
		this.gridVisible = value;
		if (this.els.gridButton) this.els.gridButton.setAttribute('aria-pressed', String(value));
		if (this.els.surface) this.els.surface.toggleAttribute('data-ncs-grid', value);
	}

	isGridVisible() {
		return this.gridVisible;
	}

	setPresentMode(on) {
		const value = Boolean(on);
		if (value === this.presentMode) return;
		this.commitEditing();
		if (value && this.sourceMode) this.setSourceMode(false);
		this.presentMode = value;
		if (value) {
			this.selection.clear();
			this.closePopover();
			this.closeTopMenu();
		}
		this.els.root.toggleAttribute('data-ncs-present', value);
		this.els.presentButton.setAttribute('aria-pressed', String(value));
		this.els.presentHud.hidden = !value;
		this.renderAll();
	}

	isPresentMode() {
		return this.presentMode;
	}

	movePage(fromIndex, toIndex) {
		const count = this.state.pages.length;
		if (fromIndex < 0 || fromIndex >= count) throw new RangeError(`movePage: invalid fromIndex ${fromIndex}`);
		if (toIndex < 0 || toIndex >= count) throw new RangeError(`movePage: invalid toIndex ${toIndex}`);
		if (fromIndex === toIndex) return false;
		this.commitEditing();
		const before = cloneState(this.state);
		const [moved] = this.state.pages.splice(fromIndex, 1);
		this.state.pages.splice(toIndex, 0, moved);
		this.pushHistory(before);
		if (this.activePage === fromIndex) this.activePage = toIndex;
		else if (fromIndex < this.activePage && toIndex >= this.activePage) this.activePage -= 1;
		else if (fromIndex > this.activePage && toIndex <= this.activePage) this.activePage += 1;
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

	addBox(preset = 'box', overrides = null) {
		if (!Object.prototype.hasOwnProperty.call(BOX_PRESETS, preset)) {
			throw new RangeError(`addBox: unknown preset "${preset}" — expected one of ${Object.keys(BOX_PRESETS).join(', ')}`);
		}
		this.commitEditing();
		const spec = BOX_PRESETS[preset];
		const page = this.page();
		const viewBox = this.viewBox();
		const margin = 40;
		const reqW = overrides && overrides._w ? overrides._w : spec.w;
		const reqH = overrides && overrides._h ? overrides._h : spec.h;
		const width = Math.min(reqW, Math.max(MIN_W, viewBox.w - margin * 2));
		const height = Math.min(reqH, Math.max(MIN_H, viewBox.h - margin * 2));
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
		if (overrides) {
			for (const [field, value] of Object.entries(overrides)) {
				if (field === '_w' || field === '_h') continue;
				box[field] = value;
			}
			if (box.shape) box.kind = 'shape';
		}
		this.applyMutation(() => { page.boxes.push(box); });
		this.selection = new Set([id]);
		this.paintSelection();
		return box;
	}

	addShape(shape = 'circle') {
		if (!SHAPE_OPTIONS.some(opt => opt.value === shape)) {
			throw new RangeError(`addShape: unknown shape "${shape}" — expected one of ${SHAPE_OPTIONS.map(o => o.value).join(', ')}`);
		}
		if (shape === 'line' || shape === 'arrow') {
			return this.addBox('shape', {
				shape,
				kind: 'shape',
				fill: 'accent',
				border: 'strong',
				pad: 'none',
				_w: 420,
				_h: 60
			});
		}
		return this.addBox('shape', { shape, kind: 'shape' });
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
			this.closeTopMenu();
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
		if (this.els.titleInput && this.ownerDocument.activeElement !== this.els.titleInput) {
			this.els.titleInput.value = this.state.title || DEFAULT_TITLE;
		}
		this.els.surfaceSelect.value = this.getSurface();
		this.els.zoomSelect.value = this.zoom;
		this.els.gridButton.setAttribute('aria-pressed', String(this.gridVisible));
		this.els.presentButton.setAttribute('aria-pressed', String(this.presentMode));
		if (this.els.presentHud) {
			this.els.presentCounter.textContent = `${this.activePage + 1} / ${this.state.pages.length}`;
			this.els.presentPrev.disabled = this.activePage <= 0;
			this.els.presentNext.disabled = this.activePage >= this.state.pages.length - 1;
		}
	}

	buildThumb(page) {
		const doc = this.ownerDocument;
		const viewBox = SURFACE_VIEWBOXES[page.surface] || SURFACE_VIEWBOXES[DEFAULT_SURFACE];
		const thumb = doc.createElement('div');
		thumb.className = 'ncs-thumb';
		thumb.setAttribute('aria-hidden', 'true');
		thumb.style.aspectRatio = `${viewBox.w} / ${viewBox.h}`;
		thumb.style.setProperty('--ncs-vw', String(viewBox.w));
		thumb.style.setProperty('--ncs-vh', String(viewBox.h));
		page.boxes.forEach((box, index) => {
			const el = doc.createElement('div');
			el.className = 'ncs-box ncs-thumb-box';
			for (const cls of markdownPresetClasses(box.preset)) el.classList.add(cls);
			for (const field of STYLE_FIELDS) if (box[field]) el.setAttribute(`data-${field}`, box[field]);
			el.style.setProperty('--ncs-x', String(box.box[0]));
			el.style.setProperty('--ncs-y', String(box.box[1]));
			el.style.setProperty('--ncs-w', String(box.box[2]));
			el.style.setProperty('--ncs-h', String(box.box[3]));
			el.style.setProperty('--ncs-z', String(this.effectiveZ(box, index)));
			el.style.setProperty('--ncs-rot', `${box.rotate || 0}deg`);
			if (this.isShapeBox(box)) el.append(buildShapeSvg(doc, box.shape || 'rect'));
			const body = doc.createElement('div');
			body.className = 'ncs-box-body';
			if (!this.needsImage(box)) body.innerHTML = markdownToHtml(box.markdown, { frontmatter: false });
			el.append(body);
			thumb.append(el);
		});
		return thumb;
	}

	renderRail() {
		const doc = this.ownerDocument;
		const list = this.els.railList;
		list.textContent = '';
		const only = this.state.pages.length === 1;
		this.state.pages.forEach((page, index) => {
			const card = doc.createElement('div');
			card.className = 'ncs-page-card';
			card.dataset.ncsPageIndex = String(index);
			card.draggable = !only;
			if (index === this.activePage) card.setAttribute('data-ncs-current', 'true');

			const main = doc.createElement('button');
			main.type = 'button';
			main.className = 'ncs-page-card-main';
			main.setAttribute('data-ncs-page', String(index));
			if (index === this.activePage) main.setAttribute('aria-current', 'true');

			const thumb = this.buildThumb(page);

			const footer = doc.createElement('div');
			footer.className = 'ncs-page-footer';

			const number = doc.createElement('span');
			number.className = 'ncs-page-num';
			number.textContent = `${index + 1}`;

			const title = doc.createElement('span');
			title.className = 'ncs-page-title';
			const textSnippet = page.boxes.filter(box => !this.isImageBox(box) && !hasImage(box)).map(box => snippetOf(box.markdown)).find(Boolean);
			const snippet = textSnippet || page.boxes.map(box => snippetOf(box.markdown)).find(Boolean);
			title.textContent = snippet || 'Empty page';

			const meta = doc.createElement('span');
			meta.className = 'ncs-page-meta';
			const count = page.boxes.length;
			meta.textContent = `${count} box${count === 1 ? '' : 'es'} · ${surfaceLabel(page.surface)}`;

			const info = doc.createElement('div');
			info.className = 'ncs-page-info';
			info.append(title, meta);

			footer.append(number, info);
			main.append(thumb, footer);

			const actions = doc.createElement('div');
			actions.className = 'ncs-page-card-actions';
			const duplicate = this.iconButton('content_copy', `Duplicate page ${index + 1}`, 'data-ncs-page-act', 'duplicate');
			duplicate.dataset.ncsPage = String(index);
			const remove = this.iconButton('delete', `Delete page ${index + 1}`, 'data-ncs-page-act', 'delete');
			remove.dataset.ncsPage = String(index);
			remove.disabled = only;
			actions.append(duplicate, remove);

			if (!only) {
				card.addEventListener('dragstart', event => {
					this.dragPageIndex = index;
					card.setAttribute('data-ncs-dragging', 'true');
					if (event.dataTransfer) {
						event.dataTransfer.effectAllowed = 'move';
						event.dataTransfer.setData('text/plain', String(index));
					}
				});
				card.addEventListener('dragend', () => {
					this.dragPageIndex = null;
					this.clearPageDropMarkers();
				});
				card.addEventListener('dragover', event => {
					if (this.dragPageIndex === null || this.dragPageIndex === index) return;
					event.preventDefault();
					if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
					const rect = card.getBoundingClientRect();
					const after = event.clientY > rect.top + rect.height / 2;
					this.clearPageDropMarkers();
					card.setAttribute(after ? 'data-ncs-drop-after' : 'data-ncs-drop-before', 'true');
				});
				card.addEventListener('drop', event => {
					if (this.dragPageIndex === null || this.dragPageIndex === index) return;
					event.preventDefault();
					const rect = card.getBoundingClientRect();
					const after = event.clientY > rect.top + rect.height / 2;
					const from = this.dragPageIndex;
					let to = after ? index + 1 : index;
					if (from < to) to -= 1;
					this.dragPageIndex = null;
					this.clearPageDropMarkers();
					if (from !== to) this.movePage(from, to);
				});
			}

			card.append(main, actions);
			list.append(card);
		});
	}

	clearPageDropMarkers() {
		if (!this.els.railList) return;
		for (const el of this.els.railList.querySelectorAll('.ncs-page-card')) {
			el.removeAttribute('data-ncs-dragging');
			el.removeAttribute('data-ncs-drop-before');
			el.removeAttribute('data-ncs-drop-after');
		}
	}

	applyScale() {
		if (!this.built) return;
		const scroll = this.els.scroll;
		const viewBox = this.viewBox();
		const style = this.ownerDocument.defaultView.getComputedStyle(scroll);
		const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
		const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
		const availW = Math.max(160, scroll.clientWidth - padX);
		const availH = Math.max(120, scroll.clientHeight - padY);
		const scale = (this.presentMode || this.zoom === 'fit')
			? Math.min(availW / viewBox.w, availH / viewBox.h)
			: Number(this.zoom) / 100;
		this.scale = Number.isFinite(scale) && scale > 0 ? scale : 1;
		const width = Math.max(1, Math.round(viewBox.w * this.scale));
		const height = Math.max(1, Math.round(viewBox.h * this.scale));
		this.els.surface.style.width = `${width}px`;
		this.els.surface.style.height = `${height}px`;
		this.els.surface.style.setProperty('--ncs-vw', String(viewBox.w));
		this.els.surface.style.setProperty('--ncs-vh', String(viewBox.h));
		this.els.surface.toggleAttribute('data-ncs-grid', this.gridVisible && !this.presentMode);
	}

	renderBoxes() {
		const doc = this.ownerDocument;
		const surface = this.els.surface;
		surface.textContent = '';
		this.boxElements.clear();
		const page = this.page();
		if (!page) return;
		if (!page.boxes.length && !this.presentMode) {
			const empty = doc.createElement('div');
			empty.className = 'ncs-empty';
			empty.setAttribute('aria-hidden', 'true');
			const glyph = doc.createElement('nui-icon');
			glyph.setAttribute('name', 'aspect_ratio');
			const text = doc.createElement('p');
			text.textContent = 'Insert a Box, Image, Shape, or Template from the top bar';
			empty.append(glyph, text);
			surface.append(empty);
		}
		page.boxes.forEach((box, index) => {
			const el = doc.createElement('div');
			el.className = 'ncs-box';
			el.dataset.ncsId = box.id;
			// A Box renders the block's CONTENT, not the block wrapper, so the
			// block's preset has to be applied here or the Box shows plain Markdown
			// for a document that says `preset=card:note`.
			for (const cls of markdownPresetClasses(box.preset)) el.classList.add(cls);
			for (const field of STYLE_FIELDS) if (box[field]) el.setAttribute(`data-${field}`, box[field]);
			if (box.lock) el.setAttribute('data-lock', 'true');
			if (box.group) el.setAttribute('data-group', box.group);
			if (this.isImageBox(box)) el.setAttribute('data-ncs-image', 'true');
			if (this.isShapeBox(box)) {
				el.setAttribute('data-ncs-shape', box.shape || 'rect');
				el.append(buildShapeSvg(doc, box.shape || 'rect'));
			}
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
		el.style.setProperty('--ncs-rot', `${box.rotate || 0}deg`);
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
			if (single && !box.lock && !this.editingId) {
				for (const dir of HANDLE_DIRECTIONS) {
					const handle = doc.createElement('span');
					handle.className = 'ncs-handle';
					handle.setAttribute('data-ncs-handle', dir);
					frame.append(handle);
				}
				const rotateStem = doc.createElement('span');
				rotateStem.className = 'ncs-rotate-stem';
				const rotateHandle = doc.createElement('span');
				rotateHandle.className = 'ncs-handle ncs-rotate-handle';
				rotateHandle.setAttribute('data-ncs-handle', 'rotate');
				rotateHandle.setAttribute('title', 'Drag to rotate (Shift = 15° snap, double-click = reset)');
				frame.append(rotateStem, rotateHandle);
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
			frame.style.transform = box.rotate ? `rotate(${box.rotate}deg)` : '';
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
			// A rotated box is drawn as a rotated RECTANGLE, so its visual extent is
			// the axis-aligned hull of that rectangle — not the unrotated box. The
			// pill is placed against this, and an unrotated bound would put it on
			// top of the box's own content.
			const w = box.box[2];
			const h = box.box[3];
			const angle = (box.rotate || 0) * Math.PI / 180;
			const cos = Math.abs(Math.cos(angle));
			const sin = Math.abs(Math.sin(angle));
			const halfW = (w * cos + h * sin) / 2;
			const halfH = (w * sin + h * cos) / 2;
			const cx = box.box[0] + w / 2;
			const cy = box.box[1] + h / 2;
			left = Math.min(left, cx - halfW);
			top = Math.min(top, cy - halfH);
			right = Math.max(right, cx + halfW);
			bottom = Math.max(bottom, cy + halfH);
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
		const open = Boolean(bounds) && !this.gesture && !this.sourceMode && !this.presentMode
			&& !(this.editingId && this.tableSelectionActive);
		// The attribute, not the property: the element may not be upgraded yet, and the
		// stylesheet keys visibility off `nui-context-toolbar[open]`.
		pill.toggleAttribute('open', open);
		if (!open) {
			this.closePopover();
			return;
		}
		const chromeRect = this.els.chrome.getBoundingClientRect();
		const margin = 8;
		const width = pill.offsetWidth || 240;
		const height = pill.offsetHeight || 40;
		const boxes = this.selectedBoxes();
		const hasRotateKnob = boxes.length === 1 && !boxes[0].lock && !this.editingId;
		const topGap = hasRotateKnob ? 38 : PILL_GAP;
		const above = bounds.top - height - topGap;
		const rawTop = above < margin ? bounds.bottom + PILL_GAP : above;
		const maxLeft = Math.max(margin, chromeRect.width - width - margin);
		const maxTop = Math.max(margin, chromeRect.height - height - margin);
		const left = Math.min(maxLeft, Math.max(margin, Math.round(bounds.left + bounds.width / 2 - width / 2)));
		const top = Math.min(maxTop, Math.max(margin, Math.round(rawTop)));
		pill.style.left = `${left}px`;
		pill.style.top = `${top}px`;
	}

	positionPopover() {
		if (!this.popoverEl || !this.openPopoverId) return;
		const opener = this.popoverOpeners.get(this.openPopoverId);
		if (!opener || !opener.button.isConnected) {
			this.closePopover();
			return;
		}
		const buttonRect = opener.button.getBoundingClientRect();
		const chromeRect = this.els.chrome.getBoundingClientRect();
		const margin = 8;
		const popWidth = this.popoverEl.offsetWidth || 220;
		const popHeight = this.popoverEl.offsetHeight || 0;
		const spaceBelow = chromeRect.bottom - buttonRect.bottom - margin;
		const spaceAbove = buttonRect.top - chromeRect.top - margin;
		const flip = popHeight > spaceBelow && spaceAbove > spaceBelow;
		const rawTop = flip
			? buttonRect.top - chromeRect.top - popHeight - 6
			: buttonRect.bottom - chromeRect.top + 6;
		const rawLeft = buttonRect.left - chromeRect.left;
		const maxLeft = Math.max(margin, chromeRect.width - popWidth - margin);
		const maxTop = Math.max(margin, chromeRect.height - popHeight - margin);
		this.popoverEl.style.left = `${Math.min(maxLeft, Math.max(margin, Math.round(rawLeft)))}px`;
		this.popoverEl.style.top = `${Math.min(maxTop, Math.max(margin, Math.round(rawTop)))}px`;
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

	showAngleBadge(box) {
		if (!this.sizeBadge) {
			this.sizeBadge = this.ownerDocument.createElement('div');
			this.sizeBadge.className = 'ncs-size-badge';
			this.els.chrome.append(this.sizeBadge);
		}
		const rect = this.surfaceRect();
		const viewBox = this.viewBox();
		const unit = rect.width / viewBox.w;
		this.sizeBadge.hidden = false;
		this.sizeBadge.textContent = `${box.rotate || 0}°`;
		this.sizeBadge.style.left = `${Math.round(rect.left + (box.box[0] + box.box[2] / 2) * unit + 14)}px`;
		this.sizeBadge.style.top = `${Math.round(rect.top + box.box[1] * unit - 32)}px`;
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
		this.popoverEl = panel;
		this.openPopoverId = id;
		opener.button.setAttribute('aria-expanded', 'true');
		this.positionPopover();
	}

	closePopover() {
		if (this.popoverEl) this.popoverEl.remove();
		this.popoverEl = null;
		const opener = this.openPopoverId ? this.popoverOpeners.get(this.openPopoverId) : null;
		if (opener && opener.button.isConnected) opener.button.setAttribute('aria-expanded', 'false');
		this.openPopoverId = null;
	}

	editPillButton({ key, icon = null, text = null, label, onClick }) {
		const button = makeContextButton(this.ownerDocument, {
			icon,
			text,
			label,
			attrs: { 'aria-pressed': 'false', 'data-ncs-fmt': key }
		});
		// Prevent focus loss so the contenteditable selection stays intact when clicking a format control.
		button.addEventListener('pointerdown', event => event.preventDefault());
		button.addEventListener('click', event => {
			event.stopPropagation();
			// The button itself is passed along: an event's currentTarget is only
			// set while it is being dispatched, and a handler that needs the
			// control later cannot rely on it.
			onClick(event, button);
		});
		this.editFormatButtons.set(key, button);
		return button;
	}

	// The property groups a Box offers. Shared by the selected state and by the
	// EDITING state, because a Box's properties do not stop being its properties
	// when you start editing its text — and a control surface that vanishes on
	// entering edit mode is a control surface that cannot be used.
	boxStyleGroups(boxes) {
		const box = boxes[0];
		const groups = [];
		if (!this.isShapeBox(box)) groups.push(this.segmentGroup('Corners', boxes, 'radius', RADIUS_OPTIONS));
		groups.push(
			this.segmentGroup('Border', boxes, 'border', BORDER_OPTIONS),
			this.segmentGroup('Shadow', boxes, 'shadow', SHADOW_OPTIONS),
			this.segmentGroup('Padding', boxes, 'pad', PAD_OPTIONS),
			this.segmentGroup('Scheme', boxes, 'mode', MODE_OPTIONS)
		);
		if (this.isImageBox(box)) {
			groups.push(this.segmentGroup('Fit', boxes, 'fit', FIT_OPTIONS));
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
	}

	renderPill() {
		const pill = this.els.pill;
		if (!pill) return;
		const keep = this.openPopoverId;
		this.closePopover();
		// The properties panel hangs from a button IN this pill, and the pill is
		// rebuilt from scratch here. A panel whose invoker was just removed would
		// float with a dead anchor, so it goes with it.
		if (this.embeddedEditor && typeof this.embeddedEditor.closeProperties === 'function') {
			this.embeddedEditor.closeProperties();
		}
		pill.textContent = '';
		this.popoverOpeners.clear();
		this.editFormatButtons.clear();
		const boxes = this.selectedBoxes();
		// The table editor's toolbar owns the space above the box while it holds a
		// selection; the pill yields so the two never stack on the same rect.
		const open = Boolean(boxes.length) && !this.gesture && !this.sourceMode && !this.presentMode
			&& !(this.editingId && this.tableSelectionActive);
		pill.toggleAttribute('open', open);
		if (!open) return;

		if (this.editingId) {
			if (this.embeddedEditor) {
				pill.append(this.editPillButton({
					key: 'insert-block',
					icon: 'add',
					text: 'Block',
					label: 'Insert block (/)',
					onClick: () => this.embeddedEditor.openInsertPicker()
				}));
				// The MD-Blocks block's OWN properties — a media block's source,
				// alt, caption and style preset. These live in the Doc Studio's
				// inspector, and embedded mode has no inspector rail: the panel
				// is display:none there, so a block placed in a Box could never
				// have its properties set. The panel floats in the top layer, so
				// the Box's own overflow:hidden cannot clip it.
				pill.append(this.editPillButton({
					key: 'block-properties',
					icon: 'tune',
					text: 'Props',
					label: 'Block properties',
					onClick: () => this.openBlockProperties()
				}));
				pill.append(makeContextSeparator(this.ownerDocument));
			}
			for (const opt of BLOCK_TAG_OPTIONS) {
				pill.append(this.editPillButton({
					key: `tag:${opt.tag}`,
					text: opt.token,
					label: opt.label,
					onClick: () => this.setEditBlockTag(opt.tag)
				}));
			}
			pill.append(makeContextSeparator(this.ownerDocument));
			pill.append(this.editPillButton({ key: 'strong', icon: 'format_bold', label: 'Bold (Ctrl+B)', onClick: () => this.applyEditFormat('strong') }));
			pill.append(this.editPillButton({ key: 'em', icon: 'format_italic', label: 'Italic (Ctrl+I)', onClick: () => this.applyEditFormat('em') }));
			pill.append(this.editPillButton({ key: 'del', icon: 'strikethrough_s', label: 'Strikethrough', onClick: () => this.applyEditFormat('del') }));
			pill.append(this.editPillButton({ key: 'code', icon: 'code', label: 'Inline code (Ctrl+`)', onClick: () => this.applyEditFormat('code') }));
			pill.append(this.editPillButton({ key: 'clear', icon: 'format_clear', label: 'Clear formatting', onClick: () => this.applyEditFormat('clear') }));
			pill.append(makeContextSeparator(this.ownerDocument));
			// The Box's OWN properties. They used to be reachable only when the Box
			// was NOT being edited: entering edit mode swapped the whole pill for a
			// text-formatting one, so a block could be placed and then never
			// re-coloured, re-padded or re-aligned. The formatting controls belong
			// to the text being edited; these belong to the block it lives in, and
			// both are needed at the same time.
			const editBox = this.editingId ? this.boxById(this.editingId) : null;
			if (editBox && !editBox.lock) {
				pill.append(this.popoverButton('edit-fill', 'palette', 'Fill', () => [
					this.editingFillGroup(editBox)
				]));
				pill.append(this.popoverButton('edit-style', 'tune', 'Style', () => this.editingStyleGroups(editBox)));
				pill.append(this.popoverButton('edit-align', 'format_align_left', 'Align', () => this.editingAlignGroups(editBox)));
				pill.append(makeContextSeparator(this.ownerDocument));
			}
			pill.append(this.pillButton({ icon: 'done', label: 'Done editing (Esc)', onClick: () => this.commitEditing() }));
			this.syncEditFormatState();
			return;
		}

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
				if (this.isShapeBox(box)) {
					pill.append(this.popoverButton('shape', 'aspect_ratio', 'Shape', () => [
						this.segmentGroup('Geometry', [box], 'shape', SHAPE_OPTIONS)
					]));
				}
				pill.append(this.popoverButton('fill', 'palette', 'Fill', () => [this.swatchGroup('Fill', [box], 'fill', FILL_OPTIONS)]));
				pill.append(this.popoverButton('style', 'tune', 'Style', () => this.boxStyleGroups([box])));
				pill.append(this.popoverButton('align', 'format_align_left', 'Align', () => [
					this.segmentGroup('Horizontal', [box], 'align', ALIGN_OPTIONS),
					this.segmentGroup('Vertical', [box], 'valign', VALIGN_OPTIONS)
				]));
				pill.append(this.popoverButton('layer', 'layers', 'Layer', () => [{
					label: 'Layer order',
					kind: 'segment',
					options: LAYER_OPTIONS.map(option => ({
						value: option.id,
						label: option.label,
						token: option.token,
						current: false,
						apply: value => this.reorderLayer(box, value)
					}))
				}]));
				pill.append(makeContextSeparator(this.ownerDocument));
				pill.append(this.pillButton({ icon: 'lock', label: 'Lock this box', onClick: () => this.setField([box.id], 'lock', true) }));
				pill.append(this.pillButton({ icon: 'content_copy', label: 'Duplicate (Ctrl+D)', onClick: () => this.duplicateSelection() }));
				pill.append(this.pillButton({ icon: 'delete', label: 'Delete', onClick: () => this.deleteSelection() }));
			}
		} else {
			const unlocked = boxes.filter(box => !box.lock);
			const groupId = this.sharedGroupId(boxes);
			if (unlocked.length) {
				pill.append(this.popoverButton('fill', 'palette', 'Fill', () => [this.swatchGroup('Fill', unlocked, 'fill', FILL_OPTIONS)]));
				pill.append(this.popoverButton('style', 'tune', 'Style', () => [
					this.segmentGroup('Corners', unlocked, 'radius', RADIUS_OPTIONS),
					this.segmentGroup('Border', unlocked, 'border', BORDER_OPTIONS),
					this.segmentGroup('Shadow', unlocked, 'shadow', SHADOW_OPTIONS),
					this.segmentGroup('Padding', unlocked, 'pad', PAD_OPTIONS),
					this.segmentGroup('Scheme', unlocked, 'mode', MODE_OPTIONS)
				]));
			}
			pill.append(this.pillButton({
				icon: 'layers',
				text: groupId ? 'Ungroup' : 'Group',
				label: groupId ? 'Ungroup these boxes' : 'Group these boxes',
				onClick: () => (groupId ? this.ungroupSelection(boxes) : this.groupSelection(boxes))
			}));
			if (unlocked.length >= 2) {
				pill.append(this.popoverButton('align-multi', 'format_align_left', 'Align', () => {
					const groups = [{
						label: 'Align selection',
						kind: 'segment',
						options: MULTI_ALIGN_OPTIONS.map(option => ({
							value: option.id,
							label: option.label,
							icon: option.icon || null,
							glyph: option.glyph || null,
							current: false,
							apply: value => this.alignSelection(unlocked, value)
						}))
					}];
					if (unlocked.length >= 3) {
						groups.push({
							label: 'Distribute',
							kind: 'segment',
							options: DISTRIBUTE_OPTIONS.map(option => ({
								value: option.id,
								label: option.label,
								token: option.token,
								current: false,
								apply: value => this.distributeSelection(unlocked, value)
							}))
						});
					}
					groups.push({
						label: 'Match size',
						kind: 'segment',
						options: MATCH_SIZE_OPTIONS.map(option => ({
							value: option.id,
							label: option.label,
							token: option.token,
							current: false,
							apply: value => this.matchSelectionSize(unlocked, value)
						}))
					});
					return groups;
				}));
			}
			pill.append(makeContextSeparator(this.ownerDocument));
			pill.append(this.pillButton({ icon: 'content_copy', label: 'Duplicate (Ctrl+D)', onClick: () => this.duplicateSelection() }));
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

	// A style change while a Box is being EDITED.
	//
	// setField() re-renders every Box, and the embedded Doc Studio lives INSIDE a
	// Box — so a re-render destroyed the editor and threw away the text being
	// written. The style attribute is therefore applied to the live element
	// directly, and the re-render is skipped. The model is still updated (and the
	// change is still undoable), so the state and the DOM cannot drift.
	setStyleField(id, field, value) {
		const box = this.boxById(id);
		if (!box) return;
		const before = cloneState(this.state);
		box[field] = value;
		const el = this.boxElements.get(id);
		if (el) {
			// The attribute set mirrors renderBoxes() exactly, so the live element
			// and a re-rendered one agree.
			if (value) el.setAttribute(`data-${field}`, value);
			else el.removeAttribute(`data-${field}`);
		}
		this.pushHistory(before);
		this.notify();
	}

	// The property groups for a Box being edited. They apply through
	// setStyleField, because a full re-render would destroy the editor.
	editingStyleGroups(box) {
		const id = box.id;
		const apply = (field) => (value) => this.setStyleField(id, field, value);
		const groups = [];
		if (!this.isShapeBox(box)) {
			groups.push({
				label: 'Corners',
				kind: 'segment',
				options: RADIUS_OPTIONS.map(option => ({
					value: option.value,
					label: option.label,
					token: option.token || null,
					current: box.radius === option.value,
					apply: apply('radius')
				}))
			});
		}
		for (const [label, field, options] of [
			['Border', 'border', BORDER_OPTIONS],
			['Shadow', 'shadow', SHADOW_OPTIONS],
			['Padding', 'pad', PAD_OPTIONS],
			['Scheme', 'mode', MODE_OPTIONS]
		]) {
			groups.push({
				label,
				kind: 'segment',
				options: options.map(option => ({
					value: option.value,
					label: option.label,
					token: option.token || null,
					current: box[field] === option.value,
					apply: apply(field)
				}))
			});
		}
		return groups;
	}

	editingFillGroup(box) {
		const id = box.id;
		return {
			label: 'Fill',
			kind: 'swatch',
			options: FILL_OPTIONS.map(option => ({
				value: option.value,
				label: option.label,
				current: box.fill === option.value,
				apply: value => this.setStyleField(id, 'fill', value)
			}))
		};
	}

	editingAlignGroups(box) {
		const id = box.id;
		const group = (label, field, options) => ({
			label,
			kind: 'segment',
			options: options.map(option => ({
				value: option.value,
				label: option.label,
				token: option.token || null,
				current: box[field] === option.value,
				apply: value => this.setStyleField(id, field, value)
			}))
		});
		return [
			group('Horizontal', 'align', ALIGN_OPTIONS),
			group('Vertical', 'valign', VALIGN_OPTIONS)
		];
	}

	nudgeLayer(box, delta) {
		this.reorderLayer(box, delta > 0 ? 'forward' : 'backward');
	}

	reorderLayer(box, mode) {
		const page = this.page();
		if (!page || !box) return;
		const ordered = page.boxes
			.map((item, idx) => ({ item, z: this.effectiveZ(item, idx), idx }))
			.sort((a, b) => (a.z - b.z) || (a.idx - b.idx))
			.map(entry => entry.item);
		const pos = ordered.indexOf(box);
		if (pos === -1) return;
		let target = pos;
		if (mode === 'front') target = ordered.length - 1;
		else if (mode === 'back') target = 0;
		else if (mode === 'forward') target = Math.min(ordered.length - 1, pos + 1);
		else if (mode === 'backward') target = Math.max(0, pos - 1);
		if (target === pos) return;
		ordered.splice(pos, 1);
		ordered.splice(target, 0, box);
		this.applyMutation(() => {
			ordered.forEach((item, idx) => { item.z = idx + 1; });
		});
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

	distributeSelection(boxes, axis) {
		if (boxes.length < 3) return;
		const horiz = axis === 'horizontal';
		const posIdx = horiz ? 0 : 1;
		const sizeIdx = horiz ? 2 : 3;
		const sorted = [...boxes].sort((a, b) => a.box[posIdx] - b.box[posIdx]);
		const first = sorted[0];
		const last = sorted[sorted.length - 1];
		const span = (last.box[posIdx] + last.box[sizeIdx]) - first.box[posIdx];
		const occupied = sorted.reduce((sum, box) => sum + box.box[sizeIdx], 0);
		const gap = (span - occupied) / (sorted.length - 1);
		this.applyMutation(() => {
			let cursor = first.box[posIdx] + first.box[sizeIdx] + gap;
			for (let i = 1; i < sorted.length - 1; i += 1) {
				const box = sorted[i];
				const next = [...box.box];
				next[posIdx] = Math.round(cursor);
				box.box = next;
				cursor += box.box[sizeIdx] + gap;
			}
		});
	}

	matchSelectionSize(boxes, dim) {
		if (boxes.length < 2) return;
		const sizeIdx = dim === 'width' ? 2 : 3;
		const target = boxes[0].box[sizeIdx];
		this.applyMutation(() => {
			for (let i = 1; i < boxes.length; i += 1) {
				const next = [...boxes[i].box];
				next[sizeIdx] = target;
				boxes[i].box = next;
			}
		});
	}

	copySelection() {
		const boxes = this.selectedBoxes();
		if (!boxes.length) return false;
		this.clipboard = {
			pageIndex: this.activePage,
			boxes: boxes.map(box => makeBox({ ...box, id: null, group: null }))
		};
		this.pasteCount = 0;
		return true;
	}

	cutSelection() {
		if (!this.copySelection()) return false;
		const unlocked = this.selectedBoxes().filter(box => !box.lock);
		if (!unlocked.length) return true;
		const ids = new Set(unlocked.map(box => box.id));
		this.selection.clear();
		this.applyMutation(() => {
			const page = this.page();
			page.boxes = page.boxes.filter(box => !ids.has(box.id));
		});
		return true;
	}

	pasteClipboard() {
		if (!this.clipboard || !this.clipboard.boxes.length) return [];
		this.commitEditing();
		const samePage = this.clipboard.pageIndex === this.activePage;
		const offset = samePage ? SNAP_GRID * (++this.pasteCount) : 0;
		const page = this.page();
		const pasted = [];
		this.applyMutation(() => {
			for (const src of this.clipboard.boxes) {
				const clone = makeBox({
					...src,
					id: `b${this.state.nextId++}`,
					box: [src.box[0] + offset, src.box[1] + offset, src.box[2], src.box[3]]
				});
				page.boxes.push(clone);
				pasted.push(clone.id);
			}
		});
		this.selection = new Set(pasted);
		this.paintSelection();
		return pasted;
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
		// An image box offers the image workflow instead of text editing.
		if (this.isImageBox(box)) return;
		this.commitEditing();
		this.editingId = id;
		this.selection = new Set([id]);
		const body = el.querySelector('.ncs-box-body') || el;
		el.setAttribute('data-ncs-editing', 'true');
		body.setAttribute('data-ncs-editing', 'true');
		body.textContent = '';

		const editor = this.ownerDocument.createElement('nui-doc-studio');
		editor.setAttribute('mode', 'embedded');
		editor.className = 'ncs-embedded-doc';
		if (typeof this.openMediaLibrary === 'function') editor.openMediaLibrary = this.openMediaLibrary;
		body.append(editor);
		editor.load(box.markdown || '');
		this.embeddedEditor = editor;
		this.tableSelectionActive = false;
		editor.addEventListener('nui-table-selection-change', event => {
			const active = Boolean(event.detail && event.detail.range);
			if (active === this.tableSelectionActive) return;
			this.tableSelectionActive = active;
			this.renderPill();
			this.positionChrome();
		});
		// The embedded studio's own toast is not shown when embedded, so its refusals
		// are reported here instead — at the canvas level, where the user is looking.
		editor.addEventListener('nui-notice', event => {
			this.showNotice(event.detail && event.detail.message);
		});
		editor.focusSurface(event);
		this.paintSelection();
	}

	// Open the MD-Blocks block's own properties for the block selected inside the
	// embedded editor. The editor owns the property panel — the canvas only
	// asks for it.
	openBlockProperties() {
		const editor = this.embeddedEditor;
		if (!editor) return false;
		try {
			editor.openProperties();
			return editor.showProperties();
		} catch (err) {
			// A host that cannot host a floating panel gets the reason, not a
			// silent no-op: the user pressed a control and nothing happened.
			this.showNotice(err && err.message ? err.message : 'The properties panel could not be opened.');
			return false;
		}
	}

	editingBody() {
		if (!this.editingId) return null;
		if (this.embeddedEditor) return this.embeddedEditor.getSurfaceElement();
		const el = this.boxElements.get(this.editingId);
		return el ? (el.querySelector('.ncs-box-body') || el) : null;
	}

	applyEditFormat(action) {
		const body = this.editingBody();
		if (!body) return false;
		const saved = saveSelection(body);
		if (!saved) return false;
		const result = applyFormatToSelection(body, saved, action);
		if (result.changed) this.checkOverflow(this.editingId);
		this.syncEditFormatState();
		return result.changed;
	}

	setEditBlockTag(tagName) {
		const body = this.editingBody();
		if (!body) return false;
		const saved = saveSelection(body);
		const blocks = getEditableBlocks(body);
		const index = saved ? saved.anchor.block : 0;
		const block = blocks[index];
		if (!block || !block.parentNode || block.tagName === tagName) return false;
		const doc = this.ownerDocument;
		const replacement = doc.createElement(tagName.toLowerCase());
		while (block.firstChild) replacement.appendChild(block.firstChild);
		block.parentNode.replaceChild(replacement, block);
		if (saved) restoreSelection(body, saved);
		this.checkOverflow(this.editingId);
		this.syncEditFormatState();
		return true;
	}

	syncEditFormatState() {
		if (!this.editingId || !this.editFormatButtons.size) return;
		const body = this.editingBody();
		if (!body) return;
		const saved = saveSelection(body);
		const state = querySelectionState(body, saved);
		for (const mark of ['strong', 'em', 'del', 'code']) {
			const btn = this.editFormatButtons.get(mark);
			if (btn) btn.setAttribute('aria-pressed', String(Boolean(state[mark])));
		}
		const blocks = getEditableBlocks(body);
		const activeTag = saved && blocks[saved.anchor.block] ? blocks[saved.anchor.block].tagName : null;
		for (const opt of BLOCK_TAG_OPTIONS) {
			const btn = this.editFormatButtons.get(`tag:${opt.tag}`);
			if (btn) btn.setAttribute('aria-pressed', String(activeTag === opt.tag));
		}
	}

	onDocumentSelectionChange() {
		if (this.editingId) this.syncEditFormatState();
	}

	commitEditing() {
		const id = this.editingId;
		if (!id) return;
		this.editingId = null;
		const editor = this.embeddedEditor;
		this.embeddedEditor = null;
		this.tableSelectionActive = false;
		const el = this.boxElements.get(id);
		const box = this.boxById(id);
		if (!el || !box) {
			if (editor) editor.destroy();
			return;
		}
		const body = el.querySelector('.ncs-box-body') || el;
		body.removeAttribute('contenteditable');
		body.removeAttribute('data-ncs-editing');
		el.removeAttribute('data-ncs-editing');
		let markdown;
		if (editor) {
			const raw = String(editor.serialize() || '');
			// Strip nested MD-Blocks directives (e.g. mb:block wrappers around media) because
			// a Canvas Box is already an mb:block and v1.11 blocks hold pure Markdown flow.
			markdown = raw
				.replace(/^<!--\s*mb:[^>]*-->\r?\n?/gm, '')
				.replace(/\n{3,}/g, '\n\n')
				.trim();
			editor.destroy();
			editor.remove();
		} else {
			markdown = domToMarkdown(body);
		}
		body.innerHTML = markdownToHtml(markdown, { frontmatter: false });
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

	startRotate(event) {
		const box = this.selectedBoxes()[0];
		if (!box || box.lock || this.selection.size !== 1) return;
		const rect = this.els.surface.getBoundingClientRect();
		const viewBox = this.viewBox();
		const unitX = rect.width / viewBox.w;
		const unitY = rect.height / viewBox.h;
		const cx = rect.left + (box.box[0] + box.box[2] / 2) * unitX;
		const cy = rect.top + (box.box[1] + box.box[3] / 2) * unitY;
		this.gesture = {
			type: 'rotate',
			items: [{ id: box.id, start: [...box.box] }],
			cx,
			cy,
			startX: event.clientX,
			startY: event.clientY,
			moved: false,
			duplicated: false,
			before: cloneState(this.state)
		};
		this.attachGesture();
	}

	applyRotate(gesture, event) {
		const item = gesture.items[0];
		const box = this.boxById(item.id);
		if (!box) return;
		// 0° points straight up (handle sits at top-center), clockwise positive.
		let deg = Math.atan2(event.clientY - gesture.cy, event.clientX - gesture.cx) * (180 / Math.PI) + 90;
		deg = ((deg % 360) + 360) % 360;
		if (event.shiftKey) {
			deg = Math.round(deg / 15) * 15;
		} else if (!event.ctrlKey && !event.metaKey) {
			for (const cardinal of [0, 90, 180, 270, 360]) {
				if (Math.abs(deg - cardinal) <= 3) { deg = cardinal % 360; break; }
			}
		}
		box.rotate = normalizeAngle(deg);
		this.applyBoxGeometry(box);
		this.showAngleBadge(box);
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

	applyResize(gesture, vx, vy, disableSnap, keepRatio = false) {
		const item = gesture.items[0];
		const box = this.boxById(item.id);
		if (!box) return;
		const [sx, sy, sw, sh] = item.start;
		// The pointer moves on the SCREEN axes; a rotated box's edges lie along its
		// OWN axes. So the screen delta is projected into the box's local basis
		// first: for a 90°-rotated box the "east" handle sits at the bottom of the
		// frame, and dragging it must change the HEIGHT, not the width.
		//
		// CSS rotates clockwise, so the local basis is rotated by -θ:
		//   localX = vx·cos θ + vy·sin θ
		//   localY = -vx·sin θ + vy·cos θ
		const angle = (box.rotate || 0) * Math.PI / 180;
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		const lx = vx * cos + vy * sin;
		const ly = -vx * sin + vy * cos;
		const candidates = this.snapCandidates(new Set([item.id]));
		const guides = [];
		let left = sx;
		let right = sx + sw;
		let top = sy;
		let bottom = sy + sh;
		const isCorner = gesture.dir.length === 2;
		if (gesture.dir.includes('w')) {
			const snapped = snapEdge(sx + lx, candidates.xs, disableSnap);
			left = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'x', value: snapped.guide });
		}
		if (gesture.dir.includes('e')) {
			const snapped = snapEdge(sx + sw + lx, candidates.xs, disableSnap);
			right = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'x', value: snapped.guide });
		}
		if (gesture.dir.includes('n')) {
			const snapped = snapEdge(sy + ly, candidates.ys, disableSnap);
			top = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'y', value: snapped.guide });
		}
		if (gesture.dir.includes('s')) {
			const snapped = snapEdge(sy + sh + ly, candidates.ys, disableSnap);
			bottom = snapped.value;
			if (snapped.guide !== null) guides.push({ axis: 'y', value: snapped.guide });
		}
		if (keepRatio && isCorner && sh > 0 && sw > 0) {
			const ratio = sw / sh;
			const nextW = Math.max(MIN_W, right - left);
			const nextH = Math.max(MIN_H, bottom - top);
			// The ratio is compared in the box's OWN units: which axis the pointer
			// moved along is decided by the LOCAL projection, not the screen one.
			if (Math.abs(lx) >= Math.abs(ly)) {
				const lockedH = Math.max(MIN_H, Math.round(nextW / ratio));
				if (gesture.dir.includes('n')) top = bottom - lockedH;
				else bottom = top + lockedH;
			} else {
				const lockedW = Math.max(MIN_W, Math.round(nextH * ratio));
				if (gesture.dir.includes('w')) left = right - lockedW;
				else right = left + lockedW;
			}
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
		if (gesture.type === 'rotate') {
			this.applyRotate(gesture, event);
			this.positionChrome();
			return;
		}
		const rect = this.els.surface.getBoundingClientRect();
		const viewBox = this.viewBox();
		const vx = dx * (viewBox.w / (rect.width || 1));
		const vy = dy * (viewBox.h / (rect.height || 1));
		const disableSnap = event.ctrlKey || event.metaKey;
		if (gesture.type === 'move') this.applyMove(gesture, vx, vy, disableSnap);
		else this.applyResize(gesture, vx, vy, disableSnap, event.shiftKey);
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
		this.renderRail();
		this.renderBoxes();
		this.paintSelection();
		this.notify();
	}

	// ── events ─────────────────────────────────────────────────────────────

	onStageWheel(event) {
		if (!event.ctrlKey && !event.metaKey) return;
		if (this.presentMode || this.sourceMode) return;
		event.preventDefault();
		this.stepZoom(event.deltaY < 0 ? 1 : -1);
	}

	onSurfacePointerDown(event) {
		if (event.button !== 0 || this.gesture || this.sourceMode || this.presentMode) return;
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
		if (this.sourceMode || this.presentMode) return;
		const target = event.target;
		const boxEl = target && target.closest ? target.closest('.ncs-box') : null;
		if (!boxEl || !this.els.surface.contains(boxEl)) return;
		if (target.closest('.ncs-dropzone')) return;
		event.preventDefault();
		this.enterEditing(boxEl.dataset.ncsId, event);
	}

	onChromePointerDown(event) {
		if (event.button !== 0 || this.gesture || this.sourceMode || this.presentMode) return;
		const handle = event.target && event.target.closest ? event.target.closest('.ncs-handle') : null;
		if (!handle) return;
		event.preventDefault();
		const dir = handle.getAttribute('data-ncs-handle');
		if (dir === 'rotate') this.startRotate(event);
		else this.startResize(event, dir);
	}

	onChromeDoubleClick(event) {
		if (this.sourceMode || this.presentMode) return;
		const handle = event.target && event.target.closest ? event.target.closest('[data-ncs-handle="rotate"]') : null;
		if (!handle) return;
		const box = this.selectedBoxes()[0];
		if (!box || box.lock || box.rotate == null) return;
		event.preventDefault();
		this.applyMutation(() => { box.rotate = null; });
	}

	onRootClick(event) {
		const target = event.target;
		if (!target || !target.closest) return;
		const insertBtn = target.closest('[data-ncs-insert]');
		if (insertBtn) {
			this.closeTopMenu();
			this.addBox(insertBtn.getAttribute('data-ncs-insert'));
			return;
		}
		const shapePick = target.closest('[data-ncs-shape-pick]');
		if (shapePick) {
			this.closeTopMenu();
			this.addShape(shapePick.getAttribute('data-ncs-shape-pick'));
			return;
		}
		const menuBtn = target.closest('[data-ncs-menu]');
		if (menuBtn) {
			event.stopPropagation();
			this.openTopMenu(menuBtn.getAttribute('data-ncs-menu'), menuBtn);
			return;
		}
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
			else if (name === 'grid') this.setGrid(!this.gridVisible);
			else if (name === 'present') this.setPresentMode(!this.presentMode);
			else if (name === 'present-exit') this.setPresentMode(false);
			else if (name === 'present-prev' && this.activePage > 0) this.selectPage(this.activePage - 1);
			else if (name === 'present-next' && this.activePage < this.state.pages.length - 1) this.selectPage(this.activePage + 1);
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
		if (this.topMenuEl && !this.topMenuEl.contains(event.target) && !(event.target.closest && event.target.closest('[data-ncs-menu]'))) {
			this.closeTopMenu();
		}
		if (this.editingId) {
			const el = this.boxElements.get(this.editingId);
			const inPill = this.els.pill && this.els.pill.contains(event.target);
			const inPopover = this.popoverEl && this.popoverEl.contains(event.target);
			const inDocOverlay = Boolean(event.target && event.target.closest && event.target.closest('.nds-picker-dialog, .nds-inline-bar, .nds-link-bar, .nte-overlay'));
			if ((!el || !el.contains(event.target)) && !inPill && !inPopover && !inDocOverlay) this.commitEditing();
		}
	}

	onDocumentKeyDown(event) {
		if (this.destroyed) return;
		if (this.presentMode) {
			if (event.key === 'Escape') {
				event.preventDefault();
				this.setPresentMode(false);
			} else if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
				event.preventDefault();
				if (this.activePage < this.state.pages.length - 1) this.selectPage(this.activePage + 1);
			} else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
				event.preventDefault();
				if (this.activePage > 0) this.selectPage(this.activePage - 1);
			} else if (event.key === 'Home') {
				event.preventDefault();
				this.selectPage(0);
			} else if (event.key === 'End') {
				event.preventDefault();
				this.selectPage(this.state.pages.length - 1);
			}
			return;
		}

		if (!this.lastActive) return;
		const target = event.target;
		const tag = target && target.nodeType === 1 ? target.tagName : '';
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
		if (this.sourceMode) return;

		const mod = event.ctrlKey || event.metaKey;
		const lower = event.key.toLowerCase();

		if (this.editingId) {
			if (event.key === 'Escape') {
				if (this.embeddedEditor && this.embeddedEditor.isPickerOpen()) return;
				event.preventDefault();
				this.commitEditing();
				this.paintSelection();
				return;
			}
			if (mod && lower === 'b') { event.preventDefault(); this.applyEditFormat('strong'); return; }
			if (mod && lower === 'i') { event.preventDefault(); this.applyEditFormat('em'); return; }
			if (mod && event.key === '`') { event.preventDefault(); this.applyEditFormat('code'); return; }
			return;
		}

		if (mod && lower === 'z') {
			event.preventDefault();
			if (event.shiftKey) this.redo();
			else this.undo();
			return;
		}
		if (mod && lower === 'y') {
			event.preventDefault();
			this.redo();
			return;
		}
		if (mod && lower === 'a') {
			event.preventDefault();
			const page = this.page();
			if (page) {
				this.selection = new Set(page.boxes.filter(box => !box.lock).map(box => box.id));
				this.paintSelection();
			}
			return;
		}
		if (mod && lower === 'v') {
			if (this.clipboard && this.clipboard.boxes.length) {
				event.preventDefault();
				this.pasteClipboard();
			}
			return;
		}
		if (mod && event.key === '0') {
			event.preventDefault();
			this.setZoom('fit');
			return;
		}
		if (mod && (event.key === '=' || event.key === '+')) {
			event.preventDefault();
			this.stepZoom(1);
			return;
		}
		if (mod && event.key === '-') {
			event.preventDefault();
			this.stepZoom(-1);
			return;
		}
		if (event.key === 'PageUp') {
			event.preventDefault();
			if (this.activePage > 0) this.selectPage(this.activePage - 1);
			return;
		}
		if (event.key === 'PageDown') {
			event.preventDefault();
			if (this.activePage < this.state.pages.length - 1) this.selectPage(this.activePage + 1);
			return;
		}
		if (event.altKey && !mod && event.key === 'ArrowUp' && this.activePage > 0) {
			event.preventDefault();
			this.movePage(this.activePage, this.activePage - 1);
			return;
		}
		if (event.altKey && !mod && event.key === 'ArrowDown' && this.activePage < this.state.pages.length - 1) {
			event.preventDefault();
			this.movePage(this.activePage, this.activePage + 1);
			return;
		}
		if (event.key === 'Escape') {
			if (this.topMenuEl) {
				event.preventDefault();
				this.closeTopMenu();
				return;
			}
			if (this.selection.size) {
				event.preventDefault();
				this.selection.clear();
				this.paintSelection();
			}
			return;
		}
		if (!this.selection.size) return;

		if (mod && lower === 'c') {
			event.preventDefault();
			this.copySelection();
			return;
		}
		if (mod && lower === 'x') {
			event.preventDefault();
			this.cutSelection();
			return;
		}
		if (mod && lower === 'd') {
			event.preventDefault();
			this.duplicateSelection();
			return;
		}
		if (mod && lower === 'g') {
			event.preventDefault();
			const boxes = this.selectedBoxes();
			if (event.shiftKey) this.ungroupSelection(boxes);
			else if (boxes.length >= 2) this.groupSelection(boxes);
			return;
		}
		if (mod && (event.key === ']' || event.key === '[')) {
			const boxes = this.selectedBoxes();
			if (boxes.length === 1 && !boxes[0].lock) {
				event.preventDefault();
				const mode = event.key === ']'
					? (event.shiftKey ? 'front' : 'forward')
					: (event.shiftKey ? 'back' : 'backward');
				this.reorderLayer(boxes[0], mode);
			}
			return;
		}
		if (event.key === 'Enter' && !mod && !event.altKey) {
			const boxes = this.selectedBoxes();
			if (boxes.length === 1 && !boxes[0].lock && !this.isImageBox(boxes[0])) {
				event.preventDefault();
				this.enterEditing(boxes[0].id);
			}
			return;
		}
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
