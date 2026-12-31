// Tree model, containment-checked structural mutators and frontmatter-aware
// serializer wrapper for <nui-doc-studio>.
//
// The tree is a projection of the live surface: every item points at a real
// element (except `frontmatter`) and every structural edit mutates that
// element. Nothing here owns document state — the DOM is the state, and
// `data-nde-*` attributes are the only metadata the layout serializer reads
// back (see nui-doc-layout.js, readNodeMeta).
//
// Element identity is WeakMap-backed: ids are assigned once per DOM element, so
// selection and expanded state survive a rebuild of the tree array.

import { classifyElement, allowsChild, commandKind, readNodeMeta, serializeDocumentDetailed } from './nui-doc-layout.js';
import { ensureLayoutSurface } from './nui-doc-commands.js';
import { serializeYaml } from '../../markdown.js';

// Every id below was verified against NUI/assets/material-icons-sprite.svg.
export const STUDIO_NODE_ICONS = Object.freeze({
	frontmatter: 'description',
	main: 'layers',
	chromeHeader: 'article',
	chromeFooter: 'article',
	section: 'layers',
	columns: 'view_column',
	col: 'view_column',
	block: 'sticky_note',
	media: 'image',
	var: 'label',
	p: 'article',
	h1: 'format_size',
	h2: 'format_size',
	h3: 'format_size',
	h4: 'format_size',
	h5: 'format_size',
	h6: 'format_size',
	ul: 'format_list_bulleted',
	ol: 'format_list_numbered',
	blockquote: 'format_quote',
	pre: 'code',
	table: 'table_view',
	hr: 'drag_handle'
});

const CONTAINER_KINDS = new Set(['main', 'section', 'columns', 'col', 'block', 'chromeHeader', 'chromeFooter']);
const LAYOUT_STAMPABLE = new Set(['main', 'section', 'columns', 'col', 'block', 'var']);
const UNSAFE_SCHEMES = ['javascript:', 'vbscript:', 'data:'];
const HEADING = /^h[1-6]$/;

// ── element identity ────────────────────────────────────────────────────────

const elementIds = new WeakMap();
let elementIdSeq = 0;

function elementId(el) {
	if (!el) return null;
	let id = elementIds.get(el);
	if (!id) {
		elementIdSeq += 1;
		id = `nds-${elementIdSeq}`;
		elementIds.set(el, id);
	}
	return id;
}

// ── small DOM helpers ───────────────────────────────────────────────────────

function directChildren(parent) {
	return parent ? [...parent.children] : [];
}

function directCols(columnsEl) {
	return directChildren(columnsEl).filter(child => child.classList && child.classList.contains('nui-blocks-col'));
}

function mainsIn(surface) {
	if (!surface || typeof surface.querySelectorAll !== 'function') return [];
	const direct = directChildren(surface).filter(el => el.classList.contains('nui-blocks-main'));
	if (direct.length) return direct;
	return [...surface.querySelectorAll('.nui-blocks-main')];
}

function firstSection(main) {
	return directChildren(main).find(child => child.classList.contains('nui-blocks-section')) || null;
}

function lastSection(main) {
	const sections = directChildren(main).filter(child => child.classList.contains('nui-blocks-section'));
	return sections.length ? sections[sections.length - 1] : null;
}

function appendToMain(main, el) {
	const footer = directChildren(main).find(child => child.classList.contains('nui-blocks-chrome-footer'));
	main.insertBefore(el, footer || null);
}

function isEmptyElement(el) {
	if (!el) return true;
	const text = String(el.textContent || '').replace(/\u200b/g, '').trim();
	if (text) return false;
	return !el.querySelector('img, video, audio, table, hr, input, textarea, nui-code, nui-media-player, svg');
}

function isSkippedEditorNode(el) {
	if (!el || el.nodeType !== 1) return true;
	if (el.hasAttribute('data-nde-chrome')) return true;
	if (el.classList && el.classList.contains('nte-overlay')) return true;
	if (el.hasAttribute('data-nde-trailing') && isEmptyElement(el)) return true;
	if (el.hasAttribute('data-nde-insertion') && isEmptyElement(el)) return true;
	return false;
}

function indexAmongSiblings(el) {
	const parent = el && el.parentElement;
	if (!parent) return 0;
	const kind = classifyStudioNode(el);
	const same = directChildren(parent).filter(child => classifyStudioNode(child) === kind);
	const index = same.indexOf(el);
	return index < 0 ? 0 : index;
}

function basename(value) {
	const text = String(value == null ? '' : value).trim();
	if (!text) return '';
	return text.split(/[\\/?#]/).filter(Boolean).pop() || '';
}

function textSummary(value, max) {
	const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
	if (!text) return '';
	if (text.length <= max) return text;
	return `${text.slice(0, max).trimEnd()}…`;
}

function formatPresetLabel(preset) {
	const value = String(preset == null ? '' : preset).trim();
	if (!value) return '';
	return value
		.split(':')
		.map(part => part.trim())
		.filter(Boolean)
		.map(part => part.charAt(0).toUpperCase() + part.slice(1))
		.join(' · ');
}

function presetParts(preset) {
	return String(preset)
		.toLowerCase()
		.split(':')
		.map(part => part.trim().replace(/[^a-z0-9_-]/g, ''))
		.filter(Boolean);
}

function createEmptyParagraph(doc) {
	const p = doc.createElement('p');
	p.appendChild(doc.createElement('br'));
	return p;
}

function createEmptySection(doc) {
	const section = doc.createElement('section');
	section.className = 'nui-blocks-section';
	section.setAttribute('data-nde-kind', 'section');
	section.appendChild(createEmptyParagraph(doc));
	return section;
}

function createEmptyCol(doc) {
	// No default paragraph. A new column starts EMPTY — one line tall, carrying the
	// studio's empty placeholder — and the first click gives it a paragraph to type into.
	// A paragraph here would make the column two lines tall and leave the author deleting
	// it again to reach the state they meant to create.
	const col = doc.createElement('div');
	col.className = 'nui-blocks-col';
	col.setAttribute('data-nde-kind', 'col');
	return col;
}

// ── URL safety ──────────────────────────────────────────────────────────────

export function validateSafeUrl(url) {
	if (url == null) return null;
	const trimmed = String(url).trim();
	if (!trimmed) return null;
	// Whitespace and control characters are stripped before the scheme probe so
	// "java\tscript:" cannot slip past a prefix test the browser would honour.
	const probe = trimmed.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\ufeff]/g, '').toLowerCase();
	for (const scheme of UNSAFE_SCHEMES) {
		if (probe.startsWith(scheme)) return null;
	}
	return trimmed;
}

// ── attributes ──────────────────────────────────────────────────────────────

export function readEffectiveAttrs(el, sourceContext) {
	if (!el || typeof el.getAttribute !== 'function') {
		throw new TypeError('readEffectiveAttrs needs a DOM element');
	}
	const path = el.getAttribute('data-mb-path');
	const node = path && sourceContext && typeof sourceContext.resolve === 'function'
		? sourceContext.resolve(path)
		: null;
	const attrs = { ...((node && node.attrs) || {}) };
	const meta = readNodeMeta(el);
	if (meta.attrs && typeof meta.attrs === 'object') {
		for (const [key, value] of Object.entries(meta.attrs)) {
			if (value === null || value === undefined || value === '') delete attrs[key];
			else attrs[key] = value;
		}
	}
	if (meta.preset !== null && meta.preset !== undefined) {
		if (meta.preset === '') delete attrs.preset;
		else attrs.preset = meta.preset;
	}
	if (Array.isArray(meta.weights)) attrs.weights = meta.weights;
	if (meta.name) attrs.name = meta.name;
	if (meta.value !== null && meta.value !== undefined) attrs.value = meta.value;
	return attrs;
}

// ── classification ──────────────────────────────────────────────────────────

export function classifyStudioNode(el) {
	if (!el || el.nodeType !== 1) return null;
	if (el.classList.contains('nui-blocks-chrome-header')) return 'chromeHeader';
	if (el.classList.contains('nui-blocks-chrome-footer')) return 'chromeFooter';
	if (el.matches('figure.nui-blocks-media')) return 'media';
	return classifyElement(el);
}

export function describeStudioNode(el, sourceContext, indexInParent = 0) {
	const kind = classifyStudioNode(el);
	if (!kind) throw new TypeError('describeStudioNode cannot classify this element');
	const attrs = readEffectiveAttrs(el, sourceContext);
	const meta = readNodeMeta(el);
	const preset = typeof attrs.preset === 'string' ? attrs.preset : '';
	const info = {
		kind,
		label: '',
		// `shortLabel` is the crisp type name for breadcrumbs and the inspector
		// header; `label` stays the scannable body preview for outline rows.
		shortLabel: '',
		// Two metadata grammars, deliberately different: 'preset' marks a real
		// MD-Blocks layout attribute and is tinted; 'meta' is a structural count or
		// type and stays pure muted text, so the tree cannot turn into badge soup.
		badgeKind: 'meta',
		summary: '',
		preset,
		icon: STUDIO_NODE_ICONS[kind] || STUDIO_NODE_ICONS.p,
		badge: '',
		isContainer: CONTAINER_KINDS.has(kind)
	};

	if (kind === 'section') {
		info.label = String(attrs.label || (attrs.id ? `#${attrs.id}` : `Section ${indexInParent + 1}`));
		info.shortLabel = String(attrs.label || `Section ${indexInParent + 1}`);
		info.badge = preset;
		info.badgeKind = preset ? 'preset' : 'meta';
		return info;
	}
	if (kind === 'columns') {
		info.label = `Columns (${directCols(el).length})`;
		info.shortLabel = info.label;
		info.badge = Array.isArray(attrs.weights) ? attrs.weights.join(':') : '';
		info.badgeKind = info.badge ? 'preset' : 'meta';
		return info;
	}
	if (kind === 'col') {
		info.label = String(attrs.label || `Col ${indexInParent + 1}`);
		info.shortLabel = info.label;
		info.badge = preset;
		info.badgeKind = preset ? 'preset' : 'meta';
		return info;
	}
	if (kind === 'block') {
		info.label = String(attrs.label || formatPresetLabel(preset) || 'Block');
		info.shortLabel = String(attrs.label || formatPresetLabel(preset) || 'Block');
		info.summary = textSummary(el.textContent, 36);
		info.badge = attrs.repeat ? String(attrs.repeat) : '';
		info.badgeKind = info.badge ? 'preset' : 'meta';
		return info;
	}
	if (kind === 'media') {
		const img = el.querySelector('img');
		const alt = img ? String(img.getAttribute('alt') || '').trim() : '';
		info.label = textSummary(String(attrs.label || alt || 'Media'), 34);
		info.shortLabel = 'Media';
		info.badge = preset;
		info.badgeKind = preset ? 'preset' : 'meta';
		info.summary = img
			? String(img.getAttribute('alt') || basename(img.getAttribute('src')))
			: textSummary(el.textContent, 36);
		info.isContainer = false;
		return info;
	}
	if (kind === 'var') {
		const dt = el.querySelector('dt');
		const code = el.querySelector('code');
		const valueEl = el.querySelector('.nui-blocks-var-value');
		info.label = String(meta.name || (dt && dt.textContent.trim()) || 'Var');
		info.shortLabel = 'Var';
		info.badge = 'var';
		if (code) info.summary = String(code.getAttribute('data-lang') || 'text');
		else if (valueEl) info.summary = textSummary(valueEl.textContent, 36);
		return info;
	}
	if (kind === 'main') {
		info.label = 'Main';
		info.shortLabel = 'Main';
		const count = directChildren(el).filter(child => child.classList.contains('nui-blocks-section')).length;
		info.summary = `${count} section${count === 1 ? '' : 's'}`;
		return info;
	}
	if (kind === 'chromeHeader' || kind === 'chromeFooter') {
		info.label = kind === 'chromeHeader' ? 'Header chrome' : 'Footer chrome';
		info.shortLabel = kind === 'chromeHeader' ? 'Header' : 'Footer';
		const count = directChildren(el).length;
		info.summary = `${count} block${count === 1 ? '' : 's'}`;
		return info;
	}
	if (HEADING.test(kind)) {
		info.label = textSummary(el.textContent, 36) || `Heading ${kind.slice(1)}`;
		info.shortLabel = `Heading ${kind.slice(1)}`;
		info.badge = kind.toUpperCase();
		info.summary = textSummary(el.textContent, 40);
		return info;
	}
	if (kind === 'p') {
		const text = textSummary(el.textContent, 36);
		info.shortLabel = 'Paragraph';
		if (text) {
			info.label = text;
			info.summary = 'Paragraph';
		} else {
			info.label = 'Empty paragraph';
		}
		return info;
	}
	if (kind === 'ul' || kind === 'ol') {
		const items = [...el.querySelectorAll(':scope > li')];
		const firstText = items.length ? textSummary(items[0].textContent, 30) : '';
		info.shortLabel = kind === 'ul' ? 'Bullet List' : 'Numbered List';
		if (firstText) info.label = firstText;
		else info.label = kind === 'ul' ? 'Bulleted list' : 'Numbered list';
		info.badge = String(items.length);
		info.summary = `${items.length} item${items.length === 1 ? '' : 's'}`;
		return info;
	}
	if (kind === 'blockquote') {
		info.label = textSummary(el.textContent, 36) || 'Quote';
		info.shortLabel = 'Quote';
		info.summary = textSummary(el.textContent, 40);
		return info;
	}
	if (kind === 'pre') {
		const code = el.querySelector('code');
		const lang = code ? String(code.getAttribute('data-lang') || '') : '';
		info.label = 'Code block';
		info.shortLabel = 'Code Block';
		info.badge = lang;
		info.summary = lang || 'Plain text';
		return info;
	}
	if (kind === 'table') {
		const rows = el.querySelectorAll('tr').length;
		const firstRow = el.querySelector('tr');
		const cols = firstRow ? firstRow.children.length : 0;
		info.label = 'Table';
		info.shortLabel = 'Table';
		info.badge = cols ? `${rows}×${cols}` : '';
		info.summary = cols ? `${rows}×${cols}` : `${rows} row${rows === 1 ? '' : 's'}`;
		return info;
	}
	if (kind === 'hr') {
		info.label = 'Divider';
		info.shortLabel = 'Divider';
		return info;
	}
	throw new Error(`describeStudioNode has no description for "${kind}"`);
}

// ── tree ────────────────────────────────────────────────────────────────────

function buildChildren(container, context, depth, parentId) {
	const items = [];
	const counters = new Map();
	for (const el of directChildren(container)) {
		if (isSkippedEditorNode(el)) continue;
		const kind = classifyStudioNode(el);
		if (!kind) continue;
		const index = counters.get(kind) || 0;
		counters.set(kind, index + 1);
		const item = makeTreeItem(el, context, index, depth, parentId);
		if (item) items.push(item);
	}
	return items;
}

function makeTreeItem(el, context, indexInParent, depth, parentId) {
	const info = describeStudioNode(el, context.sourceContext, indexInParent);
	const id = elementId(el);
	const item = {
		id,
		kind: info.kind,
		label: info.label,
		shortLabel: info.shortLabel,
		summary: info.summary,
		preset: info.preset,
		icon: info.icon,
		badge: info.badge,
		badgeKind: info.badgeKind,
		element: el,
		path: el.getAttribute('data-mb-path') || null,
		depth,
		isContainer: info.isContainer,
		parentId: parentId == null ? null : parentId,
		children: []
	};
	if (item.isContainer) item.children = buildChildren(el, context, depth + 1, id);
	return item;
}

export function buildStudioTree(surface, sourceContext, frontmatterState = null) {
	if (!surface) throw new TypeError('buildStudioTree needs the editor surface');
	const state = frontmatterState || parseStudioFrontmatter(sourceContext);
	const entries = state && Array.isArray(state.entries) ? state.entries : [];
	const items = [{
		id: 'frontmatter',
		kind: 'frontmatter',
		label: 'Frontmatter',
		shortLabel: 'Frontmatter',
		summary: entries.length ? `${entries.length} fields` : 'None',
		preset: '',
		icon: STUDIO_NODE_ICONS.frontmatter,
		badge: entries.length ? String(entries.length) : '',
		badgeKind: 'meta',
		element: null,
		path: null,
		depth: 0,
		isContainer: false,
		parentId: null,
		children: []
	}];

	const context = { sourceContext };
	const mains = mainsIn(surface);
	if (mains.length === 1) {
		// A single main is the document; showing it as a level would be noise.
		items.push(...buildChildren(mains[0], context, 0, null));
		return items;
	}
	if (mains.length > 1) {
		mains.forEach((main, index) => {
			items.push(makeTreeItem(main, context, index, 0, null));
		});
		return items;
	}
	items.push(...buildChildren(surface, context, 0, null));
	return items;
}

export function getObjectPath(el, surface, sourceContext) {
	const out = [];
	if (!el || !surface || !surface.contains(el)) return out;
	const mains = mainsIn(surface);
	const elidedMain = mains.length === 1 ? mains[0] : null;
	let node = el;
	while (node && node !== surface) {
		if (node !== elidedMain && classifyStudioNode(node)) {
			const info = describeStudioNode(node, sourceContext, indexAmongSiblings(node));
			out.unshift({
				element: node,
				kind: info.kind,
				label: info.shortLabel || info.label,
				badge: info.badge,
				badgeKind: info.badgeKind,
				icon: info.icon
			});
		}
		node = node.parentElement;
	}
	return out;
}

// ── presets & attributes ────────────────────────────────────────────────────

function stampLayoutKind(el) {
	if (el.hasAttribute('data-mb-path') || el.hasAttribute('data-nde-kind')) return;
	const kind = classifyStudioNode(el);
	const layoutKind = kind === 'media' ? 'block' : kind;
	if (layoutKind && LAYOUT_STAMPABLE.has(layoutKind)) el.setAttribute('data-nde-kind', layoutKind);
}

export function applyNodePreset(el, preset, sourceContext) {
	if (!el || !el.classList) throw new TypeError('applyNodePreset needs a DOM element');
	const value = (preset == null ? '' : String(preset)).trim();
	el.dataset.ndePreset = value;
	for (const cls of [...el.classList]) {
		if (/^nui-(preset|variant|size)-/.test(cls)) el.classList.remove(cls);
	}
	if (value) {
		const [family, modifier, variant] = presetParts(value);
		if (family) el.classList.add(`nui-preset-${family}`);
		for (const part of [modifier, variant]) {
			if (!part) continue;
			if (part === 'small' || part === 'large') el.classList.add(`nui-size-${part}`);
			else el.classList.add(`nui-variant-${part}`);
		}
	}
	stampLayoutKind(el);
	return { changed: true, element: el };
}

function chromeHostFor(main, slot, doc) {
	const existing = directChildren(main).find(child => child.classList.contains(`nui-blocks-chrome-${slot}`));
	if (existing) return existing;
	const host = doc.createElement(slot === 'header' ? 'header' : 'footer');
	host.className = `nui-blocks-chrome nui-blocks-chrome-${slot}`;
	if (slot === 'header') main.insertBefore(host, main.firstChild);
	else main.appendChild(host);
	return host;
}

function moveBlockIntoFirstSection(el) {
	const main = el.closest('.nui-blocks-main');
	if (!main) throw new Error('a chrome block needs an enclosing .nui-blocks-main');
	const doc = main.ownerDocument;
	let section = firstSection(main);
	if (!section) {
		section = createEmptySection(doc);
		appendToMain(main, section);
	}
	section.insertBefore(el, section.firstChild);
}

function applyRepeatSlot(el, repeat) {
	const value = String(repeat == null ? '' : repeat).trim();
	const main = el.closest('.nui-blocks-main');
	if (value === '') {
		if (el.closest('.nui-blocks-chrome')) moveBlockIntoFirstSection(el);
		return;
	}
	if (value !== 'header' && value !== 'footer') {
		throw new RangeError(`repeat must be "header", "footer" or empty — got "${value}"`);
	}
	if (!main) throw new Error('a repeat attribute needs the block inside a .nui-blocks-main');
	const host = chromeHostFor(main, value, main.ownerDocument);
	if (el.parentElement !== host) host.appendChild(el);
}

export function applyNodeAttr(el, key, value, sourceContext) {
	if (!el || typeof el.getAttribute !== 'function') throw new TypeError('applyNodeAttr needs a DOM element');
	if (typeof key !== 'string' || !key) throw new TypeError('applyNodeAttr needs a non-empty attribute key');
	const attrs = { ...(readNodeMeta(el).attrs || {}) };
	// An empty value on a `data:` attribute means "not set", so the key is removed rather
	// than written as `data:align=""` — an authored custom attribute with no value is noise
	// in the source. The built-in keys keep their existing empty-string behaviour.
	if ((value == null || value === '') && key.startsWith('data:')) {
		// A key present in the parsed source must be tombstoned (null) — deleting it from
		// meta.attrs alone would let the source's base attrs resurrect it on serialize.
		const path = el.getAttribute('data-mb-path');
		const sourceNode = path && sourceContext && typeof sourceContext.resolve === 'function'
			? sourceContext.resolve(path)
			: null;
		const sourceAttrs = (sourceNode && sourceNode.attrs) || {};
		if (Object.prototype.hasOwnProperty.call(sourceAttrs, key)) attrs[key] = null;
		else delete attrs[key];
	} else attrs[key] = value == null || value === '' ? '' : value;
	el.setAttribute('data-nde-attrs', JSON.stringify(attrs));
	// The renderer stamps a `data:<key>` attribute onto the element it renders, so the
	// studio has to do the same on a live edit — otherwise the canvas keeps showing the
	// old alignment until the document is reloaded, which is not WYSIWYG.
	if (key.startsWith('data:')) {
		const name = key.slice(5);
		const mirror = `data-${name}`;
		if (!/^[a-z][a-z0-9_-]*$/.test(name) || value == null || value === '') el.removeAttribute(mirror);
		else if (Array.isArray(value) || (typeof value === 'object' && value !== null)) el.setAttribute(mirror, JSON.stringify(value));
		else el.setAttribute(mirror, String(value));
	}
	if (key === 'id') {
		if (value == null || value === '') el.removeAttribute('id');
		else el.id = String(value);
	}
	if (key === 'role') {
		el.classList.remove('nui-role-note', 'nui-role-warning');
		if (value === 'note' || value === 'warning') {
			el.classList.add(`nui-role-${value}`);
			el.setAttribute('data-role', value);
		} else {
			el.removeAttribute('data-role');
		}
	}
	if (key === 'repeat') applyRepeatSlot(el, value);
	return { changed: true, element: el };
}

// ── columns ─────────────────────────────────────────────────────────────────

function setColumnsStyle(columnsEl, weights) {
	columnsEl.dataset.ndeWeights = JSON.stringify(weights);
	columnsEl.style.gridTemplateColumns = weights.map(weight => `${weight}fr`).join(' ');
}

function clearColumnsWeights(columnsEl, sourceContext) {
	columnsEl.style.gridTemplateColumns = '';
	delete columnsEl.dataset.ndeWeights;
	applyNodeAttr(columnsEl, 'weights', '', sourceContext);
}

function adjustWeights(weights, length) {
	const next = weights.slice(0, length).map(weight => (Number.isFinite(Number(weight)) && Number(weight) > 0 ? Number(weight) : 1));
	while (next.length < length) next.push(1);
	return next;
}

function syncColumns(columnsEl, sourceContext) {
	const cols = directCols(columnsEl);
	columnsEl.dataset.cols = String(cols.length);
	const attrs = readEffectiveAttrs(columnsEl, sourceContext);
	if (!Array.isArray(attrs.weights)) return { changed: true, element: columnsEl };
	const next = adjustWeights(attrs.weights, cols.length);
	if (next.every(weight => weight === 1)) clearColumnsWeights(columnsEl, sourceContext);
	else setColumnsStyle(columnsEl, next);
	return { changed: true, element: columnsEl };
}

export function updateColumnsLayout(columnsEl, { count, weights } = {}, sourceContext) {
	if (!columnsEl || !columnsEl.classList || !columnsEl.classList.contains('nui-blocks-columns')) {
		throw new TypeError('updateColumnsLayout needs a .nui-blocks-columns container');
	}
	const doc = columnsEl.ownerDocument;
	let cols = directCols(columnsEl);
	let countChanged = false;

	if (count != null) {
		if (!Number.isFinite(count) || !Number.isInteger(count)) {
			throw new TypeError(`column count must be an integer — got ${count}`);
		}
		const target = Math.min(6, Math.max(2, count));
		if (target !== cols.length) {
			countChanged = true;
			if (target > cols.length) {
				for (let i = cols.length; i < target; i += 1) columnsEl.appendChild(createEmptyCol(doc));
			} else {
				const survivors = cols.slice(0, target);
				const dropped = cols.slice(target);
				const last = survivors[survivors.length - 1];
				for (const col of dropped) {
					for (const child of [...col.children]) {
						if (isEmptyElement(child)) {
							child.remove();
							continue;
						}
						last.appendChild(child);
					}
					col.remove();
				}
			}
			cols = directCols(columnsEl);
		}
		columnsEl.dataset.cols = String(cols.length);
	}

	if (weights === null || weights === '') {
		clearColumnsWeights(columnsEl, sourceContext);
		return { changed: true, element: columnsEl };
	}

	if (Array.isArray(weights)) {
		for (const weight of weights) {
			if (!Number.isFinite(Number(weight)) || Number(weight) <= 0) {
				throw new RangeError(`column weights must be positive numbers — got ${JSON.stringify(weight)}`);
			}
		}
		const next = adjustWeights(weights, cols.length);
		if (next.every(weight => weight === 1)) clearColumnsWeights(columnsEl, sourceContext);
		else setColumnsStyle(columnsEl, next);
		return { changed: true, element: columnsEl };
	}

	if (countChanged) {
		const existing = readEffectiveAttrs(columnsEl, sourceContext).weights;
		if (Array.isArray(existing)) {
			const next = adjustWeights(existing, cols.length);
			if (next.every(weight => weight === 1)) clearColumnsWeights(columnsEl, sourceContext);
			else setColumnsStyle(columnsEl, next);
		}
	}
	return { changed: true, element: columnsEl };
}

// ── insertion ───────────────────────────────────────────────────────────────

function ensureStudioMain(surface) {
	ensureLayoutSurface(surface);
	const mains = mainsIn(surface);
	if (!mains.length) throw new Error('the layout surface did not produce a <main>');
	return mains[mains.length - 1];
}

function makeColumns(doc) {
	const columns = doc.createElement('div');
	columns.className = 'nui-blocks-columns';
	columns.setAttribute('data-cols', '2');
	columns.setAttribute('data-nde-kind', 'columns');
	columns.setAttribute('data-nde-weights', '[1,1]');
	columns.style.gridTemplateColumns = '1fr 1fr';
	for (let i = 0; i < 2; i += 1) columns.appendChild(createEmptyCol(doc));
	return columns;
}

function makeTable(doc) {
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
	return { table, focusEl: headerRow.firstElementChild };
}

// A freshly inserted media block has no image yet, so it renders a blank placeholder
// with the ways to fill it. `data-nde-chrome` keeps it out of serialization, so an
// unfilled block is never written to the markdown as a broken image.
//
// The URL field is the only path that always works: it needs no host hook and no
// file system, so a media block is never a dead end. The library is a host hook —
// `studio.openMediaLibrary` — so its button is only rendered when one exists; an
// always-present button that always fails is worse than no button.
export function createMediaPlaceholder(doc, { hasLibrary = false } = {}) {
	const empty = doc.createElement('span');
	empty.className = 'nds-media-empty';
	empty.setAttribute('data-nde-chrome', '');
	empty.setAttribute('contenteditable', 'false');
	const glyph = doc.createElement('nui-icon');
	glyph.setAttribute('name', 'image');
	const label = doc.createElement('span');
	label.className = 'nds-media-empty-label';
	label.textContent = 'No image yet';
	const actions = doc.createElement('span');
	actions.className = 'nds-media-empty-actions';
	for (const [action, text] of [['upload', 'Upload from disk'], ['library', 'Media library']]) {
		if (action === 'library' && !hasLibrary) continue;
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'nds-media-empty-btn';
		button.setAttribute('data-nds-media-action', action);
		button.textContent = text;
		actions.appendChild(button);
	}
	const urlRow = doc.createElement('span');
	urlRow.className = 'nds-media-empty-url';
	const urlInput = doc.createElement('input');
	urlInput.type = 'url';
	urlInput.className = 'nds-media-empty-url-input';
	urlInput.placeholder = 'https://…';
	urlInput.setAttribute('aria-label', 'Image URL');
	const urlButton = doc.createElement('button');
	urlButton.type = 'button';
	urlButton.className = 'nds-media-empty-btn';
	urlButton.setAttribute('data-nds-media-action', 'url');
	urlButton.textContent = 'Use URL';
	urlRow.append(urlInput, urlButton);
	const error = doc.createElement('span');
	error.className = 'nds-media-empty-error';
	error.hidden = true;
	error.setAttribute('role', 'alert');
	empty.append(glyph, label, urlRow, actions, error);
	return empty;
}

function buildInsert(commandId, doc, { hasLibrary = false } = {}) {
	switch (commandId) {
		case 'p': {
			const p = createEmptyParagraph(doc);
			return { element: p, focusEl: p };
		}
		case 'h1':
		case 'h2':
		case 'h3': {
			const heading = doc.createElement(commandId);
			heading.appendChild(doc.createElement('br'));
			return { element: heading, focusEl: heading };
		}
		case 'ul':
		case 'ol': {
			const list = doc.createElement(commandId);
			const li = doc.createElement('li');
			li.appendChild(doc.createElement('br'));
			list.appendChild(li);
			return { element: list, focusEl: li };
		}
		case 'blockquote': {
			const quote = doc.createElement('blockquote');
			quote.appendChild(createEmptyParagraph(doc));
			return { element: quote, focusEl: quote.querySelector('p') };
		}
		case 'code': {
			const pre = doc.createElement('pre');
			const code = doc.createElement('code');
			code.appendChild(doc.createElement('br'));
			pre.appendChild(code);
			return { element: pre, focusEl: code };
		}
		case 'table': {
			const built = makeTable(doc);
			return { element: built.table, focusEl: built.focusEl };
		}
		case 'hr': {
			const hr = doc.createElement('hr');
			return { element: hr, focusEl: hr };
		}
		case 'columns': {
			const columns = makeColumns(doc);
			return { element: columns, focusEl: columns.querySelector('p') };
		}
		case 'block': {
			const block = doc.createElement('div');
			block.className = 'nui-blocks-block';
			block.setAttribute('data-nde-kind', 'block');
			block.appendChild(createEmptyParagraph(doc));
			return { element: block, focusEl: block.querySelector('p') };
		}
		case 'card': {
			const card = doc.createElement('aside');
			card.className = 'nui-blocks-block nui-preset-card nui-variant-note';
			card.setAttribute('role', 'note');
			card.setAttribute('data-nde-kind', 'block');
			card.setAttribute('data-nde-preset', 'card:note');
			card.appendChild(createEmptyParagraph(doc));
			return { element: card, focusEl: card.querySelector('p') };
		}
		case 'image':
		case 'media': {
			const figure = doc.createElement('figure');
			figure.className = 'nui-blocks-block nui-blocks-media nui-blocks-image nui-preset-image';
			figure.setAttribute('data-nde-kind', 'block');
			figure.setAttribute('data-nde-preset', 'image');
			const plate = doc.createElement('p');
			plate.appendChild(createMediaPlaceholder(doc, { hasLibrary }));
			const figcaption = doc.createElement('figcaption');
			const caption = doc.createElement('p');
			caption.textContent = 'Caption';
			figcaption.appendChild(caption);
			figure.appendChild(plate);
			figure.appendChild(figcaption);
			return { element: figure, focusEl: caption };
		}
		case 'var': {
			const dl = doc.createElement('dl');
			dl.className = 'nui-blocks-var';
			dl.setAttribute('data-var', 'key');
			dl.setAttribute('data-nde-kind', 'var');
			dl.setAttribute('data-nde-name', 'key');
			dl.setAttribute('data-nde-value', 'value');
			const dt = doc.createElement('dt');
			dt.textContent = 'key';
			const dd = doc.createElement('dd');
			const span = doc.createElement('span');
			span.className = 'nui-blocks-var-value';
			span.textContent = 'value';
			dd.appendChild(span);
			dl.appendChild(dt);
			dl.appendChild(dd);
			return { element: dl, focusEl: span };
		}
		default:
			return null;
	}
}

function insertChrome(surface, containerEl, commandId) {
	const main = containerEl.closest('.nui-blocks-main') || ensureStudioMain(surface);
	const slot = commandId === 'chromeHeader' ? 'header' : 'footer';
	const host = chromeHostFor(main, slot, main.ownerDocument);
	const block = main.ownerDocument.createElement('div');
	block.className = 'nui-blocks-block';
	block.setAttribute('data-nde-kind', 'block');
	block.setAttribute('data-nde-attrs', JSON.stringify({ repeat: slot }));
	const p = createEmptyParagraph(main.ownerDocument);
	if (slot === 'header') p.textContent = 'Header text';
	else p.textContent = 'Footer text';
	block.appendChild(p);
	host.appendChild(block);
	return { changed: true, element: block, focusEl: p };
}

export function insertIntoContainer(containerEl, commandId, surface, sourceContext, options = {}) {
	if (!containerEl || !surface) throw new TypeError('insertIntoContainer needs a container and the editor surface');
	const doc = surface.ownerDocument;
	// `options.beforeEl` is the canvas gap-line promise: insert at that exact
	// sibling position instead of appending. Omitted/null keeps the historical
	// append behaviour byte-for-byte, which the outline `+` relies on.
	const beforeEl = options && options.beforeEl ? options.beforeEl : null;
	// The media library is a host hook on the studio element. The placeholder only
	// offers it when one exists, so a media block never shows a button that cannot work.
	const studioEl = surface.closest ? surface.closest('nui-doc-studio') : null;
	const hasLibrary = Boolean(studioEl && typeof studioEl.openMediaLibrary === 'function');
	const rootScope = containerEl === surface;
	const containerKind = rootScope ? 'root' : classifyStudioNode(containerEl);
	if (!containerKind) return { changed: false, message: 'Insert target is not a document container' };

	if (commandId === 'chromeHeader' || commandId === 'chromeFooter') {
		return insertChrome(surface, containerEl, commandId);
	}

	if (commandId === 'section') {
		if (containerKind !== 'root' && containerKind !== 'main' && containerKind !== 'section') {
			return { changed: false, message: 'A section belongs in the document flow, not inside this node' };
		}
		const main = containerKind === 'main'
			? containerEl
			: (containerKind === 'section' ? containerEl.closest('.nui-blocks-main') : null) || ensureStudioMain(surface);
		const section = createEmptySection(doc);
		if (containerKind === 'section') {
			const anchor = beforeEl && beforeEl.parentElement === containerEl.parentElement ? beforeEl : containerEl.nextElementSibling;
			containerEl.parentElement.insertBefore(section, anchor);
		} else if (beforeEl && beforeEl.parentElement === main) main.insertBefore(section, beforeEl);
		else appendToMain(main, section);
		return { changed: true, element: section, focusEl: section.querySelector('p') };
	}

	if (containerKind === 'chromeHeader' || containerKind === 'chromeFooter') {
		if (commandId !== 'block' && commandId !== 'card' && commandId !== 'image' && commandId !== 'media') {
			return { changed: false, message: 'Document chrome holds blocks only' };
		}
		const built = buildInsert(commandId, doc, { hasLibrary });
		containerEl.appendChild(built.element);
		applyNodeAttr(built.element, 'repeat', containerKind === 'chromeHeader' ? 'header' : 'footer', sourceContext);
		return { changed: true, element: built.element, focusEl: built.focusEl };
	}

	if (containerKind === 'columns') {
		if (commandId !== 'col') return { changed: false, message: 'Columns hold column slots only' };
		const col = createEmptyCol(doc);
		containerEl.appendChild(col);
		updateColumnsLayout(containerEl, { count: directCols(containerEl).length }, sourceContext);
		return { changed: true, element: col, focusEl: col.querySelector('p') };
	}

	let host = containerEl;
	if (rootScope) {
		const main = ensureStudioMain(surface);
		host = lastSection(main) || main;
	}
	const scopeKind = classifyStudioNode(host);
	const targetKind = commandKind(commandId);
	if (!targetKind) return { changed: false, message: `Unsupported insert: ${commandId}` };
	if ((scopeKind === 'col' || scopeKind === 'block') && !allowsChild(scopeKind, targetKind)) {
		return { changed: false, message: `A ${targetKind} cannot be inserted into a ${scopeKind === 'col' ? 'column' : 'block'}` };
	}

	const built = buildInsert(commandId, doc, { hasLibrary });
	if (!built) return { changed: false, message: `Unsupported insert: ${commandId}` };
	if (beforeEl && beforeEl.parentElement === host) host.insertBefore(built.element, beforeEl);
	else if (host.classList.contains('nui-blocks-main')) appendToMain(host, built.element);
	else host.appendChild(built.element);
	return { changed: true, element: built.element, focusEl: built.focusEl };
}

// ── moves ───────────────────────────────────────────────────────────────────

function kindLabel(kind) {
	if (!kind) return 'node';
	if (kind === 'chromeHeader') return 'header chrome';
	if (kind === 'chromeFooter') return 'footer chrome';
	if (kind === 'root') return 'document root';
	return kind;
}

export function canMoveNode(draggedEl, targetContainerEl, beforeEl, surface) {
	void beforeEl;
	if (!draggedEl || !targetContainerEl || !surface) {
		return { allowed: false, reason: 'A move needs a node, a target container and the surface' };
	}
	if (draggedEl === targetContainerEl) return { allowed: false, reason: 'A node cannot move into itself' };
	if (draggedEl.contains(targetContainerEl)) return { allowed: false, reason: 'A node cannot move into its own subtree' };
	if (!surface.contains(draggedEl)) return { allowed: false, reason: 'The dragged node is outside the surface' };
	if (targetContainerEl !== surface && !surface.contains(targetContainerEl)) {
		return { allowed: false, reason: 'The target container is outside the surface' };
	}

	const draggedKind = classifyStudioNode(draggedEl);
	const targetKind = targetContainerEl === surface ? 'root' : classifyStudioNode(targetContainerEl);
	if (!draggedKind) return { allowed: false, reason: 'The dragged node is not a document node' };
	if (!targetKind) return { allowed: false, reason: 'The target is not a document container' };

	if (draggedKind === 'chromeHeader' || draggedKind === 'chromeFooter') {
		return { allowed: false, reason: 'Document chrome cannot be moved' };
	}

	if (draggedKind === 'section') {
		const targetIsMain = targetKind === 'main';
		const rootWithoutMain = targetContainerEl === surface && mainsIn(surface).length === 0;
		if (!targetIsMain && !rootWithoutMain) return { allowed: false, reason: 'Sections belong in a main' };
		return { allowed: true };
	}

	if (draggedKind === 'col') {
		if (targetKind !== 'columns') return { allowed: false, reason: 'Column slots belong in a columns container' };
		const source = draggedEl.parentElement;
		if (source && source !== targetContainerEl && source.classList.contains('nui-blocks-columns') && directCols(source).length <= 2) {
			return { allowed: false, reason: 'Columns require at least 2 slots' };
		}
		return { allowed: true };
	}

	if (targetKind === 'chromeHeader' || targetKind === 'chromeFooter') {
		if (draggedKind !== 'block' && draggedKind !== 'media') {
			return { allowed: false, reason: 'Document chrome holds blocks only' };
		}
		return { allowed: true };
	}

	if (allowsChild(targetKind, draggedKind)) return { allowed: true };
	if (draggedKind === 'media' && allowsChild(targetKind, 'block')) return { allowed: true };
	return { allowed: false, reason: `A ${kindLabel(draggedKind)} cannot go inside a ${kindLabel(targetKind)}` };
}

export function moveNodeInTree(draggedEl, targetContainerEl, beforeEl, surface, sourceContext) {
	if (!draggedEl || !targetContainerEl || !surface) {
		throw new TypeError('moveNodeInTree needs a node, a target container and the surface');
	}
	const verdict = canMoveNode(draggedEl, targetContainerEl, beforeEl, surface);
	if (!verdict.allowed) return { changed: false, message: verdict.reason };

	// A drop on the surface itself must land inside the document flow, never beside
	// the <main> — serialization walks mains, so a stray sibling would be dropped.
	let target = targetContainerEl;
	if (target === surface) {
		const mains = mainsIn(surface);
		const draggedKind = classifyStudioNode(draggedEl);
		if (mains.length && draggedKind !== 'main' && draggedKind !== 'section') {
			const main = mains[mains.length - 1];
			target = lastSection(main) || main;
		}
	}
	const sameParent = draggedEl.parentElement === target;
	if (beforeEl === draggedEl) return { changed: false, message: 'The node is already there' };
	if (sameParent && beforeEl === draggedEl.nextElementSibling) {
		return { changed: false, message: 'The node is already there' };
	}
	let ref = beforeEl && beforeEl.parentElement === target ? beforeEl : null;
	if (!ref && target.classList.contains('nui-blocks-main')) {
		ref = directChildren(target).find(child => child.classList.contains('nui-blocks-chrome-footer')) || null;
	}

	const sourceParent = draggedEl.parentElement;
	const sourceColumns = sourceParent && sourceParent.classList.contains('nui-blocks-columns') ? sourceParent : null;
	const targetColumns = target.classList.contains('nui-blocks-columns') ? target : null;

	target.insertBefore(draggedEl, ref);

	if (sourceColumns && sourceColumns !== targetColumns) syncColumns(sourceColumns, sourceContext);
	if (targetColumns) syncColumns(targetColumns, sourceContext);

	const targetSlot = target.classList.contains('nui-blocks-chrome-header')
		? 'header'
		: (target.classList.contains('nui-blocks-chrome-footer') ? 'footer' : null);
	if (targetSlot) applyNodeAttr(draggedEl, 'repeat', targetSlot, sourceContext);
	else if (sourceParent && (sourceParent.classList.contains('nui-blocks-chrome-header') || sourceParent.classList.contains('nui-blocks-chrome-footer'))) {
		applyNodeAttr(draggedEl, 'repeat', '', sourceContext);
	}
	return { changed: true, element: draggedEl };
}

// ── duplicate / delete ──────────────────────────────────────────────────────

function stampNodeMeta(from, to, sourceContext) {
	const kind = classifyStudioNode(from);
	if (kind) {
		const layoutKind = kind === 'media' ? 'block' : kind;
		if (LAYOUT_STAMPABLE.has(layoutKind)) to.setAttribute('data-nde-kind', layoutKind);
	}
	const attrs = readEffectiveAttrs(from, sourceContext);
	if (Object.keys(attrs).length) to.setAttribute('data-nde-attrs', JSON.stringify(attrs));
	else to.removeAttribute('data-nde-attrs');
	if (typeof attrs.preset === 'string' && attrs.preset) to.setAttribute('data-nde-preset', attrs.preset);
	if (Array.isArray(attrs.weights)) to.setAttribute('data-nde-weights', JSON.stringify(attrs.weights));
	if (typeof attrs.name === 'string' && attrs.name) to.setAttribute('data-nde-name', attrs.name);
	if (attrs.value !== undefined && attrs.value !== null) {
		const value = typeof attrs.value === 'object' ? JSON.stringify(attrs.value) : String(attrs.value);
		to.setAttribute('data-nde-value', value);
	}
}

function stampEffectiveMeta(fromRoot, toRoot, sourceContext) {
	const from = [fromRoot, ...fromRoot.querySelectorAll('[data-mb-path]')];
	const to = [toRoot, ...toRoot.querySelectorAll('[data-mb-path]')];
	if (from.length !== to.length) throw new Error('duplicateNode: the clone does not mirror the source subtree');
	for (let i = 0; i < from.length; i += 1) stampNodeMeta(from[i], to[i], sourceContext);
}

function stripEditorState(root) {
	for (const node of [root, ...root.querySelectorAll('*')]) {
		node.removeAttribute('data-mb-path');
		node.removeAttribute('data-nde-object-selected');
		node.removeAttribute('data-nde-hover-target');
		node.removeAttribute('data-nui-table-editor');
		node.removeAttribute('data-nte-multi');
	}
	for (const overlay of root.querySelectorAll('.nte-overlay')) overlay.remove();
}

export function duplicateNode(el, surface, sourceContext) {
	if (!el || !surface) throw new TypeError('duplicateNode needs a node and the surface');
	if (!surface.contains(el)) throw new Error('duplicateNode: the node is outside the surface');
	const clone = el.cloneNode(true);
	stampEffectiveMeta(el, clone, sourceContext);
	stripEditorState(clone);
	el.parentNode.insertBefore(clone, el.nextSibling);

	const parent = clone.parentElement;
	if (parent && parent.classList.contains('nui-blocks-columns')) syncColumns(parent, sourceContext);
	if (parent && parent.classList.contains('nui-blocks-chrome-header')) applyNodeAttr(clone, 'repeat', 'header', sourceContext);
	if (parent && parent.classList.contains('nui-blocks-chrome-footer')) applyNodeAttr(clone, 'repeat', 'footer', sourceContext);
	return { changed: true, element: clone };
}

export function deleteNode(el, surface, sourceContext) {
	if (!el || !surface) throw new TypeError('deleteNode needs a node and the surface');
	if (!surface.contains(el)) throw new Error('deleteNode: the node is outside the surface');
	const kind = classifyStudioNode(el);
	const parent = el.parentElement;
	if (kind === 'col' && parent && parent.classList.contains('nui-blocks-columns') && directCols(parent).length <= 2) {
		return { changed: false, message: 'Columns require at least 2 slots' };
	}

	const sibling = el.nextElementSibling || el.previousElementSibling;
	el.remove();
	let focusEl = sibling && sibling.isConnected ? sibling : parent;

	if (parent) {
		if (parent.classList.contains('nui-blocks-columns')) {
			syncColumns(parent, sourceContext);
		} else if (parent.classList.contains('nui-blocks-chrome-header') || parent.classList.contains('nui-blocks-chrome-footer')) {
			if (!parent.children.length) {
				const main = parent.parentElement;
				parent.remove();
				if (main) focusEl = main;
			}
		} else if (parent.classList.contains('nui-blocks-section') || parent.classList.contains('nui-blocks-col') || parent.classList.contains('nui-blocks-block')) {
			if (isEmptyElement(parent)) parent.appendChild(createEmptyParagraph(parent.ownerDocument));
		}
	}

	if (kind === 'section' && parent && parent.classList.contains('nui-blocks-main') && !firstSection(parent)) {
		const section = createEmptySection(parent.ownerDocument);
		appendToMain(parent, section);
		focusEl = section.querySelector('p');
	}
	return { changed: true, focusEl };
}

// ── media & var editing ─────────────────────────────────────────────────────

export function updateMediaNode(figureEl, { src, alt, poster, caption, preset } = {}, sourceContext) {
	if (!figureEl || typeof figureEl.matches !== 'function' || !figureEl.matches('figure.nui-blocks-media')) {
		throw new TypeError('updateMediaNode needs a figure.nui-blocks-media');
	}
	const doc = figureEl.ownerDocument;
	const isCollection = figureEl.classList.contains('nui-blocks-gallery')
		|| Boolean(figureEl.querySelector('.nui-blocks-playlist'))
		|| Boolean(figureEl.querySelector(':scope > ul, :scope > ol'));
	const playerEl = figureEl.querySelector('nui-media-player > video, nui-media-player > audio');
	const mediaLink = !playerEl && !isCollection && !figureEl.querySelector('img')
		? figureEl.querySelector(':scope > p > a[href]')
		: null;

	if (!isCollection && playerEl) {
		if (src !== undefined) {
			const wanted = String(src == null ? '' : src).trim();
			const safe = validateSafeUrl(wanted);
			if (wanted && safe === null) return { changed: false, message: 'Unsafe URL scheme rejected' };
			playerEl.setAttribute('src', safe === null ? '' : safe);
		}
		if (poster !== undefined && playerEl.tagName === 'VIDEO') {
			const wanted = String(poster == null ? '' : poster).trim();
			const safe = validateSafeUrl(wanted);
			if (wanted && safe === null) return { changed: false, message: 'Unsafe poster URL rejected' };
			if (safe) playerEl.setAttribute('poster', safe);
			else playerEl.removeAttribute('poster');
		}
		if (alt !== undefined) {
			const label = String(alt == null ? '' : alt).trim();
			if (label) playerEl.setAttribute('aria-label', label);
			else playerEl.removeAttribute('aria-label');
		}
	} else if (!isCollection && mediaLink) {
		if (src !== undefined) {
			const wanted = String(src == null ? '' : src).trim();
			const safe = validateSafeUrl(wanted);
			if (wanted && safe === null) return { changed: false, message: 'Unsafe URL scheme rejected' };
			mediaLink.setAttribute('href', safe === null ? '' : safe);
		}
		if (alt !== undefined) {
			const label = String(alt == null ? '' : alt).trim();
			if (label) mediaLink.textContent = label;
		}
	} else if (!isCollection) {
		let img = figureEl.querySelector('img');
		if (src !== undefined) {
			const wanted = String(src == null ? '' : src).trim();
			const safe = validateSafeUrl(wanted);
			if (wanted && safe === null) return { changed: false, message: 'Unsafe URL scheme rejected' };
			if (!img) {
				const plate = doc.createElement('p');
				img = doc.createElement('img');
				plate.appendChild(img);
				figureEl.insertBefore(plate, figureEl.firstChild);
			}
			img.setAttribute('src', safe === null ? '' : safe);
		}
		if (alt !== undefined) {
			if (!img) {
				const plate = doc.createElement('p');
				img = doc.createElement('img');
				plate.appendChild(img);
				figureEl.insertBefore(plate, figureEl.firstChild);
			}
			img.alt = String(alt == null ? '' : alt);
		}
	}
	if (caption !== undefined) {
		const text = String(caption == null ? '' : caption);
		let figcaption = figureEl.querySelector('figcaption');
		if (!text) {
			if (figcaption) figcaption.remove();
		} else {
			if (!figcaption) {
				figcaption = doc.createElement('figcaption');
				figcaption.appendChild(doc.createElement('p'));
				figureEl.appendChild(figcaption);
			}
			let holder = figcaption.querySelector('p');
			if (!holder) {
				holder = doc.createElement('p');
				figcaption.appendChild(holder);
			}
			holder.textContent = text;
		}
	}
	if (preset !== undefined) applyNodePreset(figureEl, preset, sourceContext);
	return { changed: true, element: figureEl };
}

export function updateVarNode(varEl, { name, value } = {}, sourceContext) {
	if (!varEl || !varEl.classList || !varEl.classList.contains('nui-blocks-var')) {
		throw new TypeError('updateVarNode needs a .nui-blocks-var element');
	}
	if (name !== undefined) {
		const nextName = String(name == null ? '' : name).trim();
		if (nextName) {
			const dt = varEl.querySelector('dt');
			if (dt) dt.textContent = nextName;
			varEl.dataset.var = nextName;
			varEl.dataset.ndeName = nextName;
		}
	}
	if (value !== undefined) {
		const text = value == null ? '' : String(value);
		const code = varEl.querySelector('code');
		if (code) {
			code.textContent = text;
		} else {
			let span = varEl.querySelector('.nui-blocks-var-value');
			if (!span) {
				const dd = varEl.querySelector('dd');
				if (!dd) throw new Error('updateVarNode: the var has no <dt>/<dd>');
				span = varEl.ownerDocument.createElement('span');
				span.className = 'nui-blocks-var-value';
				dd.appendChild(span);
			}
			span.textContent = text;
			varEl.dataset.ndeValue = text;
		}
	}
	return { changed: true, element: varEl };
}

// ── frontmatter & serialization ─────────────────────────────────────────────

function formatFrontmatterValue(value) {
	if (value === null || value === undefined) return '';
	if (Array.isArray(value)) return value.map(item => (item !== null && typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ');
	if (typeof value === 'object') return JSON.stringify(value);
	return String(value);
}

export function parseStudioFrontmatter(sourceContext) {
	const frontmatter = sourceContext && sourceContext.frontmatter ? sourceContext.frontmatter : null;
	const data = frontmatter && frontmatter.data && typeof frontmatter.data === 'object' && !Array.isArray(frontmatter.data)
		? frontmatter.data
		: null;
	const entries = data
		? Object.entries(data).map(([key, value]) => ({ key, value: formatFrontmatterValue(value), record: value }))
		: [];
	const raw = frontmatter && typeof frontmatter.raw === 'string' ? frontmatter.raw : '';
	return { exists: Boolean(data || raw), entries, raw, edited: false };
}

function frontmatterScalar(entry) {
	const value = entry && entry.value !== undefined ? entry.value : '';
	if (entry && entry.record !== undefined && entry.record !== null && typeof entry.record !== 'string' && String(entry.record) === String(value)) {
		return entry.record;
	}
	if (typeof value !== 'string') return value;
	const trimmed = value.trim();
	if (trimmed === '') return '';
	if (trimmed === 'null' || trimmed === '~') return null;
	if (/^true$/i.test(trimmed)) return true;
	if (/^false$/i.test(trimmed)) return false;
	if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
	if (/^-?\d*\.\d+$/.test(trimmed)) return Number(trimmed);
	return value;
}

function stripFrontmatterPrefix(markdown, sourceContext, eol) {
	let body = String(markdown == null ? '' : markdown);
	const prefix = sourceContext && typeof sourceContext.frontmatterPrefix === 'function'
		? sourceContext.frontmatterPrefix()
		: '';
	if (prefix && body.startsWith(prefix)) body = body.slice(prefix.length);
	else body = body.replace(/^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
	if (body.startsWith(eol)) body = body.slice(eol.length);
	return body;
}

export function serializeStudioDocument(surface, sourceContext, frontmatterState) {
	if (!surface) throw new TypeError('serializeStudioDocument needs the editor surface');
	const result = serializeDocumentDetailed(surface, sourceContext);
	if (!frontmatterState || !frontmatterState.edited) return result;

	const eol = (sourceContext && sourceContext.eol) || '\n';
	const body = stripFrontmatterPrefix(result.markdown, sourceContext, eol);
	const entries = Array.isArray(frontmatterState.entries) ? frontmatterState.entries : [];
	const data = {};
	for (const entry of entries) {
		const key = String(entry && entry.key != null ? entry.key : '').trim();
		if (!key) continue;
		data[key] = frontmatterScalar(entry);
	}
	if (!Object.keys(data).length) return { markdown: body, edited: true, losses: result.losses };
	const yaml = serializeYaml(data).replace(/\r\n|\r|\n/g, eol);
	return { markdown: `---${eol}${yaml}${eol}---${eol}${eol}${body}`, edited: true, losses: result.losses };
}
