// MD-Blocks layout policy and source context for the document editor (slice 5).
//
// Two jobs, both DOM-free until they touch a real surface:
//
//   1. One containment policy. Root/main/section scopes hold document content,
//      sections and columns; columns hold cols and nothing structural; an ordinary
//      md-blocks block is Markdown only; a blockquote holds paragraphs, lists and
//      code but no tables or layout. Insert menus, transforms, paste and selection
//      consult the same predicates, so no two call sites can disagree.
//
//   2. A source context and a layout-aware serializer. The context is built from the
//      exact original source + parseBlocks + the source-mapped surface. Untouched
//      mapped nodes are copied VERBATIM from their raw source slice (CRLF included);
//      only changed nodes are serialized from the DOM. A completely untouched surface
//      serializes to the exact original source, final newline included.
//
// The data-mb-path grammar is the renderer's (NUI/markdown.js):
//   m<main> / s<section> / n<node>              node index in section.nodes
//   ... / n<node> / col<col> / n<node>          inside a columns node
// A markdown (prose) node stamps only the FIRST element of its run; the run continues
// through following siblings until the next mapped element, and is treated as one node.

import { parseBlocks } from '../../markdown.js';
import { domToMarkdown } from './nui-doc-inline.js';

// ── containment policy ──────────────────────────────────────────────────────
// Kinds are strings, not elements: the policy is pure and testable in plain Node,
// and an element is classified into the same vocabulary at the edge.

export const SCOPE = Object.freeze({
	ROOT: 'root',
	MAIN: 'main',
	SECTION: 'section',
	COLUMNS: 'columns',
	COL: 'col',
	BLOCK: 'block',
	BLOCKQUOTE: 'blockquote'
});

// Markdown leaf shapes the editor can create out of a block.
export const CONTENT_KINDS = Object.freeze(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'hr', 'table', 'media']);

// Structural kinds an MD-Blocks tree can hold. `block` is a Markdown carrier, not a
// container of other blocks, but it is still a structural node in a section/col.
export const LAYOUT_KINDS = Object.freeze(['main', 'section', 'columns', 'col', 'block', 'var']);

// The blockquote allowance, in one place. Paragraphs, lists and code — not headings,
// not tables, not any layout container (spec: a quote is prose, not a document).
export const BLOCKQUOTE_CHILDREN = Object.freeze(['p', 'ul', 'ol', 'pre']);

const CONTENT_SET = new Set(CONTENT_KINDS);
const LAYOUT_SET = new Set(LAYOUT_KINDS);

export function isLayoutKind(kind) {
	return LAYOUT_SET.has(kind);
}

export function isContentKind(kind) {
	return CONTENT_SET.has(kind);
}

// Allowed children per scope. An unknown scope is denied by allowsChild rather than
// guessed at.
const CHILDREN = {
	[SCOPE.ROOT]: ['main', 'section', 'columns', 'block', 'var', ...CONTENT_KINDS],
	[SCOPE.MAIN]: ['section', 'columns', 'block', 'var', ...CONTENT_KINDS],
	[SCOPE.SECTION]: ['columns', 'block', 'var', ...CONTENT_KINDS],
	[SCOPE.COLUMNS]: ['col'],
	[SCOPE.COL]: ['block', ...CONTENT_KINDS],
	[SCOPE.BLOCK]: [...CONTENT_KINDS],
	[SCOPE.BLOCKQUOTE]: [...BLOCKQUOTE_CHILDREN]
};

// Drop duplicates that appear when a content kind is also a layout kind (`var` is
// layout only; `blockquote` is content, `block` is layout — no overlap today, but the
// lists are composed and the guard keeps the answer stable if they ever touch).
function unique(list) {
	return [...new Set(list)];
}
for (const key of Object.keys(CHILDREN)) CHILDREN[key] = unique(CHILDREN[key]);

const CHILDREN_SETS = Object.fromEntries(
	Object.entries(CHILDREN).map(([scope, list]) => [scope, new Set(list)])
);

export function allowsChild(scopeKind, childKind) {
	const set = CHILDREN_SETS[scopeKind];
	return Boolean(set && set.has(childKind));
}

// Insert = add a new node to this scope. `col` is the only child of columns; layout
// containers cannot appear inside a column; a blockquote takes only its allowance.
export function canInsert(scopeKind, kind) {
	return allowsChild(scopeKind, kind);
}

// Transform = rewrite the block at the caret into another content kind. Inside a
// blockquote a paragraph may become a list or code but never a table, heading or
// layout container. An md-blocks block accepts the same Markdown content as a
// section, but never another structural directive.
export function canTransform(scopeKind, targetKind) {
	return allowsChild(scopeKind, targetKind);
}

// Slash-command ids from nui-doc-commands.js, mapped to the kind they produce.
const COMMAND_KIND = {
	p: 'p',
	h1: 'h1',
	h2: 'h2',
	h3: 'h3',
	ul: 'ul',
	ol: 'ol',
	blockquote: 'blockquote',
	code: 'pre',
	table: 'table',
	hr: 'hr',
	section: 'section',
	columns: 'columns',
	block: 'block',
	card: 'block',
	media: 'media',
	image: 'media',
	var: 'var'
};

export function commandKind(commandId) {
	return COMMAND_KIND[commandId] || null;
}

// Unknown commands (inline formatting, app commands) are not layout commands and are
// never blocked here — only the catalogue entries above are judged.
export function commandAllowed(scopeKind, commandId) {
	const kind = commandKind(commandId);
	if (!kind) return true;
	// A section command inside an existing section creates its next sibling in
	// the main; it does not nest a section inside the current one.
	if (commandId === 'section') return scopeKind === SCOPE.ROOT || scopeKind === SCOPE.MAIN || scopeKind === SCOPE.SECTION;
	if (!Object.prototype.hasOwnProperty.call(CHILDREN_SETS, scopeKind)) return false;
	return canTransform(scopeKind, kind);
}

// ── element classification (DOM edge) ───────────────────────────────────────

function classTokens(el) {
	const value = el && el.getAttribute ? el.getAttribute('class') : '';
	return new Set(String(value || '').split(/\s+/).filter(Boolean));
}

// The renderer's vocabulary: the surface itself is root; nui-blocks-* classes are the
// layout containers; a bare BLOCKQUOTE is its own scope; everything else is content.
export function classifyElement(el) {
	if (!el || el.nodeType !== 1) return null;
	const tokens = classTokens(el);
	if (tokens.has('nui-blocks-main')) return 'main';
	if (tokens.has('nui-blocks-section')) return 'section';
	if (tokens.has('nui-blocks-columns')) return 'columns';
	if (tokens.has('nui-blocks-col')) return 'col';
	if (tokens.has('nui-blocks-block')) return 'block';
	if (tokens.has('nui-blocks-var')) return 'var';
	if (el.tagName === 'BLOCKQUOTE') return 'blockquote';
	if (el.tagName === 'PRE') return 'pre';
	if (el.tagName === 'TABLE') return 'table';
	if (el.tagName === 'HR') return 'hr';
	if (el.tagName === 'UL') return 'ul';
	if (el.tagName === 'OL') return 'ol';
	if (/^H[1-6]$/.test(el.tagName)) return el.tagName.toLowerCase();
	if (el.tagName === 'P') return 'p';
	if (el.tagName === 'SECTION') return 'section';
	if (el.tagName === 'MAIN') return 'main';
	return null;
}

// A scope is the nearest enclosing layout container. The surface is the root scope.
export function nearestScope(el, surface) {
	let node = el && el.nodeType === 3 ? el.parentElement : el;
	while (node && node !== surface) {
		const kind = classifyElement(node);
		if (kind && CHILDREN_SETS[kind]) {
			return { kind, element: node, path: node.getAttribute ? node.getAttribute('data-mb-path') : null };
		}
		node = node.parentElement;
	}
	return { kind: SCOPE.ROOT, element: surface || null, path: surface && surface.getAttribute ? surface.getAttribute('data-mb-path') : null };
}

// The top-level block of the nearest scope: the direct child of that scope that
// contains `el`. Inside a blockquote that is the paragraph/list/pre; inside an
// md-blocks block it is the Markdown child. When the caret sits directly in a
// container (a quote's bare text), the container itself is the block.
export function nearestTopBlock(el, surface) {
	const scope = nearestScope(el, surface);
	const container = scope.element;
	if (!container) return null;
	const start = el && el.nodeType === 3 ? el.parentElement : el;
	if (start && start !== container && typeof container.contains === 'function' && !container.contains(start)) return null;
	let node = start;
	while (node && node !== container && node.parentElement !== container) node = node.parentElement;
	if (node && node !== container && node.parentElement === container) return node;
	return scope.kind === SCOPE.ROOT ? null : container;
}

// ── source context ──────────────────────────────────────────────────────────

function lineIndex(text) {
	const starts = [0];
	let i = 0;
	while (i < text.length) {
		const nl = text.indexOf('\n', i);
		if (nl === -1) break;
		starts.push(nl + 1);
		i = nl + 1;
	}
	const ends = starts.map((start, index) => {
		const next = index + 1 < starts.length ? starts[index + 1] : text.length;
		let end = next;
		if (end > start && text[end - 1] === '\n') end -= 1;
		if (end > start && text[end - 1] === '\r') end -= 1;
		return end;
	});
	return { starts, ends };
}

function detectEol(text) {
	if (text.indexOf('\r\n') !== -1) return '\r\n';
	if (text.indexOf('\r') !== -1) return '\r';
	return '\n';
}

function indexPaths(doc) {
	const map = new Map();
	(doc.mains || []).forEach((main, mi) => {
		const mainPath = `m${mi}`;
		map.set(mainPath, main);
		(main.sections || []).forEach((section, si) => {
			const sectionPath = `${mainPath}/s${si}`;
			map.set(sectionPath, section);
			(section.nodes || []).forEach((node, ni) => {
				const nodePath = `${sectionPath}/n${ni}`;
				map.set(nodePath, node);
				if (node.type === 'columns') indexColumns(node, nodePath, map);
			});
		});
	});
	return map;
}

function indexColumns(columns, path, map) {
	(columns.cols || []).forEach((col, ci) => {
		const colPath = `${path}/col${ci}`;
		map.set(colPath, col);
		(col.nodes || []).forEach((child, ni) => map.set(`${colPath}/n${ni}`, child));
	});
}

const THEMATIC_SEPARATOR = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;

function isChromeNode(node) {
	return Boolean(node && node.type === 'block' && node.attrs && (node.attrs.repeat === 'header' || node.attrs.repeat === 'footer'));
}

export function isStructuredDocument(doc) {
	if (!doc || !doc.mains) return false;
	const mains = doc.mains.filter(mainHasContent);
	const only = mains.length === 1 ? mains[0] : null;
	return mains.length > 1 || Boolean(only && (
		Object.keys(only.attrs || {}).length ||
		only.sections.length > 1 ||
		only.sections.some(section => Object.keys(section.attrs || {}).length ||
			(section.vars || []).length ||
			(section.nodes || []).some(node => node.type !== 'md'))
	));
}

export function mainHasContent(main) {
	return Boolean(main && (main.sections || []).some(sectionHasContent));
}

function sectionHasContent(section) {
	return Boolean(section && (
		Object.keys(section.attrs || {}).length ||
		(section.vars || []).length ||
		(section.nodes || []).some(node => node.type !== 'md' ||
			(node.lines || []).join('\n').replace(/<!--[\s\S]*?-->/g, '').trim())
	));
}

// Build the source index once per loaded document:
//   createSourceContext(source, { surface })  — surface captures the baseline.
export function createSourceContext(source, options = {}) {
	const text = typeof source === 'string' ? source : '';
	const eol = detectEol(text);
	const lines = lineIndex(text);
	const doc = parseBlocks(text);
	const paths = indexPaths(doc);
	const frontmatter = doc.frontmatter || null;
	const bodyStartLine = frontmatter && frontmatter.endLine ? frontmatter.endLine + 1 : 1;

	function lineText(line) {
		if (!Number.isInteger(line) || line < 1 || line > lines.starts.length) return '';
		return text.slice(lines.starts[line - 1], lines.ends[line - 1]);
	}

	function rawForLines(from, to) {
		if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) return '';
		return text.slice(lines.starts[from - 1], lines.ends[to - 1]);
	}

	function resolve(path) {
		return paths.get(path) || null;
	}

	function mainStartLine(main) {
		const line = main && main.line;
		if (!line) return bodyStartLine;
		return /^\s*<!--\s*mb:main[\s>]/.test(lineText(line)) ? line : bodyStartLine;
	}

	// The content extent of a node — boundary directives that belong to the parent
	// structure are excluded so an untouched node can be splinced back without
	// duplicating a separator or a closing marker.
	function sourceFor(path) {
		const node = resolve(path);
		if (!node) return null;
		let from = node.line;
		let to = node.endLine;
		if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
		if (from < 1 || to < 1 || from > lines.starts.length) return null;
		to = Math.min(to, lines.starts.length);
		if (node.type === 'main') from = mainStartLine(node);
		if (node.type === 'section') {
			from = Math.max(from, bodyStartLine);
			if (/^\s*<!--\s*mb:main[\s>]/.test(lineText(from))) from += 1;
			if (THEMATIC_SEPARATOR.test(lineText(from))) from += 1;
		}
		if (node.type === 'col') {
			const boundary = lineText(to).trim();
			if (boundary.startsWith('<!-- mb:col') || boundary.startsWith('<!-- mb:/')) to -= 1;
		}
		while (from <= to && !lineText(from).trim()) from += 1;
		while (to >= from && !lineText(to).trim()) to -= 1;
		return { path, type: node.type, line: from, endLine: to, raw: rawForLines(from, to) };
	}

	function frontmatterPrefix() {
		if (!frontmatter || !frontmatter.endLine) return '';
		return rawForLines(1, frontmatter.endLine) + eol;
	}

	function hasDirective(path, kind) {
		const node = resolve(path);
		if (!node || !node.line) return false;
		const range = sourceFor(path);
		if (!range) return false;
		const pattern = new RegExp(`^\\s*<!--\\s*mb:${kind}\\s*(?:[^>]*?)?-->\\s*$`);
		for (let line = range.line; line <= range.endLine; line += 1) {
			if (pattern.test(lineText(line))) return true;
		}
		return false;
	}

	function elementForPath(surface, path) {
		if (!surface || typeof surface.querySelectorAll !== 'function' || !path) return null;
		for (const el of surface.querySelectorAll('[data-mb-path]')) {
			if (el.getAttribute('data-mb-path') === path) return el;
		}
		return null;
	}

	function indexElements(surface) {
		const map = new Map();
		if (!surface || typeof surface.querySelectorAll !== 'function') return map;
		for (const el of surface.querySelectorAll('[data-mb-path]')) {
			const path = el.getAttribute('data-mb-path');
			if (path && !map.has(path)) map.set(path, el);
		}
		return map;
	}

	// A prose run is the stamped element plus the unmapped siblings that follow it,
	// up to the next mapped element, the editor's landing paragraph, or a new node the
	// editor described with data-nde metadata (that one is serialized in its own right,
	// so including it here would emit it twice).
	function runElements(el) {
		const run = [el];
		let next = el.nextElementSibling;
		while (next) {
			if (next.hasAttribute('data-mb-path') || next.hasAttribute('data-nde-trailing') || hasNodeMeta(next)) break;
			if (next.hasAttribute('data-nde-chrome') ||
				(next.hasAttribute('data-nde-insertion') && isEmptyLandingParagraph(next))) {
				next = next.nextElementSibling;
				continue;
			}
			run.push(next);
			next = next.nextElementSibling;
		}
		return run;
	}

	let baseline = null;

	function baselineHtmlFor(path, el, surface) {
		const node = resolve(path);
		if (node && node.type === 'md') {
			return runElements(el).map(item => normalizeElementHtml(item)).join('\n');
		}
		return normalizeElementHtml(el);
	}

	function captureBaseline(surface) {
		if (!surface) throw new TypeError('captureBaseline needs the editor surface');
		const nodes = new Map();
		for (const [path, el] of indexElements(surface)) {
			nodes.set(path, baselineHtmlFor(path, el, surface));
		}
		baseline = {
			surfaceHtml: normalizeSurfaceHtml(surface),
			nodes,
			paths: [...nodes.keys()]
		};
		return baseline;
	}

	function isNodePristine(path, surface) {
		if (!baseline) return false;
		const expected = baseline.nodes.get(path);
		if (expected === undefined) return false;
		const el = elementForPath(surface, path);
		if (!el) return false;
		return baselineHtmlFor(path, el, surface) === expected;
	}

	function descendantPaths(path) {
		const node = resolve(path);
		const out = [];
		if (!node) return out;
		if (node.type === 'main') {
			(node.sections || []).forEach((section, si) => {
				const sectionPath = `${path}/s${si}`;
				out.push(sectionPath, ...descendantPaths(sectionPath));
			});
			return out;
		}
		if (node.type === 'section') {
			(node.nodes || []).forEach((child, ni) => {
				const childPath = `${path}/n${ni}`;
				out.push(childPath, ...descendantPaths(childPath));
			});
			return out;
		}
		if (node.type === 'columns') {
			(node.cols || []).forEach((col, ci) => {
				const colPath = `${path}/col${ci}`;
				out.push(colPath, ...descendantPaths(colPath));
			});
			return out;
		}
		if (node.type === 'col') {
			(node.nodes || []).forEach((child, ni) => {
				const childPath = `${path}/n${ni}`;
				out.push(childPath, ...descendantPaths(childPath));
			});
		}
		return out;
	}

	// A structural node is pristine only when every mapped descendant is too — a
	// section's DOM does not contain its chrome blocks (the renderer lifts them into
	// the main's header/footer), so the section element alone cannot answer.
	function isSubtreePristine(path, surface) {
		if (!isNodePristine(path, surface)) return false;
		for (const child of descendantPaths(path)) {
			if (!isNodePristine(child, surface)) return false;
		}
		return true;
	}

	function hasBaselineElement(path) {
		return Boolean(baseline && baseline.nodes.has(path));
	}

	function isDocumentEdited(surface) {
		if (!baseline || !surface) return true;
		return normalizeSurfaceHtml(surface) !== baseline.surfaceHtml;
	}

	const context = {
		source: text,
		eol,
		doc,
		paths,
		frontmatter,
		bodyStartLine,
		resolve,
		sourceFor,
		rawForLines,
		lineText,
		lineCount: lines.starts.length,
		frontmatterPrefix,
		hasDirective,
		elementForPath,
		indexElements,
		captureBaseline,
		hasBaselineElement,
		isNodePristine,
		isSubtreePristine,
		isDocumentEdited,
		get baselineCaptured() { return baseline !== null; }
	};

	if (options.surface) captureBaseline(options.surface);
	return context;
}

// ── editor residue normalisation ────────────────────────────────────────────
// The baseline must survive everything the editor and the table editor add to a
// surface. Content attributes are left alone — only chrome is removed.

const RESIDUE_ATTRIBUTES = Object.freeze([
	'contenteditable',
	'spellcheck',
	'data-nde-trailing',
	'data-nde-insertion',
	'data-nde-selected',
	// The caret's structural frame and top-rim hover preview: paint on real document
	// nodes, so every pristine comparison must ignore them or hovering/resting a caret
	// in an untouched structure would report the node as edited.
	'data-nde-structure-focus',
	'data-nde-hover-target',
	'data-nde-object-selected',
	'data-nde-chrome',
	// The empty-container placeholder stamps a label on every container it inspects and
	// toggles a class on the empty ones. Both are editor state on real document nodes, so
	// a pristine comparison must ignore them or an untouched document reads as edited.
	'data-nds-empty-label',
	'data-nui-table-editor',
	'data-nte-multi',
	'data-selected',
	'data-active',
	'data-initialized',
	// Canvas Mode runtime state: painted on real document nodes while frames are active.
	'data-ndc-active',
	'data-ndc-selected',
	'data-ndc-editing',
	'data-ndc-overflow',
	'data-ndc-dragging'
]);

function isEmptyLandingParagraph(el) {
	if (!el || el.tagName !== 'P') return false;
	if (String(el.textContent || '').trim() !== '') return false;
	for (const child of el.children) {
		if (child.tagName !== 'BR') return false;
	}
	return true;
}

function stripResidue(el) {
	for (const name of RESIDUE_ATTRIBUTES) {
		if (el.hasAttribute(name)) el.removeAttribute(name);
	}
	// The empty-container placeholder toggles a class, and a class is not an attribute:
	// left in place it would make an untouched node read as edited.
	if (el.classList && el.classList.contains('is-empty')) el.classList.remove('is-empty');
	// The table editor parks a user-select lock in the style attribute while a
	// gesture is live; the rest of a style attribute (column weights, focal point)
	// is authored content and stays.
	if (el.hasAttribute('style') && el.style && typeof el.style.removeProperty === 'function') {
		if (el.style.getPropertyValue('user-select')) el.style.removeProperty('user-select');
		// The table editor parks the parent in `position: relative` for its overlay.
		if (el.style.getPropertyValue('position')) el.style.removeProperty('position');
		// Canvas Mode paints geometry onto nodes as `--ndc-*` custom properties; that is
		// runtime state, so it must never make a pristine document read as edited.
		for (const prop of [...el.style]) {
			if (prop.startsWith('--ndc-')) el.style.removeProperty(prop);
		}
		if (!el.getAttribute('style')) el.removeAttribute('style');
	}
}

export function normalizeElementHtml(element) {
	if (!element || typeof element.cloneNode !== 'function') return '';
	const clone = element.cloneNode(true);
	normalizeClone(clone);
	return clone.outerHTML || '';
}

export function normalizeSurfaceHtml(surface) {
	if (!surface || typeof surface.cloneNode !== 'function') return '';
	const clone = surface.cloneNode(true);
	normalizeClone(clone);
	return clone.innerHTML || '';
}

function normalizeClone(root) {
	for (const el of [...root.querySelectorAll('[data-nde-chrome]')]) el.remove();
	for (const el of [...root.querySelectorAll('[data-nde-trailing], [data-nde-insertion]')]) {
		if (isEmptyLandingParagraph(el)) el.remove();
		else stripResidue(el);
	}
	stripResidue(root);
	for (const el of root.querySelectorAll('*')) stripResidue(el);
}

// ── attribute formatting (mirrors the parser's canonical form) ──────────────

export function formatAttributes(attrs) {
	if (!attrs || typeof attrs !== 'object') return '';
	const parts = [];
	for (const [key, value] of Object.entries(attrs)) {
		if (value === undefined || value === null) continue;
		if (typeof value === 'boolean' || typeof value === 'number') {
			parts.push(`${key}=${value}`);
		} else if (Array.isArray(value) || (typeof value === 'object')) {
			parts.push(`${key}=${JSON.stringify(value)}`);
		} else {
			const string = String(value);
			if (/^[a-z0-9_:.-]+$/i.test(string)) parts.push(`${key}=${string}`);
			else parts.push(`${key}=${JSON.stringify(string)}`);
		}
	}
	return parts.length ? ' ' + parts.join(' ') : '';
}

// Metadata contract for newly inserted structural nodes (and for edits to the
// directive itself). Source attributes are never rewritten through this; a changed
// node merges its parsed attrs with these overrides, so unknown `data:` keys survive.
//
//   data-nde-kind="block|columns|col|var|prose"   the structural kind (absent on prose)
//   data-nde-attrs='{"id":"x","repeat":"header"}' JSON object of directive attributes
//   data-nde-preset="card:note"                   shorthand for attrs.preset
//   data-nde-weights="[2,1]"                      shorthand for attrs.weights
//   data-nde-name="count"                         var name shorthand
//   data-nde-value="2"                            var scalar value shorthand
export function readNodeMeta(el) {
	if (!el || typeof el.getAttribute !== 'function') return { kind: null, attrs: null, preset: null, weights: null, name: null, value: null };
	const meta = {
		kind: el.getAttribute('data-nde-kind') || null,
		attrs: null,
		preset: el.getAttribute('data-nde-preset'),
		weights: null,
		name: el.getAttribute('data-nde-name'),
		value: el.getAttribute('data-nde-value')
	};
	const attrs = el.getAttribute('data-nde-attrs');
	if (attrs) {
		try {
			meta.attrs = JSON.parse(attrs);
		} catch (err) {
			throw new Error(`data-nde-attrs is not valid JSON: ${err.message}`);
		}
	}
	const weights = el.getAttribute('data-nde-weights');
	if (weights) {
		try {
			meta.weights = JSON.parse(weights);
		} catch (err) {
			throw new Error(`data-nde-weights is not valid JSON: ${err.message}`);
		}
	}
	return meta;
}

function mergeAttributes(base, meta) {
	const out = { ...(base || {}) };
	if (meta && meta.attrs && typeof meta.attrs === 'object') {
		for (const [key, value] of Object.entries(meta.attrs)) {
			if (value === null || value === undefined || value === '') delete out[key];
			else out[key] = value;
		}
	}
	if (meta && meta.preset !== null && meta.preset !== undefined) {
		if (meta.preset === '') delete out.preset;
		else out.preset = meta.preset;
	}
	if (meta && Array.isArray(meta.weights)) out.weights = meta.weights;
	if (meta && meta.name) out.name = meta.name;
	if (meta && meta.value !== null && meta.value !== undefined) out.value = meta.value;
	return out;
}

// ── serializer ──────────────────────────────────────────────────────────────

function normalizeEol(text, eol) {
	return String(text == null ? '' : text).replace(/\r\n|\r|\n/g, eol);
}

function trimRaw(raw) {
	return String(raw || '').replace(/^[ \t]*\r?\n/, '').replace(/(?:\r?\n)+$/, '');
}

function withFrontmatter(context, body) {
	const cleaned = String(body || '').replace(/(?:\r?\n)+$/, '');
	const prefix = context.frontmatterPrefix();
	if (!prefix) return cleaned + context.eol;
	return prefix + context.eol + cleaned + context.eol;
}

function serializeDocumentDetailed(surface, context) {
	if (!surface) throw new TypeError('serializeDocument needs the editor surface');
	if (!context) return { markdown: domToMarkdown(surface), edited: true, losses: [] };

	if (!context.isDocumentEdited(surface)) {
		return { markdown: context.source, edited: false, losses: [] };
	}

	if (!isStructuredDocument(context.doc) && !surface.querySelector('.nui-blocks-main')) {
		if (!surface.querySelector('.nui-blocks-section, .nui-blocks-columns, .nui-blocks-block, .nui-blocks-var')) {
			const body = normalizeEol(domToMarkdown(surface), context.eol);
			return { markdown: withFrontmatter(context, body), edited: true, losses: [] };
		}
		const losses = [];
		const elements = context.indexElements(surface);
		const entries = collectDomEntries(surface, context);
		const parts = entries
			.map(item => serializeDomEntry(item, 'm0/s0', surface, context, elements, losses))
			.filter(Boolean);
		const body = parts.join(context.eol + context.eol);
		return { markdown: withFrontmatter(context, body), edited: true, losses };
	}

	const losses = [];
	const elements = context.indexElements(surface);
	const mains = [];

	context.doc.mains.forEach((main, mainIndex) => {
		const path = `m${mainIndex}`;
		const el = elements.get(path) || context.elementForPath(surface, path);
		if (!mainHasContent(main) && !el) {
			// The renderer does not surface an empty main, but its source bytes are still
			// authored content; keep them rather than letting an edit elsewhere erase them.
			const source = context.sourceFor(path);
			if (source && source.raw.trim()) mains.push(source.raw);
			return;
		}
		if (context.isSubtreePristine(path, surface)) {
			const source = context.sourceFor(path);
			if (source) mains.push(source.raw);
			return;
		}
		if (!el) {
			// The main never rendered or was removed wholesale; source bytes are the only
			// faithful answer, and silently dropping a main is never acceptable.
			const source = context.sourceFor(path);
			losses.push({ path, reason: 'main element is missing — kept the source bytes' });
			if (source) mains.push(source.raw);
			return;
		}
		const rendered = serializeMain(main, path, el, surface, context, elements, losses);
		if (rendered) mains.push(rendered);
	});

	const body = mains.join(context.eol + context.eol);
	return { markdown: withFrontmatter(context, body), edited: true, losses };
}

export function serializeDocument(surface, context) {
	return serializeDocumentDetailed(surface, context).markdown;
}

export { serializeDocumentDetailed };

function serializeMain(main, path, el, surface, context, elements, losses) {
	const nl = context.eol;
	const meta = readNodeMeta(el);
	const attrs = mergeAttributes(main.attrs, meta);
	const marker = Object.keys(attrs).length > 0 || context.doc.mains.length > 1 || context.hasDirective(path, 'main');
	const parts = [];
	if (marker) parts.push(`<!-- mb:main${formatAttributes(attrs)} -->`);

	const chrome = collectChrome(el);
	const sectionEls = [...el.children].filter(child => classTokens(child).has('nui-blocks-section'));
	const livePaths = new Set(sectionEls.map(secEl => secEl.getAttribute('data-mb-path')).filter(Boolean));
	const leadingUnrendered = [];
	const trailingUnrendered = [];
	const orphanedHeaders = [];
	const orphanedFooters = [];
	let seenRendered = false;

	(main.sections || []).forEach((section, index) => {
		const sectionPath = `${path}/s${index}`;
		const wasRendered = context.hasBaselineElement(sectionPath);
		if (!wasRendered) {
			const serialized = serializeUnrenderedSection(section, sectionPath, surface, context, elements, losses, chrome);
			if (serialized) (seenRendered ? trailingUnrendered : leadingUnrendered).push(serialized);
			return;
		}
		seenRendered = true;
		if (livePaths.has(sectionPath)) return;
		// A section removed by the user is not resurrected, but any repeated
		// header/footer chrome it owned that still lives on the main survives.
		(section.nodes || []).forEach((node, nodeIndex) => {
			if (!isChromeNode(node)) return;
			const nodePath = `${sectionPath}/n${nodeIndex}`;
			const chromeEl = chrome.get(nodePath) || elements.get(nodePath);
			if (!chromeEl) return;
			const out = context.isNodePristine(nodePath, surface)
				? (context.sourceFor(nodePath) || {}).raw || ''
				: serializeBlockNode(node, nodePath, chromeEl, surface, context, losses);
			if (!out) return;
			(node.attrs.repeat === 'footer' ? orphanedFooters : orphanedHeaders).push(out);
		});
	});

	const sections = [...leadingUnrendered];
	for (const secEl of sectionEls) {
		const secPath = secEl.getAttribute('data-mb-path') || null;
		const section = secPath ? context.resolve(secPath) : null;
		sections.push(serializeSection(section, secPath, surface, context, elements, losses, chrome, secEl));
	}
	sections.push(...trailingUnrendered);

	if (orphanedHeaders.length) {
		if (sections.length) sections[0] = [...orphanedHeaders, sections[0]].filter(Boolean).join(`${nl}${nl}`);
		else sections.push(orphanedHeaders.join(`${nl}${nl}`));
	}
	if (orphanedFooters.length) {
		if (sections.length) sections[sections.length - 1] = [sections[sections.length - 1], ...orphanedFooters].filter(Boolean).join(`${nl}${nl}`);
		else sections.push(orphanedFooters.join(`${nl}${nl}`));
	}

	parts.push(sections.join(`${nl}${nl}---${nl}${nl}`));
	return parts.filter(part => part !== '').join(nl);
}

function collectChrome(mainEl) {
	const map = new Map();
	if (!mainEl || typeof mainEl.querySelector !== 'function') return map;
	for (const slot of ['header', 'footer']) {
		const host = mainEl.querySelector(`.nui-blocks-chrome-${slot}`);
		if (!host) continue;
		for (const child of host.children) {
			const path = child.getAttribute('data-mb-path');
			if (path) map.set(path, child);
		}
	}
	return map;
}

function serializeUnrenderedSection(section, path, surface, context, elements, losses, chrome) {
	const source = path ? context.sourceFor(path) : null;
	const nodes = (section && section.nodes) || [];
	const changedChrome = nodes.some((node, index) => {
		if (!isChromeNode(node)) return false;
		const nodePath = `${path}/n${index}`;
		const present = chrome.has(nodePath) || elements.has(nodePath);
		return present && !context.isNodePristine(nodePath, surface);
	});
	if (!changedChrome) return source ? trimRaw(source.raw) : '';

	const parts = [];
	const attrs = mergeAttributes(section && section.attrs, null);
	if (Object.keys(attrs).length > 0 || context.hasDirective(path, 'section')) {
		parts.push(`<!-- mb:section${formatAttributes(attrs)} -->`);
	}
	nodes.forEach((node, index) => {
		const nodePath = `${path}/n${index}`;
		const chromeEl = chrome.get(nodePath) || elements.get(nodePath);
		if (isChromeNode(node) && chromeEl) {
			if (context.isNodePristine(nodePath, surface)) {
				const raw = context.sourceFor(nodePath);
				if (raw) parts.push(raw.raw);
			} else {
				parts.push(serializeBlockNode(node, nodePath, chromeEl, surface, context, losses));
			}
			return;
		}
		const raw = context.sourceFor(nodePath);
		if (raw && raw.raw) parts.push(raw.raw);
		if (!isChromeNode(node)) losses.push({ path: nodePath, reason: 'section content is missing — kept the source bytes' });
	});
	return parts.filter(Boolean).join(`${context.eol}${context.eol}`);
}

function serializeSection(section, path, surface, context, elements, losses, chrome, elementOverride = null) {
	const nl = context.eol;
	const el = elementOverride || (path ? elements.get(path) || context.elementForPath(surface, path) : null);
	if (!el) return serializeUnrenderedSection(section, path, surface, context, elements, losses, chrome);
	if (path && context.isSubtreePristine(path, surface)) {
		const source = context.sourceFor(path);
		return source ? trimRaw(source.raw) : '';
	}

	const meta = readNodeMeta(el);
	const attrs = mergeAttributes(section && section.attrs, meta);
	const before = [];
	const parts = [];

	// Chrome is lifted into the main's header/footer by the renderer, so it is not a
	// child of the section element. Keep header and footer templates on their own
	// sides of the content; moving a footer to the top would rewrite an untouched block.
	const after = [];
	((section && section.nodes) || []).forEach((node, index) => {
		if (!isChromeNode(node)) return;
		const nodePath = `${path}/n${index}`;
		const chromeEl = chrome.get(nodePath) || elements.get(nodePath);
		if (!chromeEl) return;
		const target = node.attrs.repeat === 'footer' ? after : before;
		if (context.isNodePristine(nodePath, surface)) {
			const source = context.sourceFor(nodePath);
			if (source) target.push(source.raw);
			return;
		}
		target.push(serializeBlockNode(node, nodePath, chromeEl, surface, context, losses));
	});

	if (Object.keys(attrs).length > 0 || (path && context.hasDirective(path, 'section') && !hasNodeMeta(el))) {
		parts.push(`<!-- mb:section${formatAttributes(attrs)} -->`);
	}
	for (const item of collectDomEntries(el, context)) {
		parts.push(serializeDomEntry(item, path, surface, context, elements, losses));
	}
	parts.push(...after);

	return [...before, ...parts].filter(Boolean).join(`${nl}${nl}`);
}

// DOM order is authoritative for edits. A mapped prose element opens a run that
// swallows following siblings until the next mapped element (the renderer stamps only
// the first element of an md run). Unmapped elements are loose content, or a new
// structural node when the editor marked one with data-nde-kind.
function collectDomEntries(containerEl, context) {
	const entries = [];
	let run = null;
	for (const child of [...containerEl.children]) {
		if (child.hasAttribute('data-nde-trailing')) continue;
		if (child.hasAttribute('data-nde-insertion') && isEmptyLandingParagraph(child)) continue;
		if (child.hasAttribute('data-nde-chrome')) continue;
		const path = child.getAttribute('data-mb-path');
		if (path) {
			const node = context.resolve(path);
			if (node && node.type === 'md') {
				run = { path, node, elements: [child] };
				entries.push(run);
			} else {
				run = null;
				entries.push({ path, node, elements: [child] });
			}
			continue;
		}
		if (run) {
			if (hasNodeMeta(child)) run = null;
			else { run.elements.push(child); continue; }
		}
		run = null;
		entries.push({ path: null, node: null, elements: [child], loose: true, meta: hasNodeMeta(child) ? readNodeMeta(child) : null });
	}
	return entries;
}

function hasNodeMeta(el) {
	return Boolean(el && typeof el.hasAttribute === 'function' && (
		el.hasAttribute('data-nde-kind') ||
		el.hasAttribute('data-nde-attrs') ||
		el.hasAttribute('data-nde-preset') ||
		el.hasAttribute('data-nde-weights') ||
		el.hasAttribute('data-nde-name') ||
		el.hasAttribute('data-nde-value')
	));
}

function mediaDestination(value) {
	const dest = String(value || '').trim();
	return /[\s()<>]/.test(dest) ? `<${dest}>` : dest;
}

function mediaLabel(value) {
	return String(value || '').replace(/\\/g, '\\\\').replace(/\]/g, '\\]');
}

function imageMarkdown(img) {
	const alt = mediaLabel(img.getAttribute('alt') || '');
	const dest = mediaDestination(img.getAttribute('src') || '');
	const title = img.getAttribute('title');
	return `![${alt}](${dest}${title ? ` "${String(title).replace(/"/g, '\\"')}"` : ''})`;
}

function playerMarkdown(player) {
	const media = player.tagName === 'NUI-MEDIA-PLAYER' ? player.querySelector('video,audio') : player;
	if (!media) return '';
	const dest = mediaDestination(media.getAttribute('src') || (media.querySelector('source') && media.querySelector('source').getAttribute('src')) || '');
	const label = media.getAttribute('aria-label') || 'Media';
	const poster = media.tagName === 'VIDEO' ? media.getAttribute('poster') : null;
	return poster
		? `[![${mediaLabel(label)}](${mediaDestination(poster)})](${dest})`
		: `[${mediaLabel(label)}](${dest})`;
}

// Images and players are inline media, not text runs. A placeholder survives the
// inline serializer without being escaped; restoring it afterwards also preserves
// the linked-image form when the placeholder sat inside an <a>.
function replaceMediaWithPlaceholders(container) {
	// A player playlist is authored as a flat list of media links. The runtime
	// player is an enhancement of that list, not an additional first list item.
	for (const playlist of [...container.querySelectorAll('.nui-blocks-playlist')]) {
		const figure = playlist.closest('figure');
		if (figure) {
			for (const player of [...figure.children].filter(child => child.tagName === 'NUI-MEDIA-PLAYER')) player.remove();
		}
		for (const button of [...playlist.querySelectorAll('button[data-src]')]) {
			const link = container.ownerDocument.createElement('a');
			link.setAttribute('href', button.getAttribute('data-src') || '');
			const title = button.querySelector('.nui-blocks-track-title');
			const label = title ? title.textContent : button.textContent;
			const poster = button.getAttribute('data-poster');
			if (poster) {
				const img = container.ownerDocument.createElement('img');
				img.setAttribute('src', poster);
				img.setAttribute('alt', label);
				link.appendChild(img);
			} else {
				link.textContent = label;
			}
			button.replaceWith(link);
		}
	}
	const replacements = [];
	const media = [...container.querySelectorAll('img, nui-media-player, video, audio')];
	for (const el of media) {
		if (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') {
			if (el.closest('nui-media-player')) continue;
		}
		// Players render as a direct figure child, while Markdown media needs an
		// inline host. Give that host the same paragraph shape an image plate has.
		if (el.parentElement && !['P', 'A', 'LI', 'FIGCAPTION', 'TD', 'TH'].includes(el.parentElement.tagName)) {
			const paragraph = container.ownerDocument.createElement('p');
			el.parentElement.insertBefore(paragraph, el);
			paragraph.appendChild(el);
		}
		const markdown = el.tagName === 'IMG' ? imageMarkdown(el) : playerMarkdown(el);
		const token = `NDEMEDIA${replacements.length}TOKEN`;
		replacements.push({ token, markdown });
		el.replaceWith(container.ownerDocument.createTextNode(token));
	}
	return replacements;
}

function restoreMediaPlaceholders(markdown, replacements) {
	let out = markdown;
	for (const item of replacements) out = out.split(item.token).join(item.markdown);
	return out;
}

function serializeElements(elements, context) {
	if (!elements || !elements.length) return '';
	const doc = elements[0].ownerDocument;
	if (!doc || typeof doc.createElement !== 'function') {
		throw new Error('serializeElements needs elements owned by a document');
	}
	// A single block element cannot be handed to domToMarkdown directly: that function
	// unwraps a lone list/quote/pre as inline runs (it is written for a container of
	// blocks). A detached container reproduces the editor's real serialization path
	// without touching the live surface.
	const container = doc.createElement('div');
	for (const el of elements) container.appendChild(el.cloneNode(true));
	const replacements = replaceMediaWithPlaceholders(container);
	const markdown = restoreMediaPlaceholders(domToMarkdown(container), replacements);
	return normalizeEol(markdown.trim(), context.eol);
}

function serializeDomEntry(item, containerPath, surface, context, elements, losses) {
	const el = item.elements[0];
	if (item.path) {
		const node = item.node;
		if (node && context.isNodePristine(item.path, surface)) {
			const source = context.sourceFor(item.path);
			if (source) return source.raw;
		}
		if (!node) {
			// The first layout insertion can stamp an original prose run that had no
			// parsed node (an empty/frontmatter-only source). It is new live content,
			// not a loss; metadata still selects a structural directive when present.
			if (hasNodeMeta(el)) return serializeNewNode(el, readNodeMeta(el), containerPath, context, surface, elements, losses);
			return serializeElements([el], context);
		}
		if (node.type === 'md') return serializeElements(item.elements, context);
		if (node.type === 'block') return serializeBlockNode(node, item.path, el, surface, context, losses);
		if (node.type === 'columns') return serializeColumnsNode(node, item.path, el, surface, context, elements, losses);
		if (node.type === 'var') return serializeVarNode(node, item.path, el, context);
		const source = context.sourceFor(item.path);
		losses.push({ path: item.path, reason: `unsupported node type "${node.type}" — kept the source bytes` });
		return source ? source.raw : '';
	}

	const meta = item.meta || readNodeMeta(el);
	return serializeNewNode(el, meta, containerPath, context, surface, elements, losses);
}

function serializeNewNode(el, meta, containerPath, context, surface, elements, losses) {
	if (meta.kind === 'block') return serializeNewBlock(el, meta, context);
	if (meta.kind === 'columns') return serializeColumnsNode(null, null, el, surface, context, elements, losses);
	if (meta.kind === 'var') return serializeVarNode(null, null, el, context);
	if (meta.kind === 'section' || meta.kind === 'main' || meta.kind === 'col') {
		losses.push({ path: containerPath, reason: `a new "${meta.kind}" cannot be nested here — content kept as markdown` });
	}
	return serializeElements([el], context);
}

function blockIsDomSerializable(node, el) {
	return !(node && node.attrs && node.attrs.icon);
}

function serializeBlockNode(node, path, el, surface, context, losses) {
	const nl = context.eol;
	if (!blockIsDomSerializable(node, el)) {
		const source = context.sourceFor(path);
		losses.push({ path, reason: 'block DOM is not Markdown-serialisable — kept the source bytes' });
		return source ? source.raw : '';
	}
	const meta = readNodeMeta(el);
	const attrs = mergeAttributes(node.attrs, meta);
	const body = serializeElements([el], context);
	return `<!-- mb:block${formatAttributes(attrs)} -->${nl}${body}${nl}<!-- mb:/block -->`;
}

function serializeNewBlock(el, meta, context) {
	const nl = context.eol;
	const attrs = mergeAttributes(null, meta);
	const body = serializeElements([el], context);
	return `<!-- mb:block${formatAttributes(attrs)} -->${nl}${body}${nl}<!-- mb:/block -->`;
}

function serializeColumnsNode(node, path, el, surface, context, elements, losses) {
	const nl = context.eol;
	if (path && context.isNodePristine(path, surface)) {
		const source = context.sourceFor(path);
		if (source) return source.raw;
	}
	const meta = readNodeMeta(el);
	const attrs = mergeAttributes(node && node.attrs, meta);

	const colEls = [...el.children].filter(child =>
		classTokens(child).has('nui-blocks-col') || child.getAttribute('data-nde-kind') === 'col');
	const cols = colEls.map((colEl, index) => {
		const colPath = colEl.getAttribute('data-mb-path') || (path ? `${path}/col${index}` : null);
		if (colPath && context.isNodePristine(colPath, surface)) {
			const source = context.sourceFor(colPath);
			if (source) return source.raw;
		}
		const colNode = colPath ? context.resolve(colPath) : null;
		const colMeta = readNodeMeta(colEl);
		const colAttrs = mergeAttributes(colNode && colNode.attrs, colMeta);
		const inner = collectDomEntries(colEl, context)
			.map(item => serializeDomEntry(item, colPath, surface, context, elements, losses))
			.filter(Boolean)
			.join(`${nl}${nl}`);
		return `<!-- mb:col${formatAttributes(colAttrs)} -->${inner ? nl + inner : ''}`;
	});

	return [
		`<!-- mb:columns${formatAttributes(attrs)} -->`,
		cols.join(nl),
		'<!-- mb:/columns -->'
	].filter(part => part !== '').join(nl);
}

function serializeVarNode(node, path, el, context) {
	const nl = context.eol;
	const meta = readNodeMeta(el);
	const dt = el && typeof el.querySelector === 'function' ? el.querySelector('dt') : null;
	const dd = el && typeof el.querySelector === 'function' ? el.querySelector('dd') : null;
	const name = (meta.name || (dt && dt.textContent ? dt.textContent.trim() : '') || (node && node.name) || '').trim();
	if (!name) return path ? (context.sourceFor(path) || {}).raw || '' : '';

	const fenced = node && (node.fenced === 'json' || node.fenced === 'text') ? node.fenced : null;
	if (fenced) {
		const code = el && typeof el.querySelector === 'function' ? el.querySelector('code') : null;
		const text = code && typeof code.textContent === 'string'
			? code.textContent
			: (node && typeof node.value === 'string' ? node.value : '');
		const attrs = mergeAttributes(node && node.attrs, meta);
		delete attrs.value;
		attrs.name = name;
		return `<!-- mb:var${formatAttributes(attrs)} -->${nl}\`\`\`${fenced}${nl}${text.replace(/\n$/, '')}${nl}\`\`\``;
	}

	const attrs = mergeAttributes(node && node.attrs, meta);
	attrs.name = name;
	if (meta.value === null || meta.value === undefined) {
		const domValue = dd && typeof dd.textContent === 'string' ? dd.textContent.trim() : '';
		if (domValue) attrs.value = domValue;
		else delete attrs.value;
	}
	return `<!-- mb:var${formatAttributes(attrs)} -->`;
}
