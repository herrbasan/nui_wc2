// <nui-doc-studio> — canvas-first document studio.
//
// The canvas is the document and the only place writing happens. The rail is a
// Figma-style reader of that same DOM: the outline and the inspector are
// projections of the live surface, never a second copy of the document.
// History is HTML snapshots of the surface plus the frontmatter state.

import { markdownToHtml } from '../../markdown.js';
import {
	allowsChild,
	commandAllowed,
	commandKind,
	createSourceContext,
	nearestScope,
	nearestTopBlock,
	readNodeMeta
} from './nui-doc-layout.js';
import {
	applyFormatToSelection,
	domToRuns,
	getEditableBlocks,
	querySelectionState,
	restoreSelection,
	sanitizePastedHtmlToMarkdown,
	saveSelection
} from './nui-doc-inline.js';
import {
	detectSelectionExtent,
	executeDocCommand,
	indentListItem,
	outdentListItem,
	parseSlashTrigger,
	setCodeLanguage,
	transformMultipleBlocks
} from './nui-doc-commands.js';
import {
	STUDIO_NODE_ICONS,
	applyNodeAttr,
	applyNodePreset,
	buildStudioTree,
	canMoveNode,
	classifyStudioNode,
	createMediaPlaceholder,
	deleteNode,
	describeStudioNode,
	duplicateNode,
	getObjectPath,
	insertIntoContainer,
	moveNodeInTree,
	parseStudioFrontmatter,
	readEffectiveAttrs,
	serializeStudioDocument,
	updateColumnsLayout,
	updateMediaNode,
	updateVarNode
} from './nui-doc-studio-tree.js';
import { renderInspector } from './nui-doc-studio-inspector.js';
import { STUDIO_LIBRARY, createBlockPicker } from './nui-doc-studio-picker.js';
import { diagnoseDocument } from '../../md-blocks-diagnostics.js';
import { setupTableEditor } from './nui-table-editor.js';
import { makeContextButton, makeContextSeparator } from './nui-context-toolbar.js';

const HISTORY_LIMIT = 100;
const INPUT_FLUSH_DELAY = 300;
const DROP_EDGE = 0.25;
const UNSAFE_URL = /^\s*(javascript|vbscript|data):/i;
const DRAGGABLE_SKIP = new Set(['frontmatter', 'chromeHeader', 'chromeFooter']);
const LEAF_KINDS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote']);

const PROFILES = [
	{ id: 'web', label: 'Web', icon: 'wysiwyg' },
	{ id: 'print', label: 'Print', icon: 'print' },
	{ id: 'slides', label: 'Slides', icon: 'smart_display' }
];

const INLINE_TOOLS = [
	{ cmd: 'strong', icon: 'format_bold', label: 'Bold' },
	{ cmd: 'em', icon: 'format_italic', label: 'Italic' },
	{ cmd: 'code', icon: 'code', label: 'Inline code' },
	{ cmd: 'del', icon: 'strikethrough_s', label: 'Strikethrough' },
	{ cmd: 'link', icon: 'link', label: 'Link' },
	{ sep: true },
	{ cmd: 'clear', icon: 'format_clear', label: 'Clear formatting' }
];

const TOGGLE_COMMANDS = ['strong', 'em', 'del', 'code'];

// Insert catalogue shared by the rail's Blocks tab, the outline's `+` and every
// tree row's inline `+`. The command ids are the catalogue's own, so the same id
// means the same node everywhere a document can be inserted into. The picker
// module owns the list; this is the studio's name for it.
const INSERT_ITEMS = STUDIO_LIBRARY;

// A slide is a canvas, not a stretchy box: content is laid out at a fixed logical
// size and the whole canvas is scaled to fit, so a slide keeps its proportions and
// its composition at every pane width. Same logical size the `nui-slides` deck uses.
const SLIDE_CANVAS = Object.freeze({ w: 1280, h: 720 });

// Print sheets, in millimetres, portrait. Orientation swaps them.
const PAPER_SIZES = Object.freeze({
	a3: Object.freeze({ label: 'A3', w: 297, h: 420 }),
	a4: Object.freeze({ label: 'A4', w: 210, h: 297 }),
	a5: Object.freeze({ label: 'A5', w: 148, h: 210 }),
	letter: Object.freeze({ label: 'Letter', w: 215.9, h: 279.4 }),
	legal: Object.freeze({ label: 'Legal', w: 215.9, h: 355.6 }),
	tabloid: Object.freeze({ label: 'Tabloid', w: 279.4, h: 431.8 })
});

// Room the structure gutter needs beside the surface, so a scaled-to-fit sheet never
// covers the lanes.
const PROFILE_LANE = 118;

// How far the selection ring stands off the block. The sides get more than the
// top and bottom because text starts at the block's own edge: a ring at the same
// distance all round reads as touching the first and last glyph.
const RING_PAD_X = 10;
const RING_PAD_Y = 4;

const elementKeys = new WeakMap();
let elementKeySeq = 0;

function elementKey(el) {
	let key = elementKeys.get(el);
	if (!key) {
		elementKeySeq += 1;
		key = `nds-node-${elementKeySeq}`;
		elementKeys.set(el, key);
	}
	return key;
}

function make(doc, tag, className) {
	const node = doc.createElement(tag);
	if (className) node.className = className;
	return node;
}

function icon(doc, name) {
	const glyph = doc.createElement('nui-icon');
	glyph.setAttribute('name', name);
	return glyph;
}

function isEmptyParagraph(el) {
	if (!el || el.tagName !== 'P') return false;
	if ((el.textContent || '').trim() !== '') return false;
	for (const child of el.children) {
		if (child.tagName !== 'BR') return false;
	}
	return true;
}

function directColumns(columnsEl) {
	return [...columnsEl.children].filter(child => child.classList.contains('nui-blocks-col'));
}

function setupStudio(host) {
	if (!host) throw new TypeError('setupStudio needs a host element');
	const doc = host.ownerDocument;
	const view = doc.defaultView || globalThis;
	const embedded = host.getAttribute('mode') === 'embedded';

	// ── state ───────────────────────────────────────────────────────────────

	let sourceContext = null;
	let frontmatterState = { exists: false, entries: [], raw: '', edited: false };
	let selectedTarget = null;
	let multiSelectionBlocks = [];
	let hoverElement = null;
	let profile = 'web';
	let sourceMode = false;
	let sourceBeforeEdit = '';
	let sourceEol = '\n';
	let lastSelection = null;
	let linkMode = false;
	let railTab = 'outline';
	// One context for both picker hosts: the modal behind `+` (insert mode) and
	// the modal behind `/` (slash mode). `null` means no picker is open.
	let pickerContext = null;
	let libraryDrag = null;
	let draggedItem = null;
	let pendingDrop = null;
	let history = [];
	let historyIndex = -1;
	let pendingInput = false;
	let inputTimer = null;
	let noticeTimer = null;
	let inspectorRevision = 0;
	let inspectorKey = '';
	let lastLossSignature = '';
	let destroyed = false;
	let resizeState = null;
	let settings = {
		fixedWidth: false,
		docWidth: 54,
		insertLine: !embedded,
		selectionRing: !embedded,
		structureGutter: !embedded,
		paper: 'a4',
		orientation: 'portrait',
		zoom: 'fit-width'
	};
	let surfaceScale = 1;
	let settingsSeq = 0;
	let activeGap = null;
	let ringReveal = null;
	let gapFrame = 0;
	let gapPointerEvent = null;
	let gutterBars = [];
	let gutterFrame = 0;
	let gutterDrag = null;
	// An explicit selection (outline click, breadcrumb click, canvas block click)
	// must beat a stale DOM selection: the browser keeps a caret inside the surface
	// until we invalidate it, and its `selectionchange` can otherwise fire after
	// ours and snap the selection back to the previously edited block.
	let lastExplicitSelectAt = 0;
	let suppressNextSelectionSync = false;
	const collapsedNodes = new Set();
	const treeItems = new Map();
	const elementIds = new WeakMap();
	const tableEditors = new Set();
	const listeners = [];

	function on(target, type, handler, options) {
		target.addEventListener(type, handler, options);
		listeners.push([target, type, handler, options]);
	}

	// ── DOM scaffold ────────────────────────────────────────────────────────

	host.textContent = '';
	host.dataset.ndsRail = 'closed';
	host.dataset.ndsInspector = embedded ? 'closed' : 'open';
	host.dataset.ndsProfile = profile;
	host.dataset.ndsFixedWidth = 'false';

	const topbar = make(doc, 'div', 'nds-topbar');
	const topbarLeft = make(doc, 'div', 'nds-topbar-group');
	const topbarRight = make(doc, 'div', 'nds-topbar-group');
	topbar.append(topbarLeft, topbarRight);

	function iconButton(iconName, label, onClick) {
		const wrap = doc.createElement('nui-button');
		wrap.setAttribute('size', 'small');
		wrap.setAttribute('variant', 'icon');
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'nds-icon-btn';
		button.setAttribute('aria-label', label);
		button.setAttribute('title', label);
		button.appendChild(icon(doc, iconName));
		button.addEventListener('click', onClick);
		wrap.appendChild(button);
		return { wrap, button, glyph: button.firstElementChild };
	}

	const railToggle = iconButton('layers', 'Toggle outline', () => {
		setRailOpen(host.dataset.ndsRail !== 'open');
	});
	railToggle.button.setAttribute('aria-pressed', 'false');

	const undoButton = iconButton('undo', 'Undo', () => undo());
	const redoButton = iconButton('redo', 'Redo', () => redo());
	undoButton.button.disabled = true;
	redoButton.button.disabled = true;

	const breadcrumbs = make(doc, 'nav', 'nds-breadcrumbs');
	breadcrumbs.setAttribute('aria-label', 'Object path');

	const topbarDivider = make(doc, 'span', 'nds-topbar-divider');
	topbarDivider.setAttribute('aria-hidden', 'true');

	topbarLeft.append(railToggle.wrap, undoButton.wrap, redoButton.wrap, topbarDivider, breadcrumbs);

	const profileGroup = make(doc, 'div', 'nds-seg');
	profileGroup.setAttribute('role', 'group');
	profileGroup.setAttribute('aria-label', 'View profile');
	const profileButtons = new Map();
	for (const spec of PROFILES) {
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'nds-seg-btn';
		button.dataset.profile = spec.id;
		button.setAttribute('aria-label', `${spec.label} view`);
		button.setAttribute('title', `${spec.label} view`);
		button.setAttribute('aria-pressed', spec.id === profile ? 'true' : 'false');
		button.appendChild(icon(doc, spec.icon));
		const label = doc.createElement('span');
		label.textContent = spec.label;
		button.appendChild(label);
		button.addEventListener('click', () => setProfile(spec.id));
		profileButtons.set(spec.id, button);
		profileGroup.appendChild(button);
	}

	const diagButton = iconButton('check_circle', 'Projection diagnostics', () => openDiagnosticsDialog());
	diagButton.button.classList.add('nds-diag-btn');

	// Everything about how the sheet is shown lives in one popover rather than in the bar:
	// a zoom dropdown in the bar stretched across it and pushed the other controls out.
	// Web is fluid and has nothing to configure, so the trigger is hidden there.
	const viewButton = doc.createElement('nui-button');
	viewButton.setAttribute('size', 'small');
	viewButton.setAttribute('variant', 'icon');
	viewButton.className = 'nds-view-trigger';
	const viewTrigger = doc.createElement('button');
	viewTrigger.type = 'button';
	viewTrigger.className = 'nds-icon-btn';
	viewTrigger.setAttribute('aria-label', 'View options');
	viewTrigger.setAttribute('title', 'View options');
	viewTrigger.appendChild(icon(doc, 'aspect_ratio'));
	viewButton.appendChild(viewTrigger);

	const viewPopover = doc.createElement('nui-popover');
	viewPopover.className = 'nds-view-popover';
	viewPopover.setAttribute('aria-label', 'View options');
	viewPopover.setAttribute('placement', 'bottom');

	function viewSelect(ariaLabel, entries) {
		const wrap = doc.createElement('nui-select');
		wrap.setAttribute('size', 'small');
		const select = doc.createElement('select');
		select.setAttribute('aria-label', ariaLabel);
		for (const [value, text] of entries) {
			const option = doc.createElement('option');
			option.value = value;
			option.textContent = text;
			select.appendChild(option);
		}
		wrap.appendChild(select);
		return { wrap, select };
	}

	function viewRow(label, control) {
		const row = make(doc, 'div', 'nds-view-row');
		const lab = doc.createElement('label');
		lab.className = 'nds-view-label';
		lab.textContent = label;
		row.append(lab, control);
		return row;
	}

	const zoomControl = viewSelect('Zoom', [
		['fit-width', 'Fit width'],
		['fit-height', 'Fit height'],
		['50', '50%'],
		['75', '75%'],
		['100', '100%'],
		['125', '125%'],
		['150', '150%'],
		['200', '200%']
	]);
	const paperControl = viewSelect('Paper size', Object.entries(PAPER_SIZES)
		.map(([key, size]) => [key, `${size.label} · ${size.w}×${size.h}`]));
	const orientationControl = viewSelect('Orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']]);

	viewPopover.append(
		viewRow('Zoom', zoomControl.wrap),
		viewRow('Paper size', paperControl.wrap),
		viewRow('Orientation', orientationControl.wrap)
	);

	// The popover's own controls must not reach the host, where the embedding page reads
	// them as document edits — the same leak the settings dialog stops.
	on(viewPopover, 'nui-change', event => event.stopPropagation());
	on(viewPopover, 'change', event => event.stopPropagation());

	const zoomWrap = zoomControl.wrap;
	const zoomSelect = zoomControl.select;
	const paperWrap = paperControl.wrap;
	const paperSelect = paperControl.select;
	const orientationWrap = orientationControl.wrap;
	const orientationSelect = orientationControl.select;

	const sourceToggle = iconButton('code', 'Edit Markdown source', () => setSourceMode(!sourceMode));
	sourceToggle.button.setAttribute('aria-pressed', 'false');

	const topbarDivider2 = make(doc, 'span', 'nds-topbar-divider');
	topbarDivider2.setAttribute('aria-hidden', 'true');

	const topbarDivider3 = make(doc, 'span', 'nds-topbar-divider');
	topbarDivider3.setAttribute('aria-hidden', 'true');

	// The gear belongs to the settings dialog; the inspector wears `tune`
	// (sliders = adjusting object properties), matching its pane header.
	const settingsButton = iconButton('settings', 'Studio settings', () => openSettingsDialog());
	const inspectorToggle = iconButton('tune', 'Toggle inspector', () => {
		setInspectorOpen(host.dataset.ndsInspector !== 'open');
	});
	inspectorToggle.button.setAttribute('aria-pressed', 'true');

	topbarRight.append(profileGroup, viewButton, viewPopover, diagButton.wrap, topbarDivider2, sourceToggle.wrap, inspectorToggle.wrap, topbarDivider3, settingsButton.wrap);

	const workspace = make(doc, 'div', 'nds-workspace');

	const rail = make(doc, 'aside', 'nds-rail');
	rail.setAttribute('aria-label', 'Document structure');

	const railTabs = make(doc, 'div', 'nds-rail-tabs');
	railTabs.setAttribute('role', 'tablist');
	railTabs.setAttribute('aria-label', 'Rail views');
	const railTabButtons = new Map();
	for (const spec of [
		{ id: 'outline', label: 'Outline', icon: 'layers' },
		{ id: 'blocks', label: 'Blocks', icon: 'extension' }
	]) {
		const tab = doc.createElement('button');
		tab.type = 'button';
		tab.className = 'nds-rail-tab';
		tab.dataset.ndsTab = spec.id;
		tab.setAttribute('role', 'tab');
		tab.setAttribute('aria-selected', spec.id === railTab ? 'true' : 'false');
		tab.tabIndex = spec.id === railTab ? 0 : -1;
		tab.append(icon(doc, spec.icon), make(doc, 'span'));
		tab.lastChild.textContent = spec.label;
		railTabs.appendChild(tab);
		railTabButtons.set(spec.id, tab);
	}
	const railAdd = doc.createElement('button');
	railAdd.type = 'button';
	railAdd.className = 'nds-rail-add';
	railAdd.setAttribute('aria-label', 'Insert block');
	railAdd.setAttribute('title', 'Insert block');
	railAdd.appendChild(icon(doc, 'add'));
	railTabs.appendChild(railAdd);

	const outline = make(doc, 'section', 'nds-outline nds-tab-panel');
	outline.setAttribute('role', 'tabpanel');
	outline.dataset.ndsPanel = 'outline';
	outline.hidden = railTab !== 'outline';

	const treeList = make(doc, 'div', 'nds-tree-list');
	treeList.setAttribute('role', 'tree');
	treeList.setAttribute('aria-label', 'Document outline');

	outline.appendChild(treeList);

	const library = make(doc, 'section', 'nds-library nds-tab-panel');
	library.setAttribute('role', 'tabpanel');
	library.dataset.ndsPanel = 'blocks';
	library.hidden = railTab !== 'blocks';

	const railPicker = createBlockPicker({
		doc,
		items: STUDIO_LIBRARY,
		draggable: true,
		placeholder: 'Search blocks',
		label: 'Block library',
		onPick: command => insertFromLibrary(command),
		onDragStart: (command, event) => beginLibraryDrag(command, event),
		onDragEnd: () => endLibraryDrag()
	});
	library.appendChild(railPicker.element);

	const inspectorRail = make(doc, 'div', 'nds-inspector-rail');
	const inspector = make(doc, 'div', 'nds-inspector');
	const inspectorHeader = make(doc, 'div', 'nds-pane-header nds-inspector-header');
	const inspectorTitle = make(doc, 'span', 'nds-pane-title');
	const inspectorTitleIcon = icon(doc, 'tune');
	const inspectorTitleLabel = make(doc, 'span');
	inspectorTitleLabel.textContent = 'Properties';
	inspectorTitle.append(inspectorTitleIcon, inspectorTitleLabel);
	inspectorHeader.append(inspectorTitle);
	const inspectorBody = make(doc, 'div', 'nds-inspector-body');

	inspector.append(inspectorHeader, inspectorBody);
	inspectorRail.append(inspector);
	rail.append(railTabs, outline, library);

	// ── floating properties panel ───────────────────────────────────────────
	//
	// The inspector rail is a column of the studio's own layout, so a host that
	// embeds the studio inside another surface (a Canvas Box) has nowhere to put
	// it: the rail is display:none there, and the properties a media block
	// carries — source, alt, caption, style preset — become unreachable.
	//
	// This panel is the SAME inspector, rendered into a top-layer popover: the
	// render path, the callbacks and the styling are the rail's, so there is one
	// implementation of "edit this block's properties", not two.
	//
	// It anchors to the SELECTED BLOCK, not to the control that opened it: a
	// panel that describes a block and covers that block is a panel the user
	// cannot read. The anchor is a real <button> parked over the block, so
	// nui-popover accepts it as an invoker and the platform keeps the focus
	// return and Escape behaviour it owns.

	let propsPanel = null;
	let propsBody = null;
	let propsAnchorButton = null;

	const propsHeader = make(doc, 'div', 'nds-pane-header nds-inspector-header');
	const propsTitle = make(doc, 'span', 'nds-pane-title');
	const propsTitleIcon = icon(doc, 'tune');
	const propsTitleLabel = make(doc, 'span');
	propsTitleLabel.textContent = 'Properties';
	propsTitle.append(propsTitleIcon, propsTitleLabel);
	propsHeader.append(propsTitle);

	const canvasWrap = make(doc, 'div', 'nds-canvas-wrap');
	const overlayHost = make(doc, 'div', 'nds-overlay-host');
	const surface = make(doc, 'div', 'nds-surface');
	surface.setAttribute('contenteditable', 'true');
	surface.setAttribute('role', 'textbox');
	surface.setAttribute('aria-multiline', 'true');
	surface.setAttribute('spellcheck', 'true');
	surface.setAttribute('aria-label', 'Document');
	overlayHost.appendChild(surface);
	// Selection and hover rings live beside the surface, not on its nodes — see paintRings().
	const rings = make(doc, 'div', 'nds-rings');
	rings.setAttribute('data-nde-chrome', '');
	rings.setAttribute('aria-hidden', 'true');
	rings.style.setProperty('--nds-ring-pad-x', `${RING_PAD_X}px`);
	rings.style.setProperty('--nds-ring-pad-y', `${RING_PAD_Y}px`);
	overlayHost.appendChild(rings);
	const ringNodes = [];
	// Repaints the rings when a ringed element changes size. Declared here because
	// paintRings reads it and setup calls paintRings before the end of this function.
	const ringObserver = typeof view.ResizeObserver === 'function'
		? new view.ResizeObserver(() => { if (!destroyed) paintRings(); })
		: null;
	let ringObserved = [];
	canvasWrap.appendChild(overlayHost);

	const gapLine = make(doc, 'div', 'nds-gap-line');
	gapLine.setAttribute('data-nde-chrome', '');
	gapLine.hidden = true;
	gapLine.append(make(doc, 'span', 'nds-gap-rule'), make(doc, 'span', 'nds-gap-rule'));
	gapLine.firstChild.setAttribute('aria-hidden', 'true');
	gapLine.lastChild.setAttribute('aria-hidden', 'true');
	const gapButton = doc.createElement('button');
	gapButton.type = 'button';
	gapButton.className = 'nds-gap-btn';
	gapButton.setAttribute('aria-label', 'Insert block here');
	gapButton.setAttribute('title', 'Insert block');
	gapButton.appendChild(icon(doc, 'add_circle'));
	gapLine.insertBefore(gapButton, gapLine.lastChild);
	overlayHost.appendChild(gapLine);

	// Bars live in the overlay host, which wraps the surface: they scroll with the
	// document instead of being repositioned on every scroll frame. `data-nde-chrome`
	// keeps them out of snapshots and serialization.
	const gutter = make(doc, 'div', 'nds-gutter');
	gutter.setAttribute('data-nde-chrome', '');
	gutter.setAttribute('aria-label', 'Document structure gutter');
	gutter.hidden = true;

	const gutterTip = make(doc, 'div', 'nds-gutter-tip');
	gutterTip.setAttribute('data-nde-chrome', '');
	gutterTip.setAttribute('role', 'tooltip');
	gutterTip.hidden = true;

	const dropIndicator = make(doc, 'div', 'nds-drop-indicator');
	dropIndicator.setAttribute('data-nde-chrome', '');
	dropIndicator.setAttribute('aria-hidden', 'true');
	dropIndicator.hidden = true;

	overlayHost.append(gutter, gutterTip, dropIndicator);

	const notice = make(doc, 'div', 'nds-notice');
	notice.hidden = true;
	notice.setAttribute('role', 'status');

	const sourceEditor = make(doc, 'textarea', 'nds-source-editor');
	sourceEditor.spellcheck = false;
	sourceEditor.setAttribute('aria-label', 'Markdown source');
	sourceEditor.hidden = true;
	canvasWrap.appendChild(sourceEditor);

	// ── media placeholder ──────────────────────────────────────────────────
	//
	// A media block is inserted empty, so it shows a placeholder with the two ways to
	// fill it. The library is a host hook, exactly as `nui-blocks-editor` defines it:
	// `studio.openMediaLibrary = async ({ multiple, filterType }) => [{ src, label }]`.
	// Nothing is persisted by the studio — the src is written verbatim into the markdown.

	function fillMediaPlaceholder(placeholder, { src, alt, local = false }) {
		const figure = placeholder.closest('figure');
		const plate = placeholder.parentElement;
		if (!figure || !plate || !src) return;
		const img = doc.createElement('img');
		img.setAttribute('src', src);
		img.setAttribute('alt', alt || '');
		img.setAttribute('loading', 'lazy');
		placeholder.remove();
		plate.appendChild(img);
		flushInput();
		enhanceTables();
		ensureTrailingSpace();
		pushHistory();
		selectNode({ element: figure });
		paintSelection();
		emitChange('insert');
		if (local) showNotice('An uploaded image is session-only — its path will not survive a reload.');
	}

	function pickMediaFromDisk(placeholder) {
		const input = doc.createElement('input');
		input.type = 'file';
		input.accept = 'image/*';
		input.addEventListener('change', () => {
			const file = input.files && input.files[0];
			if (!file) return;
			if (embedded) {
				const reader = new FileReader();
				reader.addEventListener('load', () => {
					fillMediaPlaceholder(placeholder, { src: String(reader.result || ''), alt: file.name, local: true });
				});
				reader.readAsDataURL(file);
				return;
			}
			fillMediaPlaceholder(placeholder, { src: URL.createObjectURL(file), alt: file.name, local: true });
		});
		input.click();
	}

	// The library is a host hook, so the button is only rendered when the hook
	// exists. The guard below is the invariant, not a fallback: without the hook
	// there is no button and no call.
	function pickMediaFromLibrary(placeholder) {
		if (typeof host.openMediaLibrary !== 'function') {
			throw new Error('pickMediaFromLibrary needs a host.openMediaLibrary hook');
		}
		Promise.resolve(host.openMediaLibrary({ multiple: false, filterType: 'image', title: 'Choose Image' }))
			.then(entries => {
				const entry = Array.isArray(entries) ? entries[0] : null;
				if (entry && entry.src) fillMediaPlaceholder(placeholder, { src: entry.src, alt: entry.label || '' });
			})
			.catch(error => showNotice(`The media library failed: ${error && error.message ? error.message : error}`));
	}

	// The URL field is the path that always works, so its failures are reported IN the
	// placeholder: the studio's notice is a page-level toast, and in embedded mode it
	// is hidden — a message nobody can see is a message nobody gets.
	function mediaPlaceholderError(placeholder, message) {
		const error = placeholder.querySelector('.nds-media-empty-error');
		if (!error) return;
		error.textContent = message;
		error.hidden = false;
	}

	// A stale error must not outlive the input that caused it: the message names the
	// text that was rejected, so typing a new one clears it.
	function clearMediaPlaceholderError(placeholder) {
		const error = placeholder.querySelector('.nds-media-empty-error');
		if (!error || error.hidden) return;
		error.textContent = '';
		error.hidden = true;
	}

	function applyMediaUrl(placeholder) {
		const input = placeholder.querySelector('.nds-media-empty-url-input');
		const value = input ? input.value.trim() : '';
		if (!value) {
			mediaPlaceholderError(placeholder, 'Enter an image URL first.');
			return;
		}
		// A pasted address is an ABSOLUTE URL. Resolving it against the page would
		// turn "not a url" into a link to this very page -- a broken image that looks
		// like a success.
		let url;
		try {
			url = new URL(value);
		} catch {
			mediaPlaceholderError(placeholder, `Not an absolute URL: ${value}`);
			return;
		}
		if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'data:') {
			mediaPlaceholderError(placeholder, `Unsupported URL scheme: ${url.protocol.replace(':', '')}`);
			return;
		}
		fillMediaPlaceholder(placeholder, { src: url.href, alt: '' });
	}

	// A media block can arrive with an image that has no source — a document authored
	// with `![alt]()`, or one inserted before this placeholder existed. Those become
	// placeholders too, so the block is never a broken image.
	function ensureMediaPlaceholders() {
		const hasLibrary = typeof host.openMediaLibrary === 'function';
		for (const img of [...surface.querySelectorAll('figure.nui-blocks-media img')]) {
			const src = img.getAttribute('src');
			if (src && src.trim()) continue;
			const placeholder = createMediaPlaceholder(doc, { hasLibrary });
			img.replaceWith(placeholder);
		}
	}

	on(surface, 'click', event => {
		const button = event.target && event.target.closest && event.target.closest('[data-nds-media-action]');
		if (!button || !surface.contains(button)) return;
		const placeholder = button.closest('.nds-media-empty');
		if (!placeholder) return;
		event.preventDefault();
		event.stopPropagation();
		const action = button.getAttribute('data-nds-media-action');
		if (action === 'upload') pickMediaFromDisk(placeholder);
		else if (action === 'url') applyMediaUrl(placeholder);
		else pickMediaFromLibrary(placeholder);
	});

	// Enter in the URL field applies it, so the field behaves like a one-line form.
	on(surface, 'keydown', event => {
		const input = event.target && event.target.closest && event.target.closest('.nds-media-empty-url-input');
		if (!input || !surface.contains(input)) return;
		if (event.key !== 'Enter') return;
		event.preventDefault();
		event.stopPropagation();
		const placeholder = input.closest('.nds-media-empty');
		if (placeholder) applyMediaUrl(placeholder);
	});

	// Typing clears the rejection message: it names the text that was refused.
	// The event is stopped IMMEDIATELY: the field lives inside the surface, and the
	// surface's own input handler would mark the DOCUMENT dirty for a keystroke in
	// chrome that never reaches the markdown. This listener is registered before the
	// surface's, so stopping here keeps the document's handlers from running.
	on(surface, 'input', event => {
		const input = event.target && event.target.closest && event.target.closest('.nds-media-empty-url-input');
		if (!input || !surface.contains(input)) return;
		event.stopImmediatePropagation();
		const placeholder = input.closest('.nds-media-empty');
		if (placeholder) clearMediaPlaceholderError(placeholder);
	});

	// ── settings dialog ─────────────────────────────────────────────────────
	// An nui-dialog in page mode: the component builds the header (title +
	// close), the scrollable main and the footer buttons from `data-buttons`,
	// and supplies showModal/close. Reset lives in the body because footer
	// buttons close the dialog, and applying defaults should not.

	const settingsDialogEl = doc.createElement('nui-dialog');
	settingsDialogEl.setAttribute('mode', 'page');
	settingsDialogEl.setAttribute('title', 'Studio settings');
	settingsDialogEl.className = 'nds-settings';
	settingsDialogEl.setAttribute('data-buttons', JSON.stringify([
		{ id: 'done', label: 'Done', type: 'primary', value: 'done' }
	]));

	const settingsBody = make(doc, 'div', 'nds-settings-body');

	function settingsSwitch(label, key) {
		const row = make(doc, 'div', 'nds-settings-row');
		const wrap = doc.createElement('nui-checkbox');
		wrap.setAttribute('variant', 'switch');
		const input = doc.createElement('input');
		input.type = 'checkbox';
		input.id = `nds-${key}-${++settingsSeq}`;
		const lab = doc.createElement('label');
		lab.setAttribute('for', input.id);
		lab.textContent = label;
		wrap.append(input, lab);
		row.appendChild(wrap);
		on(input, 'change', () => {
			settings[key] = input.checked;
			applySettings();
			syncSettingsControls();
		});
		return { row, input };
	}

	const fixedRow = make(doc, 'div', 'nds-settings-row');
	const fixedSwitch = doc.createElement('nui-checkbox');
	fixedSwitch.setAttribute('variant', 'switch');
	const fixedInput = doc.createElement('input');
	fixedInput.type = 'checkbox';
	fixedInput.id = `nds-fixed-width-${++settingsSeq}`;
	const fixedLabel = doc.createElement('label');
	fixedLabel.setAttribute('for', fixedInput.id);
	fixedLabel.textContent = 'Fixed document width';
	fixedSwitch.append(fixedInput, fixedLabel);
	fixedRow.appendChild(fixedSwitch);

	const fixedNote = make(doc, 'p', 'nds-settings-note');
	fixedNote.textContent = 'Keep the authored layout at an exact measure. Content wider than the desk scrolls horizontally instead of stacking columns.';

	const widthRow = make(doc, 'div', 'nds-settings-field');
	const widthLabel = make(doc, 'label', 'nds-settings-label');
	widthLabel.textContent = 'Document width';
	const widthWrap = doc.createElement('nui-input');
	widthWrap.setAttribute('size', 'small');
	const widthInput = doc.createElement('input');
	widthInput.type = 'number';
	widthInput.min = '24';
	widthInput.max = '160';
	widthInput.step = '1';
	widthInput.setAttribute('aria-label', 'Document width in rem');
	widthWrap.appendChild(widthInput);
	const widthUnit = make(doc, 'span', 'nds-settings-unit');
	widthUnit.textContent = 'rem';
	widthRow.append(widthLabel, widthWrap, widthUnit);

	const resetRow = make(doc, 'div', 'nds-settings-row');
	const resetButton = doc.createElement('nui-button');
	resetButton.setAttribute('size', 'small');
	resetButton.setAttribute('variant', 'ghost');
	const resetInner = doc.createElement('button');
	resetInner.type = 'button';
	resetInner.textContent = 'Reset to defaults';
	resetButton.appendChild(resetInner);
	resetRow.appendChild(resetButton);

	// The three canvas aids are what the eye has to parse while writing. Each one
	// can go, and the document stays fully editable without it: the Object Path +
	// and the slash menu both insert at the selection.
	const aidsHeading = make(doc, 'p', 'nds-settings-heading');
	aidsHeading.textContent = 'Canvas aids';

	const insertLineSwitch = settingsSwitch('Hover insert line', 'insertLine');
	const insertLineNote = make(doc, 'p', 'nds-settings-note');
	insertLineNote.textContent = 'The + that appears under the block you point at. Off, the Object Path + and the slash menu still insert.';

	const ringSwitch = settingsSwitch('Selection border', 'selectionRing');
	const ringNote = make(doc, 'p', 'nds-settings-note');
	ringNote.textContent = 'The grey ring around the selected object. Off, the Object Path and the inspector still name it.';

	const gutterSwitch = settingsSwitch('Structure bars', 'structureGutter');
	const gutterNote = make(doc, 'p', 'nds-settings-note');
	gutterNote.textContent = 'The colour-coded lanes beside the canvas. Off, the outline tree still carries the structure.';

	const printHeading = make(doc, 'p', 'nds-settings-heading');
	printHeading.textContent = 'Print';

	const printNote = make(doc, 'p', 'nds-settings-note');
	printNote.textContent = 'Paper size and orientation live in the View options popover beside the profile switcher — next to the zoom they belong to.';

	settingsBody.append(
		fixedRow, fixedNote, widthRow,
		aidsHeading, insertLineSwitch.row, insertLineNote, ringSwitch.row, ringNote, gutterSwitch.row, gutterNote,
		printHeading, printNote,
		resetRow
	);
	settingsDialogEl.appendChild(settingsBody);
	host.appendChild(settingsDialogEl);

	// The dialog's inner NUI components (checkbox, input) dispatch their own
	// bubbling `nui-change` events. Left alone they reach the host, where the
	// embedding page reads them as document edits. The library's own tag input
	// stops this exact leak at the component boundary (nui.js #3639).
	on(settingsDialogEl, 'nui-change', event => event.stopPropagation());
	on(settingsDialogEl, 'change', event => event.stopPropagation());
	on(settingsDialogEl, 'input', event => event.stopPropagation());

	// ── block picker dialog ─────────────────────────────────────────────────
	// The same picker the rail docks, wrapped in a modal: `+` (outline, tree row,
	// canvas gap) and `/` both land here. `content-scroll="false"` hands scrolling
	// to the picker body, which owns its own search field and grid.

	const pickerDialog = doc.createElement('nui-dialog');
	pickerDialog.setAttribute('mode', 'page');
	pickerDialog.setAttribute('content-scroll', 'false');
	pickerDialog.setAttribute('title', 'Insert block');
	pickerDialog.className = 'nds-picker-dialog';

	const modalPicker = createBlockPicker({
		doc,
		items: [],
		draggable: false,
		placeholder: 'Search blocks',
		label: 'Insert block',
		onPick: command => commitPicker(command)
	});
	pickerDialog.appendChild(modalPicker.element);
	host.appendChild(pickerDialog);

	on(pickerDialog, 'nui-change', event => event.stopPropagation());
	on(pickerDialog, 'change', event => event.stopPropagation());
	on(pickerDialog, 'input', event => event.stopPropagation());
	on(pickerDialog, 'nui-dialog-close', () => closePicker({ restoreCaret: true }));

	let syncingControls = false;

	// `nui-select` renders its own control, so writing the inner `select.value` leaves the
	// visible button stale. setValue() updates both — and emits, hence the guard: a
	// programmatic sync must not be read back as a user choice.
	function setSelectValue(wrap, select, value) {
		if (typeof wrap.setValue === 'function') wrap.setValue(value);
		else select.value = value;
	}

	function syncSettingsControls() {
		syncingControls = true;
		try {
			fixedInput.checked = settings.fixedWidth;
			widthInput.value = String(settings.docWidth);
			widthWrap.classList.toggle('is-disabled', !settings.fixedWidth);
			widthInput.disabled = !settings.fixedWidth;
			widthLabel.classList.toggle('is-disabled', !settings.fixedWidth);
			insertLineSwitch.input.checked = settings.insertLine;
			ringSwitch.input.checked = settings.selectionRing;
			gutterSwitch.input.checked = settings.structureGutter;
			setSelectValue(paperWrap, paperSelect, settings.paper);
			setSelectValue(orientationWrap, orientationSelect, settings.orientation);
			setSelectValue(zoomWrap, zoomSelect, String(settings.zoom));
		} finally {
			syncingControls = false;
		}
	}

	function paperBox() {
		const size = PAPER_SIZES[settings.paper];
		const landscape = settings.orientation === 'landscape';
		return landscape ? { w: size.h, h: size.w } : { w: size.w, h: size.h };
	}

	// The logical width the current profile lays out at, in CSS px. 0 means the
	// profile is fluid and must not be scaled.
	function logicalWidth() {
		if (profile === 'slides') return SLIDE_CANVAS.w;
		if (profile === 'print') return (paperBox().w * 96) / 25.4;
		return 0;
	}

	// The logical height one page or one slide occupies, in CSS px. 0 for a fluid profile.
	function logicalHeight() {
		if (profile === 'slides') return SLIDE_CANVAS.h;
		if (profile === 'print') return (paperBox().h * 96) / 25.4;
		return 0;
	}

	// A fixed-size profile lays out at its true size and is scaled to fit the canvas —
	// down or up, because "fit" means fill the viewport. `zoom` (not `transform`) because
	// it shrinks the layout box too, so the canvas never scrolls sideways.
	// `getBoundingClientRect` reports the scaled rect while `getComputedStyle` still
	// reports unscaled lengths, hence `cssPx`.
	function applySurfaceScale() {
		const logicalW = logicalWidth();
		const logicalH = logicalHeight();
		if (!logicalW) {
			surfaceScale = 1;
			surface.style.removeProperty('zoom');
			surface.style.removeProperty('margin-left');
			surface.style.removeProperty('margin-right');
			return;
		}
		const wrapRect = canvasWrap.getBoundingClientRect();
		let left = wrapRect.left;
		let right = wrapRect.right;
		// A rail can be a drawer laid OVER the canvas rather than beside it, so the free
		// region is the wrap minus whatever the rails actually cover.
		for (const pane of [rail, inspectorRail]) {
			const rect = pane.getBoundingClientRect();
			if (!rect.width) continue;
			if (rect.right <= wrapRect.left || rect.left >= wrapRect.right) continue;
			if (rect.left <= wrapRect.left + 1) left = Math.max(left, rect.right);
			else if (rect.right >= wrapRect.right - 1) right = Math.min(right, rect.left);
		}
		const room = Math.max(160, right - left - PROFILE_LANE - 24);
		const roomH = Math.max(120, canvasWrap.clientHeight - 32);
		let scale;
		if (settings.zoom === 'fit-width') scale = room / logicalW;
		else if (settings.zoom === 'fit-height') scale = roomH / logicalH;
		else scale = settings.zoom / 100;
		surfaceScale = Math.min(3, Math.max(0.1, scale));
		surface.style.setProperty('zoom', String(surfaceScale));
		// Centre the sheet in the free region. The offset is taken in the wrap's own content
		// space, NOT against the overlay host's rect: the host moves with the scroll, so a
		// host-relative margin would be rewritten on every scroll event and the sheet would
		// fight the scrollbar. Margins are written in the surface's unzoomed space, so the
		// visual offsets are divided by the scale.
		const wrapPad = parseFloat(view.getComputedStyle(canvasWrap).paddingLeft) || 0;
		const visual = logicalW * surfaceScale;
		const marginLeft = (left - wrapRect.left - wrapPad) + PROFILE_LANE + Math.max(0, (room - visual) / 2);
		surface.style.setProperty('margin-left', `${marginLeft / surfaceScale}px`);
		surface.style.setProperty('margin-right', '0px');
	}

	// A length read from computed style, expressed in the surface's scaled space so it
	// can be mixed with `getBoundingClientRect` values.
	function cssPx(el, prop) {
		return (parseFloat(view.getComputedStyle(el)[prop]) || 0) * surfaceScale;
	}

	function applySettings() {
		host.dataset.ndsFixedWidth = String(settings.fixedWidth);
		host.dataset.ndsInsertLine = String(settings.insertLine);
		host.dataset.ndsSelectionRing = String(settings.selectionRing);
		host.dataset.ndsStructureGutter = String(settings.structureGutter);
		host.dataset.ndsOrientation = settings.orientation;
		const paper = paperBox();
		host.style.setProperty('--nds-paper-w', `${paper.w}mm`);
		host.style.setProperty('--nds-paper-h', `${paper.h}mm`);
		host.style.setProperty('--nds-slide-w', `${SLIDE_CANVAS.w}px`);
		host.style.setProperty('--nds-slide-h', `${SLIDE_CANVAS.h}px`);
		if (settings.fixedWidth) host.style.setProperty('--nds-doc-width', `${settings.docWidth}rem`);
		else host.style.removeProperty('--nds-doc-width');
		if (!settings.insertLine) hideGapLine();
		applySurfaceScale();
		paintRings();
		scheduleGutterRefresh();
		// The zoom control lives in the top bar, not in the dialog, so it goes stale the
		// moment settings change through the API.
		syncSettingsControls();
		host.dispatchEvent(new CustomEvent('nui-doc-settings', { detail: { ...settings }, bubbles: true }));
	}

	function openSettingsDialog() {
		syncSettingsControls();
		settingsDialogEl.showModal();
	}

	const diagDialogEl = doc.createElement('nui-dialog');
	diagDialogEl.setAttribute('mode', 'page');
	diagDialogEl.setAttribute('title', 'Projection diagnostics');
	diagDialogEl.className = 'nds-diag-dialog';
	diagDialogEl.setAttribute('data-buttons', JSON.stringify([
		{ id: 'close', label: 'Close', type: 'primary' }
	]));
	const diagBody = make(doc, 'div', 'nds-diag-body');
	diagDialogEl.appendChild(diagBody);
	host.appendChild(diagDialogEl);

	function diagnose(targetProfile = profile) {
		return diagnoseDocument(serialize(), { profile: targetProfile });
	}

	function refreshDiagnosticsBadge() {
		const report = diagnose(profile);
		const issues = report.summary.errors + report.summary.warnings;
		const glyph = diagButton.button.querySelector('nui-icon');
		if (glyph) glyph.setAttribute('name', issues > 0 ? 'warning' : 'check_circle');
		const label = issues > 0
			? `Projection diagnostics (${issues} ${issues === 1 ? 'issue' : 'issues'} on ${profile})`
			: `Projection diagnostics (clean on ${profile})`;
		diagButton.button.setAttribute('aria-label', label);
		diagButton.button.setAttribute('title', label);
		diagButton.button.dataset.ndsDiagCount = String(issues);
		diagButton.button.classList.toggle('is-warn', issues > 0);
	}

	function openDiagnosticsDialog() {
		const report = diagnose(profile);
		diagBody.textContent = '';
		const summary = make(doc, 'p', 'nds-diag-summary');
		summary.textContent = `${profile.toUpperCase()} projection — ${report.summary.errors} errors, ${report.summary.warnings} warnings, ${report.summary.info} notes.`;
		diagBody.appendChild(summary);
		if (!report.items.length) {
			const ok = make(doc, 'p', 'nds-diag-empty');
			ok.textContent = 'No issues found for this projection target.';
			diagBody.appendChild(ok);
		} else {
			const list = make(doc, 'ul', 'nds-diag-list');
			for (const item of report.items) {
				const li = make(doc, 'li', `nds-diag-item is-${item.severity}`);
				const btn = make(doc, 'button', 'nds-diag-row');
				btn.type = 'button';
				const badge = make(doc, 'span', 'nds-diag-badge');
				badge.textContent = item.code;
				const msg = make(doc, 'span', 'nds-diag-msg');
				msg.textContent = item.message;
				btn.append(badge, msg);
				btn.addEventListener('click', () => {
					const target = (item.id && surface.querySelector(`[id="${CSS.escape(item.id)}"]`))
						|| (item.path && surface.querySelector(`[data-mb-path="${CSS.escape(item.path)}"]`));
					if (target) {
						diagDialogEl.close();
						selectNode({ element: target });
						target.scrollIntoView({ block: 'center', behavior: 'smooth' });
					}
				});
				li.appendChild(btn);
				list.appendChild(li);
			}
			diagBody.appendChild(list);
		}
		diagDialogEl.showModal();
	}

	on(fixedInput, 'change', () => {
		settings.fixedWidth = fixedInput.checked;
		applySettings();
		syncSettingsControls();
	});

	on(widthInput, 'change', () => {
		const parsed = Number.parseFloat(widthInput.value);
		if (Number.isNaN(parsed)) {
			widthInput.value = String(settings.docWidth);
			return;
		}
		settings.docWidth = Math.min(160, Math.max(24, parsed));
		widthInput.value = String(settings.docWidth);
		applySettings();
	});

	on(paperSelect, 'change', () => {
		if (syncingControls) return;
		settings.paper = paperSelect.value;
		applySettings();
	});

	on(orientationSelect, 'change', () => {
		if (syncingControls) return;
		settings.orientation = orientationSelect.value;
		applySettings();
	});

	on(zoomSelect, 'change', () => {
		if (syncingControls) return;
		settings.zoom = zoomSelect.value === 'fit-width' || zoomSelect.value === 'fit-height'
			? zoomSelect.value
			: Number(zoomSelect.value);
		applySettings();
	});

	// The zoom control sits in the top bar, outside the settings dialog, so its own
	// `nui-change` would otherwise reach the host and read as a document edit.
	on(zoomWrap, 'nui-change', event => event.stopPropagation());
	on(zoomWrap, 'change', event => event.stopPropagation());

	on(resetInner, 'click', () => {
		settings = {
			fixedWidth: false,
			docWidth: 54,
			insertLine: true,
			selectionRing: true,
			structureGutter: true,
			paper: 'a4',
			orientation: 'portrait',
			zoom: 'fit-width'
		};
		applySettings();
	});

	function makeSplitter(which, label) {
		const el = make(doc, 'div', 'nds-splitter');
		el.dataset.ndsResize = which;
		el.setAttribute('role', 'separator');
		el.setAttribute('aria-orientation', 'vertical');
		el.setAttribute('aria-label', label);
		el.setAttribute('title', label);
		el.tabIndex = 0;
		return el;
	}

	const railSplitter = makeSplitter('rail', 'Resize outline panel');
	const inspectorSplitter = makeSplitter('inspector', 'Resize inspector panel');

	workspace.append(rail, railSplitter, canvasWrap, inspectorSplitter, inspectorRail, notice);
	host.append(topbar, workspace);

	// ── floating chrome ─────────────────────────────────────────────────────

	const toolbar = doc.createElement('nui-context-toolbar');
	toolbar.className = 'nds-inline-bar';
	toolbar.setAttribute('aria-label', 'Text formatting');
	const toolbarButtons = new Map();
	for (const spec of INLINE_TOOLS) {
		if (spec.sep) {
			const separator = makeContextSeparator(doc);
			toolbarButtons.set('sep', separator);
			toolbar.appendChild(separator);
			continue;
		}
		const button = makeContextButton(doc, {
			icon: spec.icon,
			label: spec.label,
			pressed: false,
			attrs: { 'data-cmd': spec.cmd }
		});
		toolbarButtons.set(spec.cmd, button);
		toolbar.appendChild(button);
	}

	const linkBar = make(doc, 'div', 'nds-link-bar');
	linkBar.style.display = 'none';
	const linkInputWrap = doc.createElement('nui-input');
	linkInputWrap.setAttribute('size', 'small');
	const linkInput = doc.createElement('input');
	linkInput.type = 'text';
	linkInput.placeholder = 'https://…';
	linkInput.setAttribute('aria-label', 'Link URL');
	linkInputWrap.appendChild(linkInput);
	const linkApply = makeContextButton(doc, { text: 'Apply', label: 'Apply link', attrs: { 'data-link-action': 'apply' } });
	const linkCancel = makeContextButton(doc, { text: 'Cancel', label: 'Cancel link', attrs: { 'data-link-action': 'cancel' } });
	linkBar.append(linkInputWrap, linkApply, linkCancel);
	toolbar.appendChild(linkBar);
	canvasWrap.appendChild(toolbar);

	// ── small helpers ───────────────────────────────────────────────────────

	function clearHoverTarget() {
		if (hoverElement) hoverElement.removeAttribute('data-nde-hover-target');
		hoverElement = null;
		paintRings();
	}

	function setHoverTarget(element) {
		if (hoverElement === element) return;
		clearHoverTarget();
		if (!element || !surface.contains(element)) return;
		element.setAttribute('data-nde-hover-target', '');
		hoverElement = element;
		paintRings();
	}

	function selectedElements() {
		if (multiSelectionBlocks.length > 1) {
			return multiSelectionBlocks.filter(block => block && surface.contains(block));
		}
		const element = selectedTarget && selectedTarget.element;
		return element && surface.contains(element) ? [element] : [];
	}

	// A breadcrumb or a structure bar reveals the ring even when the selection border
	// is switched off, so the pick is visible on the canvas. It lasts until the
	// selection moves to another object — not until the next repaint, so scrolling,
	// resizing and editing inside the same object all keep it.
	function syncRingReveal() {
		if (!ringReveal) return;
		if (!selectedElements().includes(ringReveal)) ringReveal = null;
	}

	// The ring is painted in the overlay host, not on the document node.
	// `outline-offset` takes a single length, so an outline cannot sit further from
	// the text on the sides than it does above and below. An overlay rect can — and
	// it never touches the document: no positioning lands on the node, so nothing
	// becomes a containing block for the absolutely positioned children a block may
	// already own (narration controls, separators, slide numbers, cover plates).
	function paintRings() {
		if (destroyed) return;
		syncRingReveal();
		const wanted = [];
		if (hoverElement && surface.contains(hoverElement)) wanted.push([hoverElement, true]);
		if (settings.selectionRing || ringReveal) {
			for (const element of selectedElements()) wanted.push([element, false]);
		}
		while (ringNodes.length > wanted.length) ringNodes.pop().remove();
		while (ringNodes.length < wanted.length) {
			const node = make(doc, 'div', 'nds-ring');
			node.setAttribute('data-nde-chrome', '');
			node.setAttribute('aria-hidden', 'true');
			rings.appendChild(node);
			ringNodes.push(node);
		}
		const hostRect = overlayHost.getBoundingClientRect();
		wanted.forEach(([element, hover], index) => {
			const node = ringNodes[index];
			const rect = element.getBoundingClientRect();
			node.className = hover ? 'nds-ring is-hover' : 'nds-ring';
			node.hidden = sourceMode || (!rect.width && !rect.height);
			node.style.top = `${Math.round(rect.top - hostRect.top - RING_PAD_Y)}px`;
			node.style.left = `${Math.round(rect.left - hostRect.left - RING_PAD_X)}px`;
			node.style.width = `${Math.round(rect.width + RING_PAD_X * 2)}px`;
			node.style.height = `${Math.round(rect.height + RING_PAD_Y * 2)}px`;
		});
		// Watch the ringed elements themselves. The surface observer is not enough: a table
		// that grows a row does not always change the surface's border box, so the ring kept
		// the height it was painted at. Painting a ring never resizes what it observes, so
		// this cannot feed back.
		if (ringObserver) {
			for (const element of ringObserved) ringObserver.unobserve(element);
			ringObserved = wanted.map(([element]) => element);
			for (const element of ringObserved) ringObserver.observe(element);
		}
		// The floating properties panel hangs off the selected block, so it has to
		// follow it. The ring repaint is the one place that already knows where
		// the selected element is.
		if (isPropertiesPanelOpen()) positionPropsAnchor();
	}

	// An empty container is invisible: the theme sizes a slot to its content, so one
	// holding nothing has no box to see or aim at. Every container kind therefore names
	// its empty state in words. The label is a `::before`, so it is not a DOM node — it
	// never serializes, never enters the outline and cannot be typed into. It goes the
	// moment the container has content, which is why this runs on input as well as on
	// every structural change.
	const EMPTY_LABELS = {
		'nui-blocks-col': 'empty column',
		'nui-blocks-block': 'empty block',
		'nui-blocks-section': 'empty section'
	};

	function markEmptyContainers() {
		for (const container of surface.querySelectorAll('.nui-blocks-col, .nui-blocks-block, .nui-blocks-section')) {
			// A media block owns its own placeholder element, and a cover section spends its
			// `::before` on the theme's ratio spacer — neither can carry the label, and
			// neither is ever marked empty.
			const ownsBefore = container.classList.contains('nui-blocks-media')
				|| container.classList.contains('nui-preset-cover');
			const label = EMPTY_LABELS[[...container.classList].find(name => EMPTY_LABELS[name])];
			// EMPTY means no children at all. A container holding one empty paragraph is not
			// empty — that paragraph IS its line, and a label would sit on the caret.
			const empty = !ownsBefore && Boolean(label)
				&& ![...container.children].some(child => !child.hasAttribute('data-nde-chrome'));
			container.classList.toggle('is-empty', empty);
			if (label) container.setAttribute('data-nds-empty-label', label);
		}
	}

	// An empty container has no line to put a caret on, so clicking one gives it a
	// paragraph. That closes the loop: a new column starts empty and one line tall, the
	// first click makes it writable, and deleting the paragraph returns it to exactly the
	// box it started in.
	function openEmptyContainer(event) {
		if (sourceMode || destroyed) return;
		const target = event.target;
		if (!target || !target.closest) return;
		const container = target.closest('.nui-blocks-col.is-empty, .nui-blocks-block.is-empty, .nui-blocks-section.is-empty');
		if (!container || !surface.contains(container)) return;
		event.preventDefault();
		const paragraph = doc.createElement('p');
		paragraph.appendChild(doc.createElement('br'));
		container.appendChild(paragraph);
		markEmptyContainers();
		surface.focus({ preventScroll: true });
		placeCaret(paragraph, 0);
		pushHistory();
		paintSelection();
		emitChange('insert');
	}

	// Selection is paint-only and grey: a ring, no shade, no marker over the text.
	// A tinted wash was the more intrusive of the two, and a name chip is the marker
	// the first attempt was abandoned for — the gutter, the Object Path and the
	// inspector already name the object.
	function paintSelection() {
		for (const node of surface.querySelectorAll('[data-nde-object-selected]')) {
			node.removeAttribute('data-nde-object-selected');
		}
		for (const element of selectedElements()) element.setAttribute('data-nde-object-selected', '');
		markEmptyContainers();
		paintRings();
	}

	function showNotice(message) {
		const text = String(message == null ? '' : message);
		notice.textContent = text;
		notice.hidden = false;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => { notice.hidden = true; }, 5000);
		// The notice is a PAGE-level toast. In embedded mode it is not shown, so a
		// host that mounts the studio inside its own chrome — a Canvas Box — would
		// never see the message and every refusal would be silent. The event carries
		// the text so the host can render it where the user is looking.
		host.dispatchEvent(new CustomEvent('nui-notice', { bubbles: true, composed: true, detail: { message: text } }));
	}

	function syncUndoButtons() {
		undoButton.button.disabled = historyIndex <= 0;
		redoButton.button.disabled = historyIndex >= history.length - 1;
	}

	function emitChange(type) {
		if (destroyed) return;
		scheduleGutterRefresh();
		host.dispatchEvent(new CustomEvent('nui-change', { bubbles: true, detail: { type } }));
	}

	function currentBlock() {
		const saved = saveSelection(surface);
		if (!saved) return null;
		return getEditableBlocks(surface)[saved.focus.block] || null;
	}

	function selectionRect() {
		const selection = view.getSelection();
		if (!selection || selection.rangeCount === 0) return null;
		const range = selection.getRangeAt(0);
		if (!surface.contains(range.commonAncestorContainer)) return null;
		let rect = range.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			const rects = range.getClientRects();
			if (rects.length) rect = rects[0];
		}
		return rect && (rect.width || rect.height) ? rect : null;
	}

	function clamp(value, min, max) {
		if (max < min) return min;
		return Math.min(Math.max(value, min), max);
	}

	// The canvas is the scroll container, so floating chrome is placed in its
	// CONTENT coordinates: a popover anchored to a block must follow that block
	// when the canvas scrolls, while its clamp still keeps it inside the visible
	// box (never clipped by the overflow).
	function placeInCanvas(element, left, top) {
		const wrapRect = canvasWrap.getBoundingClientRect();
		const width = element.offsetWidth || 220;
		const height = element.offsetHeight || 40;
		const scrollLeft = canvasWrap.scrollLeft || 0;
		const scrollTop = canvasWrap.scrollTop || 0;
		const contentLeft = left - wrapRect.left + scrollLeft;
		const contentTop = top - wrapRect.top + scrollTop;
		const minLeft = scrollLeft + 8;
		const maxLeft = scrollLeft + canvasWrap.clientWidth - width - 8;
		const minTop = scrollTop + 8;
		const maxTop = scrollTop + canvasWrap.clientHeight - height - 8;
		element.style.left = `${Math.round(clamp(contentLeft, minLeft, maxLeft))}px`;
		element.style.top = `${Math.round(clamp(contentTop, minTop, maxTop))}px`;
	}

	// ── profile & rail ──────────────────────────────────────────────────────

	function setProfile(value) {
		const next = String(value == null ? '' : value).toLowerCase();
		if (!PROFILES.some(spec => spec.id === next)) {
			throw new RangeError(`Unknown studio profile "${value}"; expected web, print or slides`);
		}
		profile = next;
		host.dataset.ndsProfile = next;
		for (const [id, button] of profileButtons) button.setAttribute('aria-pressed', id === next ? 'true' : 'false');
		for (const api of tableEditors) api.position();
		applySurfaceScale();
		host.dispatchEvent(new CustomEvent('nui-profile-change', { bubbles: true, detail: { profile: next } }));
		syncInspector(true);
		refreshDiagnosticsBadge();
		scheduleGutterRefresh();
	}

	function setRailOpen(value) {
		const open = Boolean(value);
		host.dataset.ndsRail = open ? 'open' : 'closed';
		railToggle.button.setAttribute('aria-pressed', open ? 'true' : 'false');
		railToggle.button.setAttribute('aria-label', open ? 'Hide outline' : 'Show outline');
		railToggle.button.setAttribute('title', open ? 'Hide outline' : 'Show outline');
		hideGapLine();
		applySurfaceScale();
		scheduleGutterRefresh();
	}

	function isRailOpen() {
		return host.dataset.ndsRail === 'open';
	}

	function setRailTab(value) {
		const next = String(value == null ? '' : value).toLowerCase();
		if (!railTabButtons.has(next)) {
			throw new RangeError(`Unknown rail tab "${value}"; expected outline or blocks`);
		}
		railTab = next;
		host.dataset.ndsRailTab = next;
		for (const [id, tab] of railTabButtons) {
			const active = id === next;
			tab.setAttribute('aria-selected', active ? 'true' : 'false');
			tab.tabIndex = active ? 0 : -1;
		}
		outline.hidden = next !== 'outline';
		library.hidden = next !== 'blocks';
		hideGapLine();
		scheduleGutterRefresh();
	}

	function getRailTab() {
		return railTab;
	}

	function setInspectorOpen(value) {
		const open = Boolean(value);
		host.dataset.ndsInspector = open ? 'open' : 'closed';
		inspectorToggle.button.setAttribute('aria-pressed', open ? 'true' : 'false');
		inspectorToggle.button.setAttribute('aria-label', open ? 'Hide inspector' : 'Show inspector');
		inspectorToggle.button.setAttribute('title', open ? 'Hide inspector' : 'Show inspector');
		hideGapLine();
		applySurfaceScale();
		scheduleGutterRefresh();
	}

	function isInspectorOpen() {
		return host.dataset.ndsInspector === 'open';
	}

	// ── history ─────────────────────────────────────────────────────────────

	function snapshotHtml() {
		const clone = surface.cloneNode(true);
		clone.removeAttribute('data-nde-object-selected');
		clone.removeAttribute('data-nde-hover-target');
		clone.removeAttribute('data-nde-dragging');
		for (const node of clone.querySelectorAll('[data-nde-object-selected], [data-nde-hover-target], [data-nde-dragging]')) {
			node.removeAttribute('data-nde-object-selected');
			node.removeAttribute('data-nde-hover-target');
			node.removeAttribute('data-nde-dragging');
		}
		for (const node of clone.querySelectorAll('[data-nde-chrome]')) node.remove();
		for (const table of clone.querySelectorAll('table')) {
			table.removeAttribute('data-nui-table-editor');
			table.removeAttribute('data-nte-multi');
			for (const cell of table.querySelectorAll('th,td')) {
				cell.removeAttribute('contenteditable');
				cell.removeAttribute('data-selected');
				cell.removeAttribute('data-active');
				if (!cell.firstChild) cell.appendChild(doc.createElement('br'));
			}
		}
		return clone.innerHTML;
	}

	function frontmatterSignature() {
		return JSON.stringify(frontmatterState.entries.map(entry => [entry.key, entry.value]));
	}

	function pushHistory(savedOverride) {
		stampCodeSpellcheck();
		const html = snapshotHtml();
		const stateSignature = frontmatterSignature();
		history.length = historyIndex + 1;
		const current = history[historyIndex];
		// Frontmatter lives outside the surface HTML: two snapshots with identical
		// DOM but different fields are two different states.
		if (current && current.html === html && current.stateSignature === stateSignature) {
			current.saved = savedOverride || current.saved;
			syncUndoButtons();
			return;
		}
		history.push({
			html,
			stateSignature,
			saved: savedOverride || saveSelection(surface),
			frontmatterState: structuredClone(frontmatterState)
		});
		if (history.length > HISTORY_LIMIT) history.shift();
		historyIndex = history.length - 1;
		syncUndoButtons();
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
		enhanceTables();
		stampCodeSpellcheck();
		ensureTrailingSpace();
		frontmatterState = entry.frontmatterState ? structuredClone(entry.frontmatterState) : frontmatterState;
		selectedTarget = null;
		lastSelection = entry.saved || null;
		paintSelection();
		surface.focus({ preventScroll: true });
		if (entry.saved) restoreSelection(surface, entry.saved);
		refreshTree();
		refreshBreadcrumbs();
		inspectorRevision += 1;
		syncInspector();
		syncUndoButtons();
		emitChange('history');
		scheduleGutterRefresh();
	}

	function undo() {
		if (sourceMode) return false;
		flushInput();
		if (historyIndex <= 0) return false;
		historyIndex -= 1;
		restoreEntry(history[historyIndex]);
		return true;
	}

	function redo() {
		if (sourceMode) return false;
		flushInput();
		if (historyIndex >= history.length - 1) return false;
		historyIndex += 1;
		restoreEntry(history[historyIndex]);
		return true;
	}

	// ── trailing landing paragraph & tables ────────────────────────────────

	function trailingContainer() {
		const mains = [...surface.children].filter(child => child.tagName === 'MAIN');
		if (!mains.length) return surface;
		const main = mains[mains.length - 1];
		const sections = [...main.children].filter(child => child.tagName === 'SECTION');
		return sections[sections.length - 1] || main;
	}

	function ensureTrailingSpace() {
		const container = trailingContainer();
		for (const paragraph of [...surface.querySelectorAll('p[data-nde-trailing]')]) {
			if (!isEmptyParagraph(paragraph)) paragraph.removeAttribute('data-nde-trailing');
			else if (paragraph.parentElement !== container) paragraph.remove();
		}
		const landings = [...container.children].filter(child => child.tagName === 'P' && child.hasAttribute('data-nde-trailing'));
		for (let i = 0; i < landings.length - 1; i += 1) landings[i].remove();
		const last = container.lastElementChild;
		if (last && last.tagName === 'P' && isEmptyParagraph(last)) {
			last.setAttribute('data-nde-trailing', '');
		} else {
			const paragraph = doc.createElement('p');
			paragraph.setAttribute('data-nde-trailing', '');
			paragraph.appendChild(doc.createElement('br'));
			container.appendChild(paragraph);
		}
	}

	function ensureEditableCells(table) {
		for (const cell of table.querySelectorAll('th,td')) {
			if (cell.getAttribute('contenteditable') !== 'true') cell.setAttribute('contenteditable', 'true');
			if (!cell.firstChild) cell.appendChild(doc.createElement('br'));
		}
	}

	function enhanceTables() {
		for (const api of [...tableEditors]) {
			if (surface.contains(api.table)) continue;
			api.destroy();
			tableEditors.delete(api);
		}
		for (const table of surface.querySelectorAll('table')) {
			ensureEditableCells(table);
			if (table._nuiTableEditor) {
				table._nuiTableEditor.refresh();
				continue;
			}
			const api = setupTableEditor(table, { editable: false, chromeHost: overlayHost, chromeBounds: canvasWrap });
			api.overlay.setAttribute('contenteditable', 'false');
			api.overlay.setAttribute('data-nde-chrome', '');
			tableEditors.add(api);
		}
	}

	function destroyTableEditors() {
		for (const api of tableEditors) api.destroy();
		tableEditors.clear();
	}

	// ── source conversion (renderer wrappers → editable blocks) ────────────

	function toEditableBlocks(container) {
		for (const wrapper of [...container.querySelectorAll('nui-code')]) {
			const script = wrapper.querySelector('script[type="example"]');
			const path = wrapper.getAttribute('data-mb-path');
			for (const button of [...wrapper.querySelectorAll('.nui-code-copy')]) button.remove();
			if (!script) {
				const pre = wrapper.querySelector('pre');
				if (pre && path) pre.setAttribute('data-mb-path', path);
				wrapper.replaceWith(...wrapper.childNodes);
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

	// ── tree ────────────────────────────────────────────────────────────────

	function insertItemsFor(item) {
		if (!item || !item.isContainer) return [];
		if (item.kind === 'chromeHeader' || item.kind === 'chromeFooter') {
			// Document chrome holds blocks only — the containment table has no entry
			// for it, because it is not a scope the Markdown tree can nest.
			return INSERT_ITEMS.filter(entry => entry.command === 'block' || entry.command === 'card' || entry.command === 'image');
		}
		if (item.kind === 'main' && item.element && item.element.querySelector(':scope > .nui-blocks-section')) {
			return INSERT_ITEMS.filter(entry => entry.command === 'section' || entry.command === 'chromeHeader' || entry.command === 'chromeFooter');
		}
		const scopeKind = item.kind;
		const items = [];
		for (const candidate of INSERT_ITEMS) {
			if (candidate.command === 'col') {
				if (scopeKind === 'columns') items.push(candidate);
				continue;
			}
			if (candidate.command === 'chromeHeader' || candidate.command === 'chromeFooter') {
				if (scopeKind === 'main' || scopeKind === 'root' || item.isSectionEdge) items.push(candidate);
				continue;
			}
			const kind = commandKind(candidate.command);
			if (!kind) continue;
			if (candidate.command === 'section') {
				if (scopeKind === 'root' || scopeKind === 'main' || scopeKind === 'section') items.push(candidate);
				continue;
			}
			if (allowsChild(scopeKind, kind)) items.push(candidate);
		}
		return items;
	}

	function isItemSelected(item) {
		if (!selectedTarget) return false;
		if (selectedTarget.kind === 'frontmatter') return item.kind === 'frontmatter';
		return Boolean(selectedTarget.element) && item.element === selectedTarget.element;
	}

	function toggleCollapsed(item) {
		if (collapsedNodes.has(item.id)) collapsedNodes.delete(item.id);
		else collapsedNodes.add(item.id);
		refreshTree();
	}

	function makeChevron(item, expanded) {
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'nds-tree-chevron';
		button.setAttribute('aria-label', expanded ? 'Collapse' : 'Expand');
		button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
		button.appendChild(icon(doc, 'chevron_right'));
		button.addEventListener('click', event => {
			event.stopPropagation();
			toggleCollapsed(item);
		});
		return button;
	}

	function makeTreeRow(item) {
		const row = make(doc, 'div', 'nds-tree-row');
		row.dataset.nodeId = item.id;
		row.dataset.kind = item.kind;
		row.dataset.depth = String(item.depth);
		row.classList.add(LEAF_KINDS.has(item.kind) ? 'is-leaf' : 'is-structure');
		row.style.setProperty('--nds-depth', String(item.depth));
		row.setAttribute('role', 'treeitem');
		row.setAttribute('aria-level', String(item.depth + 1));
		const selected = isItemSelected(item);
		if (selected) {
			row.classList.add('is-selected');
			row.setAttribute('aria-selected', 'true');
		}
		row.tabIndex = selected ? 0 : -1;

		const hasChildren = item.isContainer && item.children.length > 0;
		const expanded = hasChildren && !collapsedNodes.has(item.id);
		if (hasChildren) {
			row.setAttribute('aria-expanded', expanded ? 'true' : 'false');
			row.appendChild(makeChevron(item, expanded));
		} else {
			row.appendChild(make(doc, 'span', 'nds-tree-spacer'));
		}

		row.appendChild(icon(doc, item.icon));
		const label = make(doc, 'span', 'nds-tree-label');
		label.textContent = item.label;
		row.appendChild(label);
		if (item.badge) {
			const badge = make(doc, 'span', item.badgeKind === 'preset' ? 'nds-tree-tag' : 'nds-tree-meta');
			badge.textContent = item.badge;
			row.appendChild(badge);
		}

		if (insertItemsFor(item).length) {
			const add = doc.createElement('button');
			add.type = 'button';
			add.className = 'nds-tree-add';
			add.setAttribute('aria-label', `Insert into ${item.label}`);
			add.setAttribute('title', 'Insert…');
			add.appendChild(icon(doc, 'add'));
			add.addEventListener('click', event => {
				event.stopPropagation();
				openInsertMenu(item);
			});
			row.appendChild(add);
		}

		row.addEventListener('click', event => {
			if (event.target.closest && event.target.closest('.nds-tree-add, .nds-tree-chevron')) return;
			if (item.element) selectNode({ element: item.element }, { scroll: true });
			else selectNode({ kind: 'frontmatter' });
		});
		row.addEventListener('keydown', event => {
			if (event.key !== 'Enter' && event.key !== ' ') return;
			event.preventDefault();
			if (item.element) selectNode({ element: item.element }, { scroll: true });
			else selectNode({ kind: 'frontmatter' });
		});
		row.addEventListener('mouseenter', () => {
			if (item.element) setHoverTarget(item.element);
		});
		row.addEventListener('mouseleave', () => clearHoverTarget());

		if (item.element && !DRAGGABLE_SKIP.has(item.kind)) attachDrag(row, item);
		return row;
	}

	function attachDrag(row, item) {
		row.draggable = true;
		row.addEventListener('dragstart', event => {
			draggedItem = item;
			row.classList.add('is-dragging');
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = 'move';
				event.dataTransfer.setData('text/plain', item.label);
			}
		});
		row.addEventListener('dragend', () => {
			row.classList.remove('is-dragging');
			clearDropMarkers();
			draggedItem = null;
			pendingDrop = null;
		});
		row.addEventListener('dragover', event => {
			if (!draggedItem || draggedItem === item) return;
			const drop = computeDrop(row, event, item);
			clearDropMarkers();
			pendingDrop = drop;
			if (!drop || !drop.allowed) return;
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
			row.classList.add(`is-drop-${drop.zone}`);
		});
		row.addEventListener('dragleave', () => {
			row.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-inside');
		});
		row.addEventListener('drop', event => {
			if (!draggedItem) return;
			const drop = computeDrop(row, event, item);
			clearDropMarkers();
			if (!drop || !drop.allowed) return;
			event.preventDefault();
			flushInput();
			const result = moveNodeInTree(draggedItem.element, drop.containerEl, drop.beforeEl, surface, sourceContext);
			draggedItem = null;
			pendingDrop = null;
			if (!result.changed) {
				if (result.message) showNotice(result.message);
				return;
			}
			ensureTrailingSpace();
			pushHistory();
			refreshTree();
			refreshBreadcrumbs();
			inspectorRevision += 1;
			syncInspector();
			paintSelection();
			emitChange('structure');
		});
	}

	function clearDropMarkers() {
		for (const row of treeList.querySelectorAll('.is-drop-before, .is-drop-after, .is-drop-inside')) {
			row.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-inside');
		}
	}

	function computeDrop(row, event, item) {
		const target = item.element;
		if (!target || !target.parentElement) return null;
		const rect = row.getBoundingClientRect();
		const ratio = rect.height ? (event.clientY - rect.top) / rect.height : 0.5;
		let zone;
		if (ratio < DROP_EDGE) zone = 'before';
		else if (ratio > 1 - DROP_EDGE) zone = 'after';
		else zone = item.isContainer ? 'inside' : (ratio < 0.5 ? 'before' : 'after');

		let containerEl;
		let beforeEl = null;
		if (zone === 'inside') {
			containerEl = target;
		} else {
			containerEl = target.parentElement;
			beforeEl = zone === 'before' ? target : target.nextElementSibling;
		}
		if (!containerEl) return null;
		const draggedKind = classifyStudioNode(draggedItem.element);
		if (zone === 'inside' && item.kind === 'main' && draggedKind !== 'section') {
			// A block placed directly in a <main> sits outside the section flow and is
			// lost on serialization; it belongs inside a section.
			return { zone, containerEl, beforeEl, allowed: false, reason: 'Blocks belong inside a section' };
		}
		const verdict = canMoveNode(draggedItem.element, containerEl, beforeEl, surface);
		return { zone, containerEl, beforeEl, allowed: verdict.allowed, reason: verdict.reason };
	}

	function refreshTree() {
		treeItems.clear();
		treeList.textContent = '';
		if (!sourceContext) return;
		const items = buildStudioTree(surface, sourceContext, frontmatterState);
		const walk = list => {
			for (const item of list) {
				treeItems.set(item.id, item);
				if (item.element) elementIds.set(item.element, item.id);
				treeList.appendChild(makeTreeRow(item));
				if (item.children.length && !collapsedNodes.has(item.id)) walk(item.children);
			}
		};
		walk(items);
	}

	function expandAncestors(element) {
		let node = element.parentElement;
		while (node && node !== surface) {
			const id = elementIds.get(node);
			if (id) collapsedNodes.delete(id);
			node = node.parentElement;
		}
	}

	function ensureElementVisible(element) {
		const wrapRect = canvasWrap.getBoundingClientRect();
		const rect = element.getBoundingClientRect();
		if (rect.top < wrapRect.top || rect.bottom > wrapRect.bottom) {
			element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		}
	}

	// ── breadcrumbs ─────────────────────────────────────────────────────────

	function makeCrumb(crumb, current) {
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'nds-crumb';
		if (current) button.setAttribute('aria-current', 'true');
		if (crumb.icon) button.appendChild(icon(doc, crumb.icon));
		const label = doc.createElement('span');
		label.textContent = crumb.label;
		button.appendChild(label);
		return button;
	}

	function refreshBreadcrumbs() {
		breadcrumbs.textContent = '';
		if (selectedTarget && selectedTarget.kind === 'frontmatter') {
			breadcrumbs.appendChild(makeCrumb({
				label: 'Frontmatter',
				icon: STUDIO_NODE_ICONS.frontmatter
			}, true));
			return;
		}
		const element = selectedTarget && selectedTarget.element;
		if (!element) return;
		const path = getObjectPath(element, surface, sourceContext);
		path.forEach((node, index) => {
			if (index) {
				const separator = make(doc, 'span', 'nds-crumb-sep');
				separator.appendChild(icon(doc, 'chevron_right'));
				breadcrumbs.appendChild(separator);
			}
			const crumb = makeCrumb(node, index === path.length - 1);
			crumb.addEventListener('mouseenter', () => setHoverTarget(node.element));
			crumb.addEventListener('mouseleave', () => clearHoverTarget());
			crumb.addEventListener('click', () => selectNode({ element: node.element }, { reveal: true }));
			breadcrumbs.appendChild(crumb);
		});
		// The path ends where the selection ends, so the + belongs at its end: it
		// inserts after the selected object. That is the whole insertion surface when
		// the hover insert line is switched off, and a keyboard-reachable one either way.
		const entries = libraryEntriesForSelection();
		if (!entries.length || sourceMode) return;
		const separator = make(doc, 'span', 'nds-crumb-sep');
		separator.appendChild(icon(doc, 'chevron_right'));
		breadcrumbs.appendChild(separator);
		const add = doc.createElement('button');
		add.type = 'button';
		add.className = 'nds-crumb nds-crumb-add';
		add.setAttribute('aria-label', `Insert after ${path[path.length - 1].label}`);
		add.setAttribute('title', 'Insert here');
		add.appendChild(icon(doc, 'add'));
		add.addEventListener('click', () => {
			if (pickerContext) {
				closePicker();
				return;
			}
			hideGapLine();
			openPicker({ mode: 'library', entries: libraryEntriesForSelection(), query: '' });
		});
		breadcrumbs.appendChild(add);
	}

	// ── selection & inspector ───────────────────────────────────────────────

	function clearForeignTableSelections(target) {
		for (const api of tableEditors) {
			if (api.table === target.element) continue;
			if (target.element && target.element.contains(api.table)) continue;
			api.clearSelection();
		}
	}

	function selectNode(target, options = {}) {
		if (!target || typeof target !== 'object') {
			throw new TypeError('selectNode needs { kind: "frontmatter" } or { element }');
		}
		if (target.element) {
			if (target.element.nodeType !== 1) throw new TypeError('selectNode: element must be a DOM element');
			if (!surface.contains(target.element)) throw new TypeError('selectNode: the element is outside the studio surface');
		} else if (target.kind !== 'frontmatter') {
			throw new TypeError('selectNode needs { kind: "frontmatter" } or { element }');
		}
		if (!options.keepCaret) {
			// Rule: an explicit selection invalidates the previous one — the stale
			// caret is what let a late `selectionchange` snap the selection back.
			const selection = view.getSelection();
			if (selection && selection.rangeCount > 0 && selection.anchorNode && surface.contains(selection.anchorNode)) {
				selection.removeAllRanges();
			}
			if (doc.activeElement === surface) surface.blur();
			hideInlineBar();
			closePicker();
			clearForeignTableSelections(target);
		}
		if (target.element) {
			multiSelectionBlocks = [];
			selectedTarget = { element: target.element };
			if (options.reveal) ringReveal = target.element;
			expandAncestors(target.element);
			if (options.scroll) ensureElementVisible(target.element);
		} else {
			multiSelectionBlocks = [];
			selectedTarget = { kind: 'frontmatter' };
		}
		lastExplicitSelectAt = Date.now();
		suppressNextSelectionSync = true;
		clearHoverTarget();
		paintSelection();
		refreshTree();
		refreshBreadcrumbs();
		syncInspector();
		scheduleGutterRefresh();
	}

	function readMediaInfo(element) {
		const caption = element.querySelector('figcaption');
		const captionText = caption ? String(caption.textContent || '').trim() : '';
		const preset = element.getAttribute('data-nde-preset') || '';
		const mediaType = element.classList.contains('nui-blocks-video') ? 'video'
			: element.classList.contains('nui-blocks-audio') ? 'audio'
			: element.classList.contains('nui-blocks-file') ? 'file'
			: 'image';

		const playlistTracks = [...element.querySelectorAll('.nui-blocks-playlist .nui-blocks-track')];
		if (playlistTracks.length > 0) {
			const items = playlistTracks.map((btn) => ({
				src: String(btn.getAttribute('data-src') || ''),
				label: String(btn.textContent || '').trim(),
				poster: String(btn.getAttribute('data-poster') || ''),
				type: mediaType
			}));
			return {
				mediaType,
				shape: 'collection',
				items,
				src: items[0].src,
				alt: items[0].label,
				poster: items[0].poster,
				caption: captionText,
				preset
			};
		}

		const playerEl = element.querySelector('nui-media-player > video, nui-media-player > audio');
		if (playerEl) {
			const src = String(playerEl.getAttribute('src') || '');
			const alt = String(playerEl.getAttribute('aria-label') || '');
			const poster = playerEl.tagName === 'VIDEO' ? String(playerEl.getAttribute('poster') || '') : '';
			return {
				mediaType: playerEl.tagName === 'VIDEO' ? 'video' : 'audio',
				shape: 'single',
				items: [{ src, label: alt, poster, type: playerEl.tagName === 'VIDEO' ? 'video' : 'audio' }],
				src,
				alt,
				poster,
				caption: captionText,
				preset
			};
		}

		const listEl = element.querySelector(':scope > ul, :scope > ol');
		if (listEl) {
			const items = [...listEl.querySelectorAll(':scope > li')].map((li) => {
				const img = li.querySelector('img');
				const link = li.querySelector('a[href]');
				if (img) {
					return {
						src: String(img.getAttribute('src') || ''),
						label: String(img.getAttribute('alt') || ''),
						poster: '',
						type: 'image'
					};
				}
				return {
					src: link ? String(link.getAttribute('href') || '') : '',
					label: link ? String(link.textContent || '').trim() : String(li.textContent || '').trim(),
					poster: '',
					type: mediaType
				};
			});
			return {
				mediaType,
				shape: 'collection',
				items,
				src: items[0] ? items[0].src : '',
				alt: items[0] ? items[0].label : '',
				poster: '',
				caption: captionText,
				preset
			};
		}

		const img = element.querySelector('img');
		if (img) {
			const src = String(img.getAttribute('src') || '');
			const alt = String(img.getAttribute('alt') || '');
			return {
				mediaType: 'image',
				shape: 'single',
				items: [{ src, label: alt, poster: '', type: 'image' }],
				src,
				alt,
				poster: '',
				caption: captionText,
				preset
			};
		}

		const link = element.querySelector(':scope > p > a[href]');
		const src = link ? String(link.getAttribute('href') || '') : '';
		const alt = link ? String(link.textContent || '').trim() : '';
		return {
			mediaType,
			shape: 'single',
			isLink: Boolean(link),
			items: link ? [{ src, label: alt, poster: '', type: mediaType }] : [],
			src,
			alt,
			poster: '',
			caption: captionText,
			preset
		};
	}

	function readLinksInfo(element) {
		const anchors = [...element.querySelectorAll('a[href]')];
		if (!anchors.length) return [];
		return anchors.map((a) => {
			const href = String(a.getAttribute('href') || '').trim();
			const label = String(a.textContent || '').trim() || href;
			let scope = 'external';
			let diagnostic = null;
			if (!href) {
				scope = 'empty';
				diagnostic = 'Empty href';
			} else if (href.startsWith('#')) {
				scope = 'internal';
				const targetId = href.slice(1);
				if (targetId && !surface.querySelector(`[id="${CSS.escape(targetId)}"]`)) {
					diagnostic = `Anchor "${href}" not found in document`;
				}
			} else if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
				scope = 'external';
			} else if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
				scope = 'unsafe';
				diagnostic = 'Unsupported link scheme';
			} else {
				scope = 'workspace';
				if (profile === 'print') diagnostic = 'Relative workspace link — verify target in exported PDF';
			}
			return { href, label, scope, diagnostic };
		});
	}

	function readTableInfo(table) {
		const firstRow = table.querySelector('tr');
		return {
			rows: table.querySelectorAll('tr').length,
			cols: firstRow ? firstRow.children.length : 0
		};
	}

	function readVarInfo(element) {
		const code = element.querySelector('code');
		const valueEl = element.querySelector('.nui-blocks-var-value');
		const dt = element.querySelector('dt');
		return {
			name: element.getAttribute('data-nde-name') || (dt ? String(dt.textContent || '').trim() : ''),
			value: code ? String(code.textContent || '') : (valueEl ? String(valueEl.textContent || '') : '')
		};
	}

	function readCodeLang(pre) {
		const code = pre.querySelector('code');
		return code ? String(code.getAttribute('data-lang') || '') : '';
	}

	function movableSibling(element, direction) {
		const step = direction < 0 ? 'previousElementSibling' : 'nextElementSibling';
		let node = element[step];
		while (node) {
			if (!node.hasAttribute('data-nde-chrome') && !node.hasAttribute('data-nde-trailing') && classifyStudioNode(node)) return node;
			node = node[step];
		}
		return null;
	}

	function canDeleteElement(element) {
		const kind = classifyStudioNode(element);
		if (kind === 'col') {
			const parent = element.parentElement;
			if (parent && parent.classList.contains('nui-blocks-columns') && directColumns(parent).length <= 2) return false;
		}
		return true;
	}

	function buildSelection() {
		if (!selectedTarget) return null;
		if (selectedTarget.kind === 'frontmatter') return { kind: 'frontmatter', frontmatterState };
		const element = selectedTarget.element;
		if (!element || !element.isConnected) return null;
		const kind = classifyStudioNode(element);
		if (!kind) return null;
		// The inspector has no panel for a <main>: it is a document container, not a
		// property-bearing node, so it reads as "nothing selected".
		if (kind === 'main') return null;
		const selection = {
			kind,
			profile,
			attrs: readEffectiveAttrs(element, sourceContext),
			meta: readNodeMeta(element),
			canMoveUp: Boolean(movableSibling(element, -1)),
			canMoveDown: Boolean(movableSibling(element, 1)),
			canDelete: canDeleteElement(element)
		};
		if (kind === 'columns') selection.colCount = directColumns(element).length;
		if (kind === 'media') selection.mediaInfo = readMediaInfo(element);
		if (kind === 'table') {
			selection.tableInfo = readTableInfo(element);
			const hostBlock = element.closest('.nui-blocks-block');
			if (hostBlock) selection.tablePreset = readEffectiveAttrs(hostBlock, sourceContext).preset || '';
		}
		if (kind === 'block') {
			const kids = [...element.children].filter(el => !el.hasAttribute('data-nde-trailing'));
			if (kids.length === 1 && kids[0].tagName === 'TABLE') selection.blockContentKind = 'table';
			else if (kids.length === 1 && kids[0].tagName === 'OL') selection.blockContentKind = 'ol';
		}
		if (kind === 'var') selection.varInfo = readVarInfo(element);
		if (kind === 'pre') selection.codeLang = readCodeLang(element);
		if ((kind === 'table' || kind === 'p' || /^h[1-6]$/.test(kind) || kind === 'ul' || kind === 'ol' || kind === 'blockquote')
			&& !element.closest('.nui-blocks-block')) {
			selection.canPromoteToBlock = true;
		}
		if (kind !== 'section' && kind !== 'columns' && kind !== 'var' && kind !== 'pre') {
			const links = readLinksInfo(element);
			if (links.length) selection.links = links;
		}
		return selection;
	}

	function selectionKey() {
		if (!selectedTarget) return 'none';
		if (selectedTarget.kind === 'frontmatter') return 'frontmatter';
		return elementKey(selectedTarget.element);
	}

	function updateInspectorHeader() {
		if (!selectedTarget) {
			inspectorTitleIcon.setAttribute('name', 'tune');
			inspectorTitleLabel.textContent = 'Properties';
			return;
		}
		let info;
		if (selectedTarget.kind === 'frontmatter') {
			info = { label: 'Frontmatter', icon: STUDIO_NODE_ICONS.frontmatter };
		} else {
			const element = selectedTarget.element;
			const id = elementIds.get(element);
			const item = id ? treeItems.get(id) : null;
			if (item) info = { label: item.shortLabel || item.label, icon: item.icon };
			else {
				// A caret can rest in a node the tree does not model — a caption, a
				// table cell. Name the nearest node it belongs to instead of asking
				// the describer for a node it cannot classify.
				let node = element;
				while (node && node !== surface && !classifyStudioNode(node)) node = node.parentElement;
				if (node && node !== surface) {
					const described = describeStudioNode(node, sourceContext, 0);
					info = { label: described.shortLabel || described.label, icon: described.icon };
				} else {
					info = { label: 'Properties', icon: 'tune' };
				}
			}
		}
		inspectorTitleIcon.setAttribute('name', info.icon || 'tune');
		inspectorTitleLabel.textContent = info.label || 'Properties';
	}

	function syncInspector(force = false) {
		updateInspectorHeader();
		const key = `${selectionKey()}:${inspectorRevision}`;
		if (!force && key === inspectorKey) return;
		inspectorKey = key;
		renderInspector(inspectorBody, buildSelection(), inspectorCallbacks);
		// The floating panel describes the same selection. Leaving it stale would
		// show the properties of the block that was selected when it opened.
		if (isPropertiesPanelOpen()) renderPropertiesPanel();
	}

	// The floating panel shows the same inspector as the rail, for the same
	// selection. It is rendered on demand (not on every selection change) so a
	// closed panel costs nothing, and re-rendered when the selection changes
	// while it is open — otherwise the panel would describe the block that was
	// selected when it opened, forever.
	function renderPropertiesPanel() {
		const selection = buildSelection();
		const title = selection ? describeSelectionTitle(selection) : null;
		propsTitleIcon.setAttribute('name', title ? title.icon : 'tune');
		propsTitleLabel.textContent = title ? title.label : 'Properties';
		renderInspector(propsBody, selection, inspectorCallbacks);
	}

	function describeSelectionTitle(selection) {
		if (!selection) return null;
		if (selection.kind === 'frontmatter') return { label: 'Frontmatter', icon: STUDIO_NODE_ICONS.frontmatter };
		const element = selectedTarget && selectedTarget.element;
		if (!element) return null;
		const id = elementIds.get(element);
		const item = id ? treeItems.get(id) : null;
		if (item) return { label: item.shortLabel || item.label, icon: item.icon };
		let node = element;
		while (node && node !== surface && !classifyStudioNode(node)) node = node.parentElement;
		if (node && node !== surface) {
			const described = describeStudioNode(node, sourceContext, 0);
			return { label: described.shortLabel || described.label, icon: described.icon };
		}
		return { label: 'Properties', icon: 'tune' };
	}

	function isPropertiesPanelOpen() {
		if (!propsPanel) return false;
		return typeof propsPanel.isOpen === 'function' ? propsPanel.isOpen() : false;
	}

	// Park a real <button> over the selected block. It is the popover's
	// invoker, so the platform handles the open, the light dismiss and the
	// focus return; it is invisible, because it is a position, not a control.
	function positionPropsAnchor() {
		if (!propsAnchorButton) return;
		const element = selectedTarget && selectedTarget.element;
		if (!element || !element.isConnected || !surface.contains(element)) {
			propsAnchorButton.hidden = true;
			return;
		}
		const rect = element.getBoundingClientRect();
		const hostRect = overlayHost.getBoundingClientRect();
		propsAnchorButton.hidden = false;
		propsAnchorButton.style.top = `${Math.round(rect.top - hostRect.top)}px`;
		propsAnchorButton.style.left = `${Math.round(rect.left - hostRect.left)}px`;
		propsAnchorButton.style.width = `${Math.round(rect.width)}px`;
		propsAnchorButton.style.height = `${Math.round(rect.height)}px`;
	}

	// Where the panel goes, so it does not cover the block it describes.
	//
	// `placement="auto"` always prefers above/below, because a popover is
	// usually wider than it is tall. A slide heading is the opposite: it is
	// wide and short, so a panel above it lands on the very content the user
	// is reading, and a panel beside it lands on empty slide.
	//
	// So: if the block is wide enough that a side placement clears it, take
	// the side with room; otherwise take above/below.
	function choosePropsPlacement() {
		if (!propsPanel) return 'bottom';
		const element = selectedTarget && selectedTarget.element;
		const rect = element && element.isConnected ? element.getBoundingClientRect() : null;
		if (!rect || (!rect.width && !rect.height)) {
			propsPanel.setAttribute('placement', 'bottom');
			return 'bottom';
		}
		// The panel's own size, measured: a hardcoded 352px would be a second
		// source of truth for a width the stylesheet owns.
		const panelRect = propsPanel.getBoundingClientRect();
		const panelWidth = panelRect.width || 352;
		const panelHeight = panelRect.height || 300;
		const margin = 8;
		const spaceLeft = rect.left - margin;
		const spaceRight = view.innerWidth - rect.right - margin;
		const spaceTop = rect.top - margin;
		const spaceBottom = view.innerHeight - rect.bottom - margin;

		// A block narrower than the panel can never be cleared sideways.
		const fitsSide = rect.width <= panelWidth;
		if (fitsSide && spaceRight >= panelWidth && spaceRight >= spaceLeft) {
			propsPanel.setAttribute('placement', 'right');
			return 'right';
		}
		if (fitsSide && spaceLeft >= panelWidth) {
			propsPanel.setAttribute('placement', 'left');
			return 'left';
		}
		if (spaceTop >= panelHeight) {
			propsPanel.setAttribute('placement', 'top');
			return 'top';
		}
		propsPanel.setAttribute('placement', 'bottom');
		return 'bottom';
	}

	// `opener` is the control the user pressed. It is accepted so a host can
	// name the trigger, but the panel itself hangs off the block.
	function openProperties() {
		if (!propsAnchorButton) {
			propsAnchorButton = doc.createElement('button');
			propsAnchorButton.type = 'button';
			propsAnchorButton.className = 'nds-props-anchor';
			propsAnchorButton.setAttribute('aria-label', 'Block properties');
			propsAnchorButton.setAttribute('tabindex', '-1');
			propsAnchorButton.hidden = true;
		}
		if (!propsAnchorButton.isConnected) overlayHost.appendChild(propsAnchorButton);
		if (!propsPanel) {
			propsPanel = doc.createElement('nui-popover');
			propsPanel.className = 'nds-props-popover';
			propsPanel.setAttribute('aria-label', 'Block properties');
			propsPanel.setAttribute('for', propsAnchorButton.id || (propsAnchorButton.id = 'nds-props-anchor'));
			propsBody = make(doc, 'div', 'nds-inspector-body');
			propsPanel.append(propsHeader, propsBody);
			host.appendChild(propsPanel);
		}
		positionPropsAnchor();
		choosePropsPlacement();
		renderPropertiesPanel();
		return propsPanel;
	}

	// Open the panel without an invoker click. Clicking the invoker is the
	// platform's own way in — the popover is wired to it with `popovertarget`,
	// and calling show() from the click handler would fight that toggle: the
	// platform's activation would immediately close what we just opened.
	function showProperties() {
		if (!propsPanel || !propsPanel.isConnected) return false;
		positionPropsAnchor();
		choosePropsPlacement();
		renderPropertiesPanel();
		if (typeof propsPanel.show === 'function') propsPanel.show();
		return true;
	}

	function closeProperties() {
		if (propsPanel && typeof propsPanel.hide === 'function') propsPanel.hide();
	}

	function requireSelectedElement(expected) {
		const element = selectedTarget && selectedTarget.element;
		if (!element || !element.isConnected) throw new Error('The inspector has no selected node');
		if (expected) {
			const kind = classifyStudioNode(element);
			if (kind !== expected) throw new Error(`The inspector expected a "${expected}" node but the selection is "${kind}"`);
		}
		return element;
	}

	function commitMutation(type, options = {}) {
		ensureTrailingSpace();
		pushHistory();
		if (options.tree !== false) refreshTree();
		if (options.breadcrumbs !== false) refreshBreadcrumbs();
		if (options.inspector) inspectorRevision += 1;
		syncInspector();
		paintSelection();
		emitChange(type);
	}

	function insertNode(commandId, containerEl, options = {}) {
		flushInput();
		const result = insertIntoContainer(containerEl, commandId, surface, sourceContext, options);
		if (!result.changed) {
			if (result.message) showNotice(result.message);
			return false;
		}
		enhanceTables();
		ensureTrailingSpace();
		pushHistory();
		if (result.element) {
			selectNode({ element: result.element });
			if (result.focusEl) placeCaret(result.focusEl, 0);
		} else {
			refreshTree();
			refreshBreadcrumbs();
			syncInspector();
		}
		paintSelection();
		emitChange(options.changeType || 'insert');
		return true;
	}

	// ── pane resize (left outline / right inspector) ────────────────────────

	const PANE_LIMITS = { rail: { min: 180, other: 'inspector' }, inspector: { min: 200, other: 'rail' } };
	const PANE_MAX = 440;
	const CANVAS_MIN = 320;
	const PANE_PROP = { rail: '--nds-rail-width', inspector: '--nds-inspector-width' };
	const PANE_ELEMENT = { rail: () => rail, inspector: () => inspectorRail };

	function paneElement(which) {
		return PANE_ELEMENT[which]();
	}

	function paneIsVisible(which) {
		const el = paneElement(which);
		return Boolean(el && el.isConnected && view.getComputedStyle(el).display !== 'none');
	}

	function paneWidth(which) {
		const declared = parseFloat(host.style.getPropertyValue(PANE_PROP[which]));
		if (Number.isFinite(declared) && declared > 0) return declared;
		return paneElement(which).getBoundingClientRect().width;
	}

	function clampPaneWidth(which, width) {
		const limits = PANE_LIMITS[which];
		const otherWidth = paneIsVisible(limits.other) ? paneElement(limits.other).getBoundingClientRect().width : 0;
		const workspaceWidth = workspace.getBoundingClientRect().width;
		const max = Math.max(limits.min, Math.min(PANE_MAX, workspaceWidth - otherWidth - CANVAS_MIN));
		return Math.min(Math.max(width, limits.min), max);
	}

	function applyPaneWidth(which, width) {
		host.style.setProperty(PANE_PROP[which], `${Math.round(clampPaneWidth(which, width))}px`);
		repositionFloating();
	}

	function resetPaneWidth(which) {
		host.style.removeProperty(PANE_PROP[which]);
		repositionFloating();
	}

	function repositionFloating() {
		if (toolbar.open) positionInlineBar();
		for (const api of tableEditors) api.position();
		hideGapLine();
		scheduleGutterRefresh();
	}

	function isResizing() {
		return Boolean(resizeState);
	}

	function beginResize(event, which) {
		if (event.button !== 0) return;
		event.preventDefault();
		const splitter = event.currentTarget;
		resizeState = {
			which,
			splitter,
			pointerId: event.pointerId,
			startX: event.clientX,
			startWidth: paneElement(which).getBoundingClientRect().width
		};
		if (typeof splitter.setPointerCapture === 'function' && event.pointerId !== undefined) {
			try {
				splitter.setPointerCapture(event.pointerId);
			} catch {
				// A synthetic pointerdown has no active pointer to capture; the drag
				// still works because the move/up listeners sit on the splitter.
			}
		}
		splitter.classList.add('is-resizing');
		host.classList.add('is-resizing');
		hideGapLine();
		splitter.focus({ preventScroll: true });
	}

	function moveResize(event) {
		if (!resizeState || event.pointerId !== resizeState.pointerId) return;
		const dx = event.clientX - resizeState.startX;
		const raw = resizeState.which === 'rail' ? resizeState.startWidth + dx : resizeState.startWidth - dx;
		applyPaneWidth(resizeState.which, raw);
	}

	function endResize(event) {
		if (!resizeState) return;
		const { splitter, pointerId, which } = resizeState;
		if (event && typeof splitter.releasePointerCapture === 'function' && pointerId !== undefined
			&& typeof splitter.hasPointerCapture === 'function' && splitter.hasPointerCapture(pointerId)) {
			splitter.releasePointerCapture(pointerId);
		}
		splitter.classList.remove('is-resizing');
		host.classList.remove('is-resizing');
		resizeState = null;
		applyPaneWidth(which, paneWidth(which));
	}

	function nudgePane(which, event) {
		if (event.key === 'Home' || event.key === 'Enter') {
			event.preventDefault();
			resetPaneWidth(which);
			return;
		}
		const step = event.shiftKey ? 40 : 16;
		const direction = which === 'rail' ? 1 : -1;
		if (event.key === 'ArrowRight') {
			event.preventDefault();
			applyPaneWidth(which, paneWidth(which) + step * direction);
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			applyPaneWidth(which, paneWidth(which) - step * direction);
		}
	}

	// ── canvas gap insert line ──────────────────────────────────────────────

	function hideGapLine() {
		if (!gapLine.hidden) gapLine.hidden = true;
		activeGap = null;
	}

	function isGapBlocked() {
		return !settings.insertLine || sourceMode || isResizing() || Boolean(pickerContext) || Boolean(libraryDrag) || Boolean(toolbar.open);
	}

	const GAP_CONTAINER_SELECTOR = '.nui-blocks-col, .nui-blocks-block:not(.nui-blocks-media), .nui-blocks-section, .nui-blocks-main';

	function flowChildren(containerEl) {
		return [...containerEl.children].filter(el => {
			if (el.hasAttribute('data-nde-chrome')) return false;
			if (el.classList.contains('nte-overlay')) return false;
			if (el.classList.contains('nui-blocks-chrome')) return false;
			if (el.hasAttribute('data-nde-trailing') && !String(el.textContent || '').trim() && !el.querySelector('img,hr,table,video,audio')) return false;
			return true;
		});
	}

	function gapGeometry(containerEl) {
		const hostRect = overlayHost.getBoundingClientRect();
		const rect = containerEl.getBoundingClientRect();
		const padLeft = cssPx(containerEl, 'paddingLeft');
		const padRight = cssPx(containerEl, 'paddingRight');
		return {
			originTop: hostRect.top,
			originLeft: hostRect.left,
			left: rect.left + padLeft - hostRect.left,
			width: Math.max(48, rect.width - padLeft - padRight)
		};
	}

	function containerDepth(el) {
		let depth = 0;
		let node = el;
		while (node && node !== surface) {
			depth += 1;
			node = node.parentElement;
		}
		return depth;
	}

	// A section's last child and the section itself end in the same place, so the
	// pointer would find two affordances stacked in one spot: one offering to
	// append a block into the section, one offering to split a section after it.
	// The section owns both — its picker already carries a block (into the
	// section) and a section (after it) — so the band covers the whole run and
	// only one line is ever drawn there.
	//
	// The line sits under the LAST BLOCK, not on the section's own edge: the
	// section's bottom margin is the gap to the next section, and drawing into it
	// left the affordance floating below the content with an odd space above it.
	function sectionEdgeBand(container, childRect, childGap) {
		if (!container.classList.contains('nui-blocks-section')) return null;
		const rect = container.getBoundingClientRect();
		const gap = cssPx(container, 'marginBlockEnd');
		return { bottom: rect.bottom + Math.max(18, gap), y: childRect.bottom + childGap / 2 };
	}

	// One affordance per block, at its bottom edge: the pointer just below a block
	// offers to insert after it. There is no top-of-block band and no midpoint
	// band — the affordance is either there or it is not, and it never changes
	// shape with proximity. The deepest container that owns the point wins, so a
	// table that ends its column still answers below its own edge.
	function findGapSlot(target, x, y) {
		const bounds = surface.getBoundingClientRect();
		if (x < bounds.left || x > bounds.right) return null;
		if (y < bounds.top - 40) return null;

		let best = null;
		for (const container of [surface, ...surface.querySelectorAll(GAP_CONTAINER_SELECTOR)]) {
			const rect = container.getBoundingClientRect();
			if (x < rect.left || x > rect.right) continue;
			if (y < rect.top) continue;
			const children = flowChildren(container);
			for (let i = 0; i < children.length; i += 1) {
				const child = children[i];
				const childRect = child.getBoundingClientRect();
				// The line sits in the middle of the block's own bottom margin, which
				// the normalized rhythm guarantees — so the affordance uses the space
				// the document already reserves instead of overlapping the block.
				const gap = cssPx(child, 'marginBlockEnd');
				const edge = i === children.length - 1 ? sectionEdgeBand(container, childRect, gap) : null;
				if (y < childRect.bottom - 4 || y > (edge ? edge.bottom : childRect.bottom + Math.max(18, gap))) continue;
				// Depth in the tree, not rect.top: a column that starts where its
				// section starts must still win over the section.
				const depth = containerDepth(container);
				if (!best || depth > best.depth) {
					best = { container, beforeEl: children[i + 1] || null, depth, y: edge ? edge.y : childRect.bottom + gap / 2 };
				}
				break;
			}
		}
		if (!best) return null;
		const geometry = gapGeometry(best.container);
		return {
			containerEl: best.container,
			beforeEl: best.beforeEl,
			y: best.y - geometry.originTop,
			left: geometry.left,
			width: geometry.width
		};
	}

	function updateGapLine(event) {
		if (isGapBlocked() || event.buttons) {
			hideGapLine();
			return;
		}
		const target = event.target;
		if (target && target.closest && target.closest('.nds-gap-line')) return;
		if (target && target.closest && target.closest('table, .nte-overlay')) {
			hideGapLine();
			return;
		}
		const slot = findGapSlot(target, event.clientX, event.clientY);
		if (!slot) {
			hideGapLine();
			return;
		}
		activeGap = {
			containerEl: slot.containerEl,
			beforeEl: slot.beforeEl
		};
		gapLine.style.top = `${Math.round(slot.y)}px`;
		gapLine.style.left = `${Math.round(slot.left)}px`;
		gapLine.style.width = `${Math.round(slot.width)}px`;
		gapLine.hidden = false;
	}

	function onCanvasPointerMove(event) {
		gapPointerEvent = event;
		if (gapFrame) return;
		const raf = typeof view.requestAnimationFrame === 'function'
			? view.requestAnimationFrame.bind(view)
			: callback => view.setTimeout(callback, 16);
		gapFrame = raf(() => {
			gapFrame = 0;
			const pending = gapPointerEvent;
			gapPointerEvent = null;
			if (pending && !destroyed) updateGapLine(pending);
		});
	}

	function cancelGapFrame() {
		if (!gapFrame) return;
		const cancel = typeof view.cancelAnimationFrame === 'function' ? view.cancelAnimationFrame : view.clearTimeout;
		cancel.call(view, gapFrame);
		gapFrame = 0;
		gapPointerEvent = null;
	}

	// ── spatial structure gutter ──────────────────────────────────────────────
	//
	// The gutter is a projection of the same live DOM the outline reads. Bars are
	// absolutely positioned inside the overlay host, so they scroll with the
	// document (no per-scroll repositioning) and never participate in layout.

	const LANE_PITCH = 12;
	const GUTTER_EDGE_GAP = 14;
	// The chain's fixed left origin, inside the canvas-wrap padding lane. The
	// gutter may render anywhere in that lane (down to -104 of the 108px
	// inset), so even with zero desk gap a deep chain compresses into it and
	// never reaches the paper.
	const LANE_START = -52;
	const GUTTER_CONTAINER_SELECTOR = '.nui-blocks-col, .nui-blocks-block:not(.nui-blocks-media), .nui-blocks-section, .nui-blocks-chrome-header, .nui-blocks-chrome-footer';
	const ELEMENT_TIERS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'table', 'hr']);

	function gutterTier(kind) {
		if (kind === 'section') return 'section';
		if (ELEMENT_TIERS.has(kind)) return 'element';
		return 'container';
	}

	function gutterLabel(entry) {
		const base = entry.label || entry.kind || 'Node';
		return entry.badge ? `${base} · ${entry.badge}` : base;
	}

	function hideGutterTip() {
		if (!gutterTip.hidden) gutterTip.hidden = true;
	}

	function placeGutterTip(clientX, clientY) {
		const hostRect = overlayHost.getBoundingClientRect();
		const width = gutterTip.offsetWidth || 120;
		const height = gutterTip.offsetHeight || 20;
		const top = clamp(clientY - hostRect.top - height / 2, 2, Math.max(2, overlayHost.clientHeight - height - 2));
		const left = clamp(clientX - hostRect.left + 14, 2, Math.max(2, overlayHost.clientWidth - width - 2));
		gutterTip.style.left = `${Math.round(left)}px`;
		gutterTip.style.top = `${Math.round(top)}px`;
	}

	function showGutterTip(tier, text, clientX, clientY, blocked) {
		gutterTip.textContent = '';
		gutterTip.classList.toggle('is-blocked', Boolean(blocked));
		const dot = make(doc, 'span', 'nds-gutter-tip-dot');
		dot.dataset.ndsTier = tier;
		const label = make(doc, 'span', 'nds-gutter-tip-label');
		label.textContent = text;
		gutterTip.append(dot, label);
		gutterTip.hidden = false;
		placeGutterTip(clientX, clientY);
	}

	function onGutterBarEnter(event) {
		const bar = event.currentTarget;
		const entry = bar._gutterEntry;
		if (!entry) return;
		if (gutterDrag && gutterDrag.dragging) return;
		setHoverTarget(entry.element);
		let x = event.clientX;
		let y = event.clientY;
		if (!x && !y) {
			const rect = bar.getBoundingClientRect();
			x = rect.right;
			y = rect.top + rect.height / 2;
		}
		showGutterTip(entry.tier, `${gutterLabel(entry)} · drag to move`, x, y);
	}

	function onGutterBarLeave() {
		if (gutterDrag) return;
		clearHoverTarget();
		hideGutterTip();
	}

	function makeGutterBar(element, entry, tier, left, selected, passive, hostRect) {
		const rect = element.getBoundingClientRect();
		const bar = doc.createElement('button');
		bar.type = 'button';
		bar.className = 'nds-gutter-bar';
		bar.dataset.ndsTier = tier;
		bar.setAttribute('data-nde-chrome', '');
		if (selected) bar.classList.add('is-selected');
		if (passive) bar.classList.add('is-passive');
		bar.style.left = `${Math.round(left)}px`;
		bar.style.top = `${Math.round(rect.top - hostRect.top)}px`;
		bar.style.height = `${Math.max(12, Math.round(rect.height))}px`;
		const label = gutterLabel(entry);
		bar.setAttribute('aria-label', passive ? `${label} (section)` : label);
		bar._gutterEntry = { element, kind: entry.kind, label: entry.label, badge: entry.badge, tier };
		bar.addEventListener('pointerenter', onGutterBarEnter);
		bar.addEventListener('mouseenter', onGutterBarEnter);
		bar.addEventListener('pointerleave', onGutterBarLeave);
		bar.addEventListener('mouseleave', onGutterBarLeave);
		bar.addEventListener('pointerdown', onGutterPointerDown);
		return bar;
	}

	function clearGutterBars() {
		for (const bar of gutterBars) bar.remove();
		gutterBars = [];
	}

	// Lanes are LEFT-ANCHORED: the chain starts in the reserved padding lane at
	// the canvas edge and grows rightward, so deeper selections spend the empty
	// reservoir instead of marching toward the document. The deepest lane keeps
	// a full pitch of clearance to the paper; when the desk gap is too small
	// (or the chain too deep) for that, the whole chain compresses left into
	// the padding lane rather than touching the paper.
	function gutterBaseLeft(rightEdge, depth) {
		const deepestLane = rightEdge - LANE_PITCH;
		return Math.max(-104, Math.min(LANE_START, deepestLane - (depth - 1) * LANE_PITCH));
	}

	function refreshGutter() {
		if (destroyed) return;
		if (gutterDrag) return;
		if (sourceMode || !settings.structureGutter) {
			clearGutterBars();
			gutter.hidden = true;
			hideGutterTip();
			return;
		}
		const anchorEl = selectedTarget && selectedTarget.element && surface.contains(selectedTarget.element)
			? selectedTarget.element
			: null;
		const chain = anchorEl
			? getObjectPath(anchorEl, surface, sourceContext).filter(entry => !entry.element.hasAttribute('data-nde-trailing'))
			: [];
		const sections = [...surface.querySelectorAll('.nui-blocks-section')];
		if (!chain.length && !sections.length) {
			clearGutterBars();
			gutter.hidden = true;
			hideGutterTip();
			return;
		}
		const hostRect = overlayHost.getBoundingClientRect();
		const surfaceRect = surface.getBoundingClientRect();
		if (!surfaceRect.width && !surfaceRect.height) return;
		const rightEdge = (surfaceRect.left - hostRect.left) - GUTTER_EDGE_GAP;
		const baseLeft = gutterBaseLeft(rightEdge, chain.length);
		const chainSet = new Set(chain.map(entry => entry.element));

		clearGutterBars();
		chain.forEach((entry, index) => {
			const tier = gutterTier(entry.kind);
			const bar = makeGutterBar(entry.element, entry, tier, baseLeft + index * LANE_PITCH, entry.element === anchorEl, false, hostRect);
			gutter.appendChild(bar);
			gutterBars.push(bar);
		});
		sections.forEach((section, index) => {
			if (chainSet.has(section)) return;
			const info = describeStudioNode(section, sourceContext, index);
			const bar = makeGutterBar(section, {
				element: section,
				kind: 'section',
				label: info.shortLabel || info.label || 'Section',
				badge: info.badge || ''
			}, 'section', baseLeft, false, true, hostRect);
			gutter.appendChild(bar);
			gutterBars.push(bar);
		});
		gutter.hidden = false;
	}

	function scheduleGutterRefresh() {
		if (destroyed || gutterFrame) return;
		const raf = typeof view.requestAnimationFrame === 'function'
			? view.requestAnimationFrame.bind(view)
			: callback => view.setTimeout(callback, 16);
		gutterFrame = raf(() => {
			gutterFrame = 0;
			if (!destroyed) refreshGutter();
		});
	}

	function cancelGutterFrame() {
		if (!gutterFrame) return;
		const cancel = typeof view.cancelAnimationFrame === 'function' ? view.cancelAnimationFrame : view.clearTimeout;
		cancel.call(view, gutterFrame);
		gutterFrame = 0;
	}

	function isGutterContainer(el) {
		if (!el) return false;
		if (el === surface || el.classList.contains('nui-blocks-main')) return true;
		return el.matches(GUTTER_CONTAINER_SELECTOR);
	}

	function gutterContainerAt(x, y, draggedEl) {
		const stack = typeof doc.elementsFromPoint === 'function'
			? doc.elementsFromPoint(x, y)
			: [doc.elementFromPoint(x, y)];
		for (const el of stack) {
			if (!el || el.nodeType !== 1 || !surface.contains(el)) continue;
			if (draggedEl && (el === draggedEl || draggedEl.contains(el))) continue;
			if (isGutterContainer(el)) return el;
		}
		return surface;
	}

	function gutterColumnsAt(x, y, draggedEl) {
		const stack = typeof doc.elementsFromPoint === 'function'
			? doc.elementsFromPoint(x, y)
			: [doc.elementFromPoint(x, y)];
		for (const el of stack) {
			if (!el || el.nodeType !== 1 || !surface.contains(el)) continue;
			if (el === draggedEl || draggedEl.contains(el)) continue;
			const cols = el.closest('.nui-blocks-columns');
			if (cols) return cols;
		}
		return null;
	}

	function gutterSlotIn(containerEl, x, y, draggedEl) {
		const horizontal = containerEl.classList.contains('nui-blocks-columns');
		const children = flowChildren(containerEl).filter(el => el !== draggedEl);
		if (!children.length) return { containerEl, beforeEl: null, horizontal };
		const point = horizontal ? x : y;
		let beforeEl = null;
		for (const child of children) {
			const rect = child.getBoundingClientRect();
			const edge = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
			if (point < edge) { beforeEl = child; break; }
		}
		return { containerEl, beforeEl, horizontal };
	}

	function isNoopGutterSlot(draggedEl, slot) {
		if (slot.beforeEl === draggedEl) return true;
		return draggedEl.parentElement === slot.containerEl && slot.beforeEl === draggedEl.nextElementSibling;
	}

	function findGutterDropSlot(draggedEl, x, y) {
		const dragKind = classifyStudioNode(draggedEl);
		if (dragKind === 'section') {
			const main = draggedEl.closest('.nui-blocks-main')
				|| [...surface.querySelectorAll('.nui-blocks-main')].pop()
				|| surface;
			const sections = [...main.children].filter(el => el.classList.contains('nui-blocks-section') && el !== draggedEl);
			let beforeEl = null;
			for (const section of sections) {
				const rect = section.getBoundingClientRect();
				if (y < rect.top + rect.height / 2) { beforeEl = section; break; }
			}
			const verdict = canMoveNode(draggedEl, main, beforeEl, surface);
			if (!verdict.allowed) return null;
			const slot = { containerEl: main, beforeEl, horizontal: false };
			return isNoopGutterSlot(draggedEl, slot) ? null : slot;
		}

		if (dragKind === 'col') {
			const colsEl = gutterColumnsAt(x, y, draggedEl) || draggedEl.parentElement;
			if (!colsEl) return null;
			const slot = gutterSlotIn(colsEl, x, y, draggedEl);
			const verdict = canMoveNode(draggedEl, slot.containerEl, slot.beforeEl, surface);
			if (!verdict.allowed) return null;
			return isNoopGutterSlot(draggedEl, slot) ? null : slot;
		}

		// Blocks, cards, columns, media, vars and leaf elements: the innermost valid
		// container under the pointer wins, and a refusal walks outward (a columns
		// node cannot sit inside a col, but it can sit beside it in the section).
		let containerEl = gutterContainerAt(x, y, draggedEl);
		let guard = 0;
		while (containerEl && guard < 12) {
			guard += 1;
			const slot = gutterSlotIn(containerEl, x, y, draggedEl);
			const verdict = canMoveNode(draggedEl, slot.containerEl, slot.beforeEl, surface);
			if (verdict.allowed && !isNoopGutterSlot(draggedEl, slot)) return slot;
			if (containerEl === surface) break;
			const parent = containerEl.parentElement;
			if (!parent || !surface.contains(parent)) break;
			if (parent === surface) {
				containerEl = surface;
			} else {
				containerEl = parent.closest(GUTTER_CONTAINER_SELECTOR) || (parent.classList.contains('nui-blocks-main') ? parent : surface);
			}
			if (containerEl === draggedEl || draggedEl.contains(containerEl)) containerEl = surface;
		}
		return null;
	}

	function renderDropIndicator(slot) {
		const hostRect = overlayHost.getBoundingClientRect();
		const containerRect = slot.containerEl.getBoundingClientRect();
		if (slot.horizontal) {
			const ref = slot.beforeEl ? slot.beforeEl.getBoundingClientRect() : null;
			const x = ref ? ref.left : containerRect.right;
			dropIndicator.style.left = `${Math.round(x - hostRect.left - 1)}px`;
			dropIndicator.style.top = `${Math.round(containerRect.top - hostRect.top)}px`;
			dropIndicator.style.width = '2px';
			dropIndicator.style.height = `${Math.max(8, Math.round(containerRect.height))}px`;
		} else {
			const y = slot.beforeEl ? slot.beforeEl.getBoundingClientRect().top : containerRect.bottom;
			dropIndicator.style.left = `${Math.round(containerRect.left - hostRect.left)}px`;
			dropIndicator.style.top = `${Math.round(y - hostRect.top - 1)}px`;
			dropIndicator.style.width = `${Math.max(12, Math.round(containerRect.width))}px`;
			dropIndicator.style.height = '2px';
		}
		dropIndicator.hidden = false;
	}

	function finishGutterDrag() {
		const drag = gutterDrag;
		gutterDrag = null;
		doc.removeEventListener('pointermove', onGutterPointerMove, true);
		doc.removeEventListener('pointerup', onGutterPointerUp, true);
		doc.removeEventListener('pointercancel', onGutterPointerCancel, true);
		doc.removeEventListener('keydown', onGutterDragKeyDown, true);
		if (!drag) return;
		const { bar, entry } = drag;
		bar.classList.remove('is-dragging');
		if (typeof bar.releasePointerCapture === 'function' && drag.pointerId !== undefined) {
			try {
				if (typeof bar.hasPointerCapture !== 'function' || bar.hasPointerCapture(drag.pointerId)) {
					bar.releasePointerCapture(drag.pointerId);
				}
			} catch {
				// A synthetic pointerdown has no capture to release.
			}
		}
		entry.element.removeAttribute('data-nde-dragging');
		host.classList.remove('is-gutter-dragging');
		gutter.classList.remove('is-dragging');
		dropIndicator.hidden = true;
		hideGutterTip();
		scheduleGutterRefresh();
	}

	function onGutterPointerDown(event) {
		if (event.button !== 0) return;
		const bar = event.currentTarget;
		const entry = bar._gutterEntry;
		if (!entry) return;
		event.preventDefault();
		event.stopPropagation();
		if (gutterDrag) finishGutterDrag();
		gutterDrag = {
			bar,
			entry,
			startX: event.clientX,
			startY: event.clientY,
			pointerId: event.pointerId,
			dragging: false,
			dropTarget: null
		};
		if (typeof bar.setPointerCapture === 'function' && event.pointerId !== undefined) {
			try {
				bar.setPointerCapture(event.pointerId);
			} catch {
				// Synthetic pointers have nothing active to capture; the document
				// listeners still receive the move/up pair.
			}
		}
		doc.addEventListener('pointermove', onGutterPointerMove, true);
		doc.addEventListener('pointerup', onGutterPointerUp, true);
		doc.addEventListener('pointercancel', onGutterPointerCancel, true);
		doc.addEventListener('keydown', onGutterDragKeyDown, true);
	}

	function onGutterPointerMove(event) {
		const drag = gutterDrag;
		if (!drag) return;
		if (drag.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
		if (!drag.dragging) {
			if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
			drag.dragging = true;
			host.classList.add('is-gutter-dragging');
			gutter.classList.add('is-dragging');
			drag.bar.classList.add('is-dragging');
			drag.entry.element.setAttribute('data-nde-dragging', 'true');
			clearHoverTarget();
			hideGapLine();
			hideInlineBar();
		}
		const slot = findGutterDropSlot(drag.entry.element, event.clientX, event.clientY);
		drag.dropTarget = slot;
		if (slot) {
			renderDropIndicator(slot);
			showGutterTip(drag.entry.tier, `Move: ${gutterLabel(drag.entry)}`, event.clientX, event.clientY);
		} else {
			dropIndicator.hidden = true;
			showGutterTip(drag.entry.tier, "Can't drop here", event.clientX, event.clientY, true);
		}
	}

	function onGutterPointerUp(event) {
		const drag = gutterDrag;
		if (!drag) return;
		if (drag.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
		const wasDragging = drag.dragging;
		const slot = drag.dropTarget;
		const entry = drag.entry;
		finishGutterDrag();
		if (!wasDragging) {
			selectNode({ element: entry.element }, { reveal: true });
			return;
		}
		if (!slot) return;
		flushInput();
		const result = moveNodeInTree(entry.element, slot.containerEl, slot.beforeEl, surface, sourceContext);
		if (!result.changed) {
			if (result.message) showNotice(result.message);
			return;
		}
		enhanceTables();
		ensureTrailingSpace();
		pushHistory();
		selectNode({ element: result.element });
		paintSelection();
		emitChange('structure');
	}

	function onGutterPointerCancel() {
		if (gutterDrag) finishGutterDrag();
	}

	function onGutterDragKeyDown(event) {
		if (event.key !== 'Escape' || !gutterDrag) return;
		event.preventDefault();
		event.stopPropagation();
		finishGutterDrag();
	}

	function containerKindOf(containerEl) {
		if (!containerEl || containerEl === surface) return 'root';
		return classifyStudioNode(containerEl) || 'root';
	}

	function openGapInsert() {
		if (!activeGap) return;
		if (pickerContext) {
			closePicker();
			return;
		}
		const containerEl = activeGap.containerEl;
		const beforeEl = activeGap.beforeEl;
		const item = {
			kind: containerKindOf(containerEl),
			element: containerEl,
			isContainer: true,
			isSectionEdge: false,
			label: 'Canvas gap'
		};
		openInsertMenu(item, { beforeEl, fromGap: true });
	}

	function applyTableAction(action) {
		const table = requireSelectedElement('table');
		flushInput();
		if (action === 'add-row') {
			const row = doc.createElement('tr');
			const template = table.querySelector('tr');
			const count = template ? template.children.length : 1;
			for (let i = 0; i < count; i += 1) {
				const cell = doc.createElement('td');
				cell.setAttribute('data-align', 'left');
				cell.appendChild(doc.createElement('br'));
				row.appendChild(cell);
			}
			const body = table.tBodies[0] || table;
			body.appendChild(row);
		} else if (action === 'add-col') {
			for (const row of table.querySelectorAll('tr')) {
				const cell = doc.createElement(row.closest('thead') ? 'th' : 'td');
				cell.setAttribute('data-align', 'left');
				cell.appendChild(doc.createElement('br'));
				row.appendChild(cell);
			}
		} else if (action === 'toggle-header') {
			if (table.tHead) {
				const headerRow = table.tHead.rows[0];
				for (const cell of [...headerRow.cells]) {
					const replacement = doc.createElement('td');
					replacement.setAttribute('data-align', cell.getAttribute('data-align') || 'left');
					replacement.innerHTML = cell.innerHTML;
					cell.replaceWith(replacement);
				}
				const body = table.tBodies[0] || table.appendChild(doc.createElement('tbody'));
				body.insertBefore(headerRow, body.firstChild);
				table.tHead.remove();
			} else {
				const firstRow = table.querySelector('tr');
				if (!firstRow) return;
				for (const cell of [...firstRow.cells]) {
					const replacement = doc.createElement('th');
					replacement.setAttribute('data-align', cell.getAttribute('data-align') || 'left');
					replacement.innerHTML = cell.innerHTML;
					cell.replaceWith(replacement);
				}
				const head = doc.createElement('thead');
				head.appendChild(firstRow);
				table.insertBefore(head, table.firstChild);
			}
		} else {
			throw new RangeError(`Unknown table action "${action}"`);
		}
		enhanceTables();
		pushHistory();
		inspectorRevision += 1;
		refreshTree();
		syncInspector();
		paintSelection();
		emitChange('table');
	}

	function convertSelection(type) {
		const element = requireSelectedElement();
		flushInput();
		if (multiSelectionBlocks.length > 1 && (type === 'ul' || type === 'ol' || type === 'blockquote' || type === 'p')) {
			const blocks = multiSelectionBlocks.filter(b => b && surface.contains(b));
			if (blocks.length > 1) {
				const multiResult = transformMultipleBlocks(surface, blocks, type, doc);
				if (multiResult && multiResult.changed) {
					multiSelectionBlocks = [];
					ensureTrailingSpace();
					pushHistory();
					const nextEl = multiResult.selectEl || (multiResult.selectRange && multiResult.selectRange.firstEl) || null;
					if (nextEl) selectNode({ element: nextEl });
					else {
						refreshTree();
						refreshBreadcrumbs();
						inspectorRevision += 1;
						syncInspector();
						paintSelection();
					}
					emitChange('convert');
					return;
				}
			}
		}
		multiSelectionBlocks = [];
		const wholeContainer = element.tagName === 'UL' || element.tagName === 'OL' || element.tagName === 'BLOCKQUOTE'
			? element
			: null;
		const result = executeDocCommand(surface, type, { blockEl: element, wholeContainer, doc });
		if (!result.changed) {
			if (result.message) showNotice(result.message);
			return;
		}
		const target = result.focusEl ? (nearestTopBlock(result.focusEl, surface) || result.focusEl) : null;
		ensureTrailingSpace();
		pushHistory();
		if (target) {
			selectNode({ element: target });
			if (result.focusEl) placeCaret(result.focusEl, result.caretOffset || 0);
		} else {
			refreshTree();
			refreshBreadcrumbs();
			inspectorRevision += 1;
			syncInspector();
			paintSelection();
		}
		emitChange('convert');
	}

	function moveSelection(direction) {
		const element = requireSelectedElement();
		const sibling = movableSibling(element, direction === 'up' ? -1 : 1);
		if (!sibling) return;
		flushInput();
		const parent = element.parentElement;
		if (direction === 'up') parent.insertBefore(element, sibling);
		else parent.insertBefore(sibling, element);
		commitMutation('move', { inspector: true });
	}

	function duplicateSelection() {
		const element = requireSelectedElement();
		flushInput();
		const result = duplicateNode(element, surface, sourceContext);
		if (!result.changed) return;
		enhanceTables();
		pushHistory();
		selectNode({ element: result.element });
		paintSelection();
		emitChange('duplicate');	}

	function deleteSelection() {
		const element = requireSelectedElement();
		flushInput();
		const result = deleteNode(element, surface, sourceContext);
		if (!result.changed) {
			if (result.message) showNotice(result.message);
			return;
		}
		selectedTarget = null;
		destroyTableEditors();
		enhanceTables();
		ensureTrailingSpace();
		pushHistory();
		const next = result.focusEl && result.focusEl.nodeType === 1 && surface.contains(result.focusEl)
			? (nearestTopBlock(result.focusEl, surface) || result.focusEl)
			: null;
		refreshTree();
		refreshBreadcrumbs();
		inspectorRevision += 1;
		if (next) {
			selectNode({ element: next });
			placeCaret(result.focusEl, 0);
		} else {
			syncInspector();
		}
		paintSelection();
		emitChange('delete');
	}

	function promoteLeafToBlock(element) {
		const wrapper = doc.createElement('div');
		wrapper.className = 'nui-blocks-block';
		wrapper.setAttribute('data-nde-kind', 'block');
		element.removeAttribute('data-mb-path');
		element.removeAttribute('data-nde-object-selected');
		element.removeAttribute('data-nde-hover-target');
		element.parentElement.insertBefore(wrapper, element);
		wrapper.appendChild(element);
		return wrapper;
	}

	function isBarePromotableLeaf(element) {
		const kind = classifyStudioNode(element);
		return Boolean(kind
			&& (kind === 'table' || kind === 'p' || /^h[1-6]$/.test(kind) || kind === 'ul' || kind === 'ol' || kind === 'blockquote')
			&& !element.closest('.nui-blocks-block'));
	}

	const inspectorCallbacks = {
		onPreset(value) {
			let element = requireSelectedElement();
			flushInput();
			let promoted = false;
			if (classifyStudioNode(element) === 'table' && element.closest('.nui-blocks-block')) {
				element = element.closest('.nui-blocks-block');
			} else if (value && isBarePromotableLeaf(element)) {
				element = promoteLeafToBlock(element);
				promoted = true;
			}
			applyNodePreset(element, value, sourceContext);
			if (promoted) {
				pushHistory();
				selectNode({ element });
				paintSelection();
				emitChange('preset');
			} else {
				commitMutation('preset');
			}
		},
		onAttr(key, value) {
			let element = requireSelectedElement();
			flushInput();
			let promoted = false;
			if (value && isBarePromotableLeaf(element)) {
				element = promoteLeafToBlock(element);
				promoted = true;
			}
			applyNodeAttr(element, key, value, sourceContext);
			if (promoted) {
				pushHistory();
				selectNode({ element });
				paintSelection();
				emitChange('attr');
			} else {
				commitMutation('attr');
			}
		},
		onColumns(options) {
			const element = requireSelectedElement('columns');
			flushInput();
			updateColumnsLayout(element, options, sourceContext);
			commitMutation('columns', { inspector: true });
		},
		onMedia(info) {
			const element = requireSelectedElement('media');
			flushInput();
			const result = updateMediaNode(element, info, sourceContext);
			if (!result.changed && result.message) {
				showNotice(result.message);
				return;
			}
			commitMutation('media');
		},
		onVar(info) {
			const element = requireSelectedElement('var');
			flushInput();
			updateVarNode(element, info, sourceContext);
			commitMutation('var');
		},
		onCodeLang(lang) {
			const element = requireSelectedElement('pre');
			flushInput();
			setCodeLanguage(element, lang);
			commitMutation('code');
		},
		onConvert(type) {
			convertSelection(type);
		},
		onFrontmatter(state) {
			frontmatterState = {
				exists: true,
				entries: Array.isArray(state.entries) ? state.entries.map(entry => ({ ...entry })) : [],
				raw: state.raw != null ? state.raw : frontmatterState.raw,
				edited: true
			};
			flushInput();
			pushHistory();
			refreshTree();
			refreshBreadcrumbs();
			syncInspector();
			emitChange('frontmatter');
		},
		onInsert(command) {
			const element = requireSelectedElement();
			insertNode(command, element);
		},
		onMove(direction) {
			moveSelection(direction);
		},
		onDuplicate() {
			duplicateSelection();
		},
		onDelete() {
			deleteSelection();
		},
		onTableAction(action) {
			applyTableAction(action);
		}
	};

	// ── inline toolbar ──────────────────────────────────────────────────────

	function setLinkMode(active) {
		linkMode = active;
		for (const [key, button] of toolbarButtons) {
			if (key === 'sep') continue;
			button.style.display = active ? 'none' : '';
		}
		const separator = toolbarButtons.get('sep');
		if (separator) separator.style.display = active ? 'none' : '';
		linkBar.style.display = active ? '' : 'none';
	}

	function syncToolbarState(saved) {
		const state = querySelectionState(surface, saved);
		for (const command of TOGGLE_COMMANDS) {
			const button = toolbarButtons.get(command);
			if (button) button.setAttribute('aria-pressed', state[command] ? 'true' : 'false');
		}
		const linkButton = toolbarButtons.get('link');
		if (linkButton) linkButton.setAttribute('aria-pressed', state.hasLink ? 'true' : 'false');
	}

	function positionInlineBar() {
		const rect = selectionRect();
		if (!rect) return;
		toolbar.open = true;
		const width = toolbar.offsetWidth || 260;
		const height = toolbar.offsetHeight || 40;
		const wrapRect = canvasWrap.getBoundingClientRect();
		const scrollLeft = canvasWrap.scrollLeft || 0;
		const scrollTop = canvasWrap.scrollTop || 0;
		const left = rect.left + rect.width / 2 - width / 2;
		let top = rect.top - height - 8;
		let below = false;
		if (rect.top - height - 8 < wrapRect.top) {
			top = rect.bottom + 8;
			below = true;
		}
		toolbar.classList.toggle('is-below', below);
		placeInCanvas(toolbar, left, top);
	}

	function showInlineBar(saved) {
		if (!saved || saved.collapsed) {
			hideInlineBar();
			return;
		}
		lastSelection = saved;
		syncToolbarState(saved);
		positionInlineBar();
	}

	function hideInlineBar() {
		// While the link field holds focus the surface selection is parked on purpose;
		// a selectionchange from the field must not tear the field down.
		if (linkMode) return;
		toolbar.open = false;
	}

	function openLinkBar() {
		const saved = saveSelection(surface) || lastSelection;
		if (!saved || saved.collapsed) return;
		lastSelection = saved;
		const state = querySelectionState(surface, saved);
		linkInput.value = state.href || '';
		linkInput.setCustomValidity('');
		setLinkMode(true);
		toolbar.open = true;
		positionInlineBar();
		linkInput.focus({ preventScroll: true });
		linkInput.select();
	}

	function closeLinkBar(restore) {
		setLinkMode(false);
		if (restore && lastSelection) {
			surface.focus({ preventScroll: true });
			restoreSelection(surface, lastSelection);
		}
	}

	function commitLink() {
		const url = linkInput.value.trim();
		if (url && UNSAFE_URL.test(url)) {
			linkInput.setCustomValidity('Unsafe URL scheme');
			linkInput.reportValidity();
			linkInput.focus({ preventScroll: true });
			return;
		}
		flushInput();
		const saved = lastSelection;
		if (!saved) {
			closeLinkBar(false);
			return;
		}
		const current = history[historyIndex];
		if (current) current.saved = saved;
		surface.focus({ preventScroll: true });
		const result = applyFormatToSelection(surface, saved, url ? 'link' : 'unlink', url || null);
		if (result.changed) {
			pushHistory(result.saved);
			emitChange('format');
		}
		closeLinkBar(false);
		positionInlineBar();
	}

	function applyInlineFormat(action) {
		if (action === 'link') {
			openLinkBar();
			return;
		}
		flushInput();
		const saved = saveSelection(surface) || lastSelection;
		if (!saved || saved.collapsed) return;
		const current = history[historyIndex];
		if (current) current.saved = saved;
		const result = applyFormatToSelection(surface, saved, action);
		if (!result.changed) return;
		pushHistory(result.saved);
		emitChange('format');
		const restored = saveSelection(surface);
		if (restored) showInlineBar(restored);
	}

	function onToolbarMouseDown(event) {
		// Cancelling mousedown (NOT pointerdown) keeps the surface selection alive
		// while the button is pressed — cancelling pointerdown also suppresses the
		// compatibility click, so the button would never fire.
		if (event.target.closest && event.target.closest('.nct-btn')) event.preventDefault();
	}

	function captureToolbarSelection(event) {
		if (!event.target.closest || !event.target.closest('.nct-btn')) return;
		const saved = saveSelection(surface);
		if (saved && !saved.collapsed) lastSelection = saved;
	}

	function onToolbarClick(event) {
		const target = event.target;
		if (!target || !target.closest) return;
		const linkAction = target.closest('[data-link-action]');
		if (linkAction) {
			if (linkAction.getAttribute('data-link-action') === 'apply') commitLink();
			else closeLinkBar(true);
			return;
		}
		const button = target.closest('.nct-btn');
		if (!button) return;
		const command = button.getAttribute('data-cmd');
		if (command) applyInlineFormat(command);
	}

	// ── block picker (modal) ────────────────────────────────────────────────
	//
	// One dialog serves `+` and `/`; the rail's Blocks tab is the same picker,
	// docked. `pickerContext` records what a pick must do: an insert target
	// (outline `+`, tree row `+`, canvas gap) or a slash command at a saved caret.

	const SLASH_COMMANDS = new Set([
		'p', 'h1', 'h2', 'h3', 'blockquote', 'ul', 'ol', 'code', 'table', 'hr',
		'section', 'columns', 'card', 'image'
	]);

	function openPicker(context) {
		pickerContext = context;
		modalPicker.setItems(context.entries);
		modalPicker.setQuery(context.query || '');
		pickerDialog.showModal();
		modalPicker.focusSearch();
	}

	function closePicker(options = {}) {
		const context = pickerContext;
		if (!context) return;
		pickerContext = null;
		if (typeof pickerDialog.isOpen === 'function' && pickerDialog.isOpen()) pickerDialog.close('cancel');
		gapLine.classList.remove('is-open');
		if (context.fromGap) hideGapLine();
		if (options.restoreCaret && context.saved) {
			surface.focus({ preventScroll: true });
			restoreSelection(surface, context.saved);
		}
	}

	function commitPicker(command) {
		const context = pickerContext;
		if (!context) return;
		closePicker();
		if (context.mode === 'slash') commitSlashCommand(command, context);
		else if (context.mode === 'library') insertFromLibrary(command);
		else pickInsert(command, context);
	}

	const EMBEDDED_DISALLOWED = new Set([
		'section', 'columns', 'col', 'card', 'block', 'note', 'warning', 'cta', 'narration', 'var', 'header', 'footer'
	]);

	function slashEntries(blockEl) {
		const scope = nearestScope(blockEl, surface);
		const container = scope.element && surface.contains(scope.element) ? scope.element : surface;
		return STUDIO_LIBRARY.filter(entry => {
			if (embedded && EMBEDDED_DISALLOWED.has(entry.command)) return false;
			return SLASH_COMMANDS.has(entry.command)
				? commandAllowed(scope.kind, entry.command)
				: containerAccepts(container, entry.command);
		});
	}

	function checkSlashTrigger() {
		if (sourceMode || pickerContext) return;
		const saved = saveSelection(surface);
		if (!saved || !saved.collapsed) return;
		const blockEl = getEditableBlocks(surface)[saved.focus.block];
		if (!blockEl || blockEl.tagName === 'PRE' || blockEl.closest('code') || blockEl.closest('table')) return;
		const textBeforeCaret = (blockEl.textContent || '').slice(0, saved.anchor.offset);
		const hit = parseSlashTrigger(textBeforeCaret);
		if (!hit) return;
		const entries = slashEntries(blockEl);
		if (!entries.length) return;
		openPicker({
			mode: 'slash',
			entries,
			query: hit.query,
			saved,
			blockEl,
			slashRange: { start: hit.start, end: hit.end }
		});
	}

	function commitSlashCommand(commandId, context) {
		// Commands the caret executor does not own (block, var, col, chrome) still
		// belong in the palette — they insert structurally after the selection.
		if (!SLASH_COMMANDS.has(commandId)) {
			insertFromLibrary(commandId);
			return;
		}
		flushInput();
		surface.focus({ preventScroll: true });
		if (context.saved) restoreSelection(surface, context.saved);
		const result = executeDocCommand(surface, commandId, {
			blockEl: context.blockEl,
			slashRange: context.slashRange,
			doc
		});
		if (!result || !result.changed) {
			if (result && result.message) showNotice(result.message);
			return;
		}
		enhanceTables();
		ensureTrailingSpace();
		pushHistory();
		const target = result.focusEl ? (nearestTopBlock(result.focusEl, surface) || result.focusEl) : null;
		if (target) selectNode({ element: target });
		if (result.focusEl) placeCaret(result.focusEl, result.caretOffset || 0);
		emitChange('command');
	}

	// ── insert (`+`) ────────────────────────────────────────────────────────

	function openInsertMenu(item, options = {}) {
		const entries = insertItemsFor(item);
		if (!entries.length) return;
		const fromGap = Boolean(options.fromGap);
		if (!fromGap) hideGapLine();
		else gapLine.classList.add('is-open');
		openPicker({
			mode: 'insert',
			entries,
			query: '',
			item,
			beforeEl: options.beforeEl || null,
			fromGap
		});
	}

	function closeInsertMenu() {
		if (pickerContext && pickerContext.mode === 'insert') closePicker();
	}

	function pickInsert(commandId, context) {
		hideGapLine();
		if (context.beforeEl) {
			insertNode(commandId, context.item.element, { beforeEl: context.beforeEl, changeType: 'structure' });
			return;
		}
		insertNode(commandId, context.item.element);
	}

	// ── block library (rail Blocks tab) ─────────────────────────────────────

	function commandLabel(command) {
		const entry = STUDIO_LIBRARY.find(candidate => candidate.command === command);
		return entry ? entry.label : command;
	}

	function containerAccepts(containerEl, command) {
		if (!containerEl) return false;
		const kind = containerKindOf(containerEl);
		const entries = insertItemsFor({
			kind,
			element: containerEl,
			isContainer: true,
			isSectionEdge: kind === 'main' || kind === 'root'
		});
		return entries.some(entry => entry.command === command);
	}

	// A pick from the library lands right after the selected object, in the
	// nearest container that accepts it — the same containment rule the tree and
	// the gutter obey, so a tile can never produce an illegal tree.
	function resolveLibraryTarget(command) {
		const anchor = selectedTarget && selectedTarget.element;
		let container = anchor && anchor.parentElement && surface.contains(anchor.parentElement)
			? anchor.parentElement
			: surface;
		let beforeEl = anchor && anchor.parentElement === container ? anchor.nextElementSibling : null;
		let guard = 0;
		while (container && guard < 12) {
			guard += 1;
			if (containerAccepts(container, command)) return { containerEl: container, beforeEl };
			if (container === surface) break;
			const parent = container.parentElement;
			if (!parent || !surface.contains(parent)) break;
			const outer = parent === surface
				? surface
				: (parent.closest(GUTTER_CONTAINER_SELECTOR) || (parent.classList.contains('nui-blocks-main') ? parent : surface));
			if (outer === container) break;
			let child = container;
			while (child && child.parentElement !== outer) child = child.parentElement;
			beforeEl = child && child.parentElement === outer ? child.nextElementSibling : null;
			container = outer;
		}
		return null;
	}

	function insertFromLibrary(command) {
		const target = resolveLibraryTarget(command);
		if (!target) {
			showNotice(`${commandLabel(command)} cannot be inserted at the current selection.`);
			return false;
		}
		return insertNode(command, target.containerEl, { beforeEl: target.beforeEl, changeType: 'structure' });
	}

	// What the Object Path + may offer: every catalogue entry the current selection
	// can actually take, resolved the same way the pick will resolve it.
	function libraryEntriesForSelection() {
		return STUDIO_LIBRARY.filter(entry => Boolean(resolveLibraryTarget(entry.command)));
	}

	function beginLibraryDrag(command) {
		libraryDrag = { command };
		host.classList.add('is-library-dragging');
		hideGapLine();
		hideInlineBar();
	}

	function endLibraryDrag() {
		libraryDrag = null;
		host.classList.remove('is-library-dragging');
		dropIndicator.hidden = true;
		hideGutterTip();
	}

	// The dragover target is the element under the pointer, so it is both cheaper
	// and more reliable than hit-testing the viewport.
	function libraryContainerAt(target, x, y) {
		const start = target && target.nodeType === 1 ? target : (target && target.parentElement);
		if (start && start !== surface && surface.contains(start)) {
			const match = start.closest(GUTTER_CONTAINER_SELECTOR) || start.closest('.nui-blocks-main');
			if (match && surface.contains(match)) return match;
			return surface;
		}
		return gutterContainerAt(x, y, null);
	}

	function findLibrarySlot(command, x, y, target) {
		let container = libraryContainerAt(target, x, y);
		let guard = 0;
		while (container && guard < 12) {
			guard += 1;
			if (containerAccepts(container, command)) {
				const slot = gutterSlotIn(container, x, y, null);
				return { containerEl: container, beforeEl: slot.beforeEl, horizontal: slot.horizontal };
			}
			if (container === surface) break;
			const parent = container.parentElement;
			if (!parent || !surface.contains(parent)) break;
			const outer = parent === surface
				? surface
				: (parent.closest(GUTTER_CONTAINER_SELECTOR) || (parent.classList.contains('nui-blocks-main') ? parent : surface));
			if (outer === container) break;
			container = outer;
		}
		return null;
	}

	function onCanvasDragOver(event) {
		// A tree row dragged onto the canvas must not become text in the document:
		// the rail owns that gesture, and its `text/plain` payload is only a label.
		if (draggedItem) {
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
			return;
		}
		if (!libraryDrag) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
		const slot = findLibrarySlot(libraryDrag.command, event.clientX, event.clientY, event.target);
		if (!slot) {
			dropIndicator.hidden = true;
			showGutterTip('container', "Can't insert here", event.clientX, event.clientY, true);
			return;
		}
		renderDropIndicator(slot);
		showGutterTip('container', `Insert: ${commandLabel(libraryDrag.command)}`, event.clientX, event.clientY);
	}

	function onCanvasDrop(event) {
		if (draggedItem) {
			event.preventDefault();
			return;
		}
		if (!libraryDrag) return;
		event.preventDefault();
		const command = libraryDrag.command;
		const slot = findLibrarySlot(command, event.clientX, event.clientY, event.target);
		endLibraryDrag();
		if (!slot) return;
		insertNode(command, slot.containerEl, { beforeEl: slot.beforeEl, changeType: 'structure' });
	}

	function onCanvasDragLeave(event) {
		if (!libraryDrag) return;
		if (event.relatedTarget && canvasWrap.contains(event.relatedTarget)) return;
		dropIndicator.hidden = true;
		hideGutterTip();
	}

	// ── caret & insertion primitives ────────────────────────────────────────

	function setCaretAt(node, offset) {
		const range = doc.createRange();
		range.setStart(node, offset);
		range.collapse(true);
		const selection = view.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
	}

	function placeCaret(element, offset) {
		if (!element || !element.isConnected) return;
		const target = Math.max(0, offset | 0);
		surface.focus({ preventScroll: true });
		const blocks = getEditableBlocks(surface);
		const index = blocks.indexOf(element);
		if (index !== -1) {
			const point = { block: index, offset: target };
			if (restoreSelection(surface, { anchor: point, focus: point, collapsed: true })) return;
		}
		const walker = doc.createTreeWalker(element, view.NodeFilter.SHOW_TEXT);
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
		if (last) {
			setCaretAt(last, last.data.length);
			return;
		}
		const range = doc.createRange();
		range.selectNodeContents(element);
		range.collapse(true);
		const selection = view.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
	}

	function blockTextLength(element) {
		let length = 0;
		for (const run of domToRuns(element)) if (!run.br) length += run.text.length;
		return length;
	}

	function placeCaretAfter(element) {
		if (!element || !element.isConnected) return;
		if (element.tagName === 'HR' || element.tagName === 'TABLE') {
			const next = element.nextElementSibling;
			const blocks = next && next.tagName !== 'HR' && next.tagName !== 'TABLE' ? getEditableBlocks(next) : [];
			if (blocks.length) {
				placeCaret(blocks[0], 0);
				return;
			}
			const paragraph = doc.createElement('p');
			paragraph.appendChild(doc.createElement('br'));
			element.parentNode.insertBefore(paragraph, element.nextSibling);
			placeCaret(paragraph, 0);
			return;
		}
		const blocks = getEditableBlocks(element);
		const target = blocks.length ? blocks[blocks.length - 1] : element;
		placeCaret(target, blockTextLength(target));
	}

	function insertInlineAtCaret(paragraph, range) {
		const fragment = doc.createDocumentFragment();
		while (paragraph.firstChild) fragment.appendChild(paragraph.firstChild);
		const anchor = fragment.lastChild;
		range.insertNode(fragment);
		if (!anchor) return;
		range.setStartAfter(anchor);
		range.collapse(true);
	}

	function splitBlockTail(blockEl, caretRange) {
		if (!blockEl.contains(caretRange.startContainer)) return null;
		const tailRange = doc.createRange();
		tailRange.selectNodeContents(blockEl);
		tailRange.setStart(caretRange.startContainer, caretRange.startOffset);
		const tail = doc.createElement('p');
		tail.appendChild(tailRange.extractContents());
		if (!tail.textContent && !tail.querySelector('img,br')) tail.appendChild(doc.createElement('br'));
		return tail;
	}

	function hasRealContent(element) {
		if ((element.textContent || '').trim() !== '') return true;
		for (const node of element.querySelectorAll('*')) {
			if (node.tagName === 'BR') continue;
			if ((node.textContent || '').trim() !== '') return true;
		}
		return false;
	}

	function pruneDeletedShells() {
		for (const li of [...surface.querySelectorAll('li')].reverse()) {
			if (!hasRealContent(li)) li.remove();
		}
		for (const list of [...surface.querySelectorAll('ul,ol')].reverse()) {
			if (!list.querySelector('li')) list.remove();
		}
	}

	// ── paste ───────────────────────────────────────────────────────────────

	function preAtCaret(node) {
		const element = node.nodeType === 1 ? node : node.parentElement;
		return element && element.closest ? element.closest('pre') : null;
	}

	function offsetInside(element, node, offset) {
		if (!element.contains(node)) return null;
		const probe = doc.createRange();
		probe.selectNodeContents(element);
		probe.setEnd(node, offset);
		return probe.toString().length;
	}

	function pasteIntoPre(pre, text) {
		const code = pre.querySelector('code') || pre;
		const selection = view.getSelection();
		if (!selection || selection.rangeCount === 0) return false;
		const range = selection.getRangeAt(0);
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

	function constrainPaste(container, scope) {
		const allowed = [];
		const collect = node => {
			const kind = classifyStudioNode(node);
			if (kind && allowsChild(scope.kind, kind)) {
				allowed.push(node);
				return;
			}
			for (const child of [...node.children]) collect(child);
		};
		for (const node of [...container.children]) collect(node);
		if (!allowed.length && container.textContent.trim()) {
			const paragraph = doc.createElement('p');
			paragraph.textContent = container.textContent.trim();
			allowed.push(paragraph);
		}
		container.replaceChildren(...allowed);
	}

	function insertPastedBlocks(temp, range) {
		const saved = saveSelection(surface);
		const blocks = getEditableBlocks(surface);
		const blockEl = saved ? blocks[saved.focus.block] || null : null;
		const nodes = [...temp.childNodes];
		if (!nodes.length) return;

		if (blockEl && temp.children.length === 1 && temp.firstElementChild.tagName === 'P') {
			insertInlineAtCaret(temp.firstElementChild, range);
			return;
		}

		if (blockEl && isEmptyParagraph(blockEl)) {
			for (const node of nodes) blockEl.parentNode.insertBefore(node, blockEl);
			blockEl.remove();
			placeCaretAfter(nodes[nodes.length - 1]);
			return;
		}

		const topBlock = blockEl ? (nearestTopBlock(blockEl, surface) || blockEl) : null;
		if (!topBlock) {
			const fragment = doc.createDocumentFragment();
			for (const node of nodes) fragment.appendChild(node);
			range.insertNode(fragment);
			placeCaretAfter(nodes[nodes.length - 1]);
			return;
		}

		if (saved.focus.offset <= 0) {
			for (const node of nodes) topBlock.parentNode.insertBefore(node, topBlock);
			placeCaretAfter(nodes[nodes.length - 1]);
			return;
		}

		if (saved.focus.offset >= blockTextLength(blockEl)) {
			let anchor = topBlock;
			for (const node of nodes) {
				anchor.parentNode.insertBefore(node, anchor.nextSibling);
				anchor = node;
			}
			placeCaretAfter(anchor);
			return;
		}

		const tail = splitBlockTail(blockEl, range);
		let anchor = topBlock;
		for (const node of nodes) {
			anchor.parentNode.insertBefore(node, anchor.nextSibling);
			anchor = node;
		}
		if (tail) anchor.parentNode.insertBefore(tail, anchor.nextSibling);
		placeCaretAfter(anchor);
	}

	function onPaste(event) {
		// The table component consumes spreadsheet/TSV paste first; re-inserting the
		// same payload through the Markdown pipeline would double it.
		if (event.defaultPrevented) return;
		if (sourceMode) return;
		event.preventDefault();
		flushInput();
		const current = history[historyIndex];
		if (current) current.saved = saveSelection(surface);

		const data = event.clipboardData;
		const html = (data && data.getData('text/html')) || '';
		const plain = ((data && data.getData('text/plain')) || '').replace(/\r\n?/g, '\n');

		const selection = view.getSelection();
		if (!selection || selection.rangeCount === 0) return;
		const range = selection.getRangeAt(0);
		if (!surface.contains(range.commonAncestorContainer)) return;

		const pre = preAtCaret(range.startContainer);
		if (pre) {
			if (pasteIntoPre(pre, plain)) {
				ensureTrailingSpace();
				pushHistory();
				emitChange('input');
			}
			return;
		}

		let markdown = '';
		let lossyPaste = false;
		if (html.trim()) {
			const body = new view.DOMParser().parseFromString(html, 'text/html').body;
			lossyPaste = Boolean(body.querySelector('style, script, iframe, object, embed, form, input, button, svg, canvas, [style]'));
			markdown = sanitizePastedHtmlToMarkdown(body);
			if (!markdown.trim() && plain.trim()) markdown = plain;
		} else {
			markdown = plain;
		}
		if (!markdown.trim()) return;

		if (!range.collapsed) {
			range.deleteContents();
			pruneDeletedShells();
		}

		const temp = doc.createElement('div');
		temp.innerHTML = markdownToHtml(markdown, { frontmatter: 'strip' });
		toEditableBlocks(temp);
		const scope = nearestScope(range.startContainer, surface);
		constrainPaste(temp, scope);
		if (!temp.firstChild) return;

		insertPastedBlocks(temp, range);
		enhanceTables();
		ensureTrailingSpace();
		pushHistory();
		emitChange('input');
		if (lossyPaste) {
			showNotice('Pasted HTML simplified to Markdown — unsupported styling or elements were dropped.');
		}
	}

	function onCut() {
		flushInput();
		const current = history[historyIndex];
		if (current) current.saved = saveSelection(surface);
	}

	// Code must not carry red spellcheck squiggles. `spellcheck` is a residue
	// attribute in nui-doc-layout.js, so stamping it never reaches the serializer.
	function stampCodeSpellcheck() {
		for (const node of surface.querySelectorAll('pre, code')) {
			if (node.getAttribute('spellcheck') !== 'false') node.setAttribute('spellcheck', 'false');
		}
	}

	// A media figure, a var definition and a divider are non-text blocks inside a
	// contenteditable surface: a plain caret click near them makes the browser park
	// the caret in a neighbouring paragraph, snapping selection away from the block.
	function selectSpecialBlock(event) {
		if (sourceMode || destroyed) return;
		const target = event.target;
		if (!target || !target.closest) return;
		const special = target.closest('figure.nui-blocks-media, dl.nui-blocks-var, hr');
		if (!special || !surface.contains(special)) return;
		if (target.closest('figcaption')) return;
		event.preventDefault();
		selectNode({ element: special });
	}

	// ── canvas events ───────────────────────────────────────────────────────

	function syncCaretSelection() {
		const saved = saveSelection(surface);
		if (!saved) return;
		const block = getEditableBlocks(surface)[saved.focus.block];
		if (!block) return;
		let top = nearestTopBlock(block, surface) || block;
		// The caret can rest in a node the tree does not model (a caption, a cell);
		// the selection belongs to the nearest node that is one.
		while (top && top !== surface && !classifyStudioNode(top)) top = top.parentElement;
		if (!top || top === surface) return;
		if (selectedTarget && selectedTarget.element === top) return;
		selectedTarget = { element: top };
		clearHoverTarget();
		paintSelection();
		refreshTree();
		refreshBreadcrumbs();
		syncInspector();
		scheduleGutterRefresh();
	}

	function onSelectionChange() {
		if (sourceMode || destroyed) return;
		// The surface must own focus: a `selectionchange` fired from the Outline, the
		// top bar or the inspector must never be read as a canvas caret.
		if (doc.activeElement !== surface && !surface.contains(doc.activeElement)) {
			hideInlineBar();
			return;
		}
		if (suppressNextSelectionSync) {
			suppressNextSelectionSync = false;
			// Only swallow a bounce from the same explicit selection; a stale flag
			// (no `selectionchange` arrived at all) must not eat a real caret move.
			if (Date.now() - lastExplicitSelectAt < 250) return;
		}
		const selection = view.getSelection();
		if (!selection || selection.rangeCount === 0 || !selection.anchorNode) {
			hideInlineBar();
			return;
		}
		if (!surface.contains(selection.anchorNode)) {
			hideInlineBar();
			return;
		}
		const saved = saveSelection(surface);
		if (!saved) {
			hideInlineBar();
			return;
		}
		if (saved.collapsed) {
			multiSelectionBlocks = [];
			hideInlineBar();
			syncCaretSelection();
		} else {
			const extent = detectSelectionExtent(surface, saved);
			if (extent.kind === 'multi-block' && Array.isArray(extent.topBlocks) && extent.topBlocks.length > 1) {
				multiSelectionBlocks = extent.topBlocks;
				selectedTarget = { element: extent.topBlocks[0] };
				clearHoverTarget();
				paintSelection();
				refreshBreadcrumbs();
				syncInspector();
				scheduleGutterRefresh();
			} else {
				multiSelectionBlocks = [];
			}
			showInlineBar(saved);
		}
	}

	function onInput() {
		for (const paragraph of surface.querySelectorAll('p[data-nde-insertion]')) {
			if (!isEmptyParagraph(paragraph)) paragraph.removeAttribute('data-nde-insertion');
		}
		ensureTrailingSpace();
		pendingInput = true;
		if (inputTimer) clearTimeout(inputTimer);
		inputTimer = setTimeout(flushInput, INPUT_FLUSH_DELAY);
		checkSlashTrigger();
		scheduleGutterRefresh();
	}

	function onTableUpdate(event) {
		const table = event.target;
		if (!table || table.tagName !== 'TABLE' || !surface.contains(table)) return;
		event.stopPropagation();
		const type = event.detail && event.detail.type;
		if (type === 'content') {
			// Cell typing already arrived as the surface's input event; the table's
			// debounce is the flush trigger, not a second change.
			flushInput();
			return;
		}
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		pendingInput = false;
		ensureTrailingSpace();
		pushHistory();
		refreshTree();
		inspectorRevision += 1;
		syncInspector();
		emitChange(type || 'table');
	}

	function onTableSelection(event) {
		if (!event.target || event.target.tagName !== 'TABLE' || !surface.contains(event.target)) return;
		// The table's own event stops here so it does not escape the studio's surface.
		// A HOST still needs to know whether a table owns the selection -- the canvas
		// uses it to yield its own editing pill -- so it is re-dispatched on the studio
		// element, where a host can listen.
		event.stopPropagation();
		host.dispatchEvent(new CustomEvent('nui-table-selection-change', {
			bubbles: true,
			composed: true,
			detail: {
				range: event.detail && event.detail.range ? { ...event.detail.range } : null,
				wholeTable: Boolean(event.detail && event.detail.wholeTable)
			}
		}));
	}

	function onKeyDown(event) {
		if (sourceMode) return;
		const target = event.target;
		if (target === surface || (target && surface.contains && surface.contains(target))) hideGapLine();
		if (target && target.closest) {
			// Native editing inside a control the studio does not own must survive:
			// the inspector's fields, the link field and any text input keep their own
			// undo stack and their own shortcuts.
			if (target.closest('.nds-inspector-body, .nds-picker, .nds-link-bar')) return;
		}
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
		if (pickerContext) return;

		const mod = event.ctrlKey || event.metaKey;
		const key = (event.key || '').toLowerCase();

		if (mod && !event.shiftKey && !event.altKey && key === 'z') {
			event.preventDefault();
			undo();
			return;
		}
		if ((mod && event.shiftKey && key === 'z') || (mod && !event.shiftKey && !event.altKey && key === 'y')) {
			event.preventDefault();
			redo();
			return;
		}

		const insideSurface = target === surface || (target && surface.contains(target));
		if (!insideSurface) return;

		if (event.key === 'Tab' && !mod && !event.altKey) {
			const block = currentBlock();
			if (block && block.tagName === 'LI') {
				event.preventDefault();
				flushInput();
				const saved = saveSelection(surface);
				const offset = saved && saved.collapsed ? saved.focus.offset : 0;
				const current = history[historyIndex];
				if (current) current.saved = saved;
				const result = event.shiftKey ? outdentListItem(block, doc) : indentListItem(block, doc);
				if (result.changed) {
					ensureTrailingSpace();
					placeCaret(result.focusEl, offset);
					pushHistory();
					emitChange('input');
				}
				return;
			}
		}

		if (mod && !event.shiftKey && !event.altKey && key === 'b') {
			event.preventDefault();
			applyInlineFormat('strong');
			return;
		}
		if (mod && !event.shiftKey && !event.altKey && key === 'i') {
			event.preventDefault();
			applyInlineFormat('em');
			return;
		}
		if (mod && !event.shiftKey && !event.altKey && key === 'e') {
			event.preventDefault();
			applyInlineFormat('code');
			return;
		}
		if (mod && !event.shiftKey && !event.altKey && key === 'k') {
			event.preventDefault();
			openLinkBar();
			return;
		}
		if (event.key === 'Escape') {
			if (linkBar.style.display !== 'none') {
				closeLinkBar(true);
				return;
			}
			hideInlineBar();
		}
	}

	function onDocumentPointerDown(event) {
		if (linkBar.style.display !== 'none' && !toolbar.contains(event.target)) closeLinkBar(false);
	}

	function onViewportChange() {
		if (toolbar.open) positionInlineBar();
		for (const api of tableEditors) api.position();
		applySurfaceScale();
		scheduleGutterRefresh();
		paintRings();
	}

	// ── source mode ─────────────────────────────────────────────────────────

	function sourceEditorValue() {
		return sourceEditor.value.replace(/\r\n|\r|\n/g, sourceEol);
	}

	function setSourceMode(active) {
		const next = Boolean(active);
		if (next === sourceMode) return;
		if (next) {
			flushInput();
			closePicker();
			closeLinkBar(false);
			hideInlineBar();
			clearHoverTarget();
			hideGapLine();
			sourceBeforeEdit = serialize();
			sourceEol = sourceBeforeEdit.includes('\r\n') ? '\r\n' : (sourceBeforeEdit.includes('\r') ? '\r' : '\n');
			sourceEditor.value = sourceBeforeEdit;
			sourceMode = true;
			sourceEditor.hidden = false;
			host.dataset.ndsSource = 'true';
			sourceToggle.button.setAttribute('aria-pressed', 'true');
			sourceToggle.button.setAttribute('aria-label', 'Return to visual editor');
			sourceToggle.button.setAttribute('title', 'Return to visual editor');
			sourceEditor.focus({ preventScroll: true });
			scheduleGutterRefresh();
			paintRings();
			return;
		}
		const nextSource = sourceEditorValue();
		const changed = nextSource !== sourceBeforeEdit;
		sourceMode = false;
		sourceEditor.hidden = true;
		delete host.dataset.ndsSource;
		sourceToggle.button.setAttribute('aria-pressed', 'false');
		sourceToggle.button.setAttribute('aria-label', 'Edit Markdown source');
		sourceToggle.button.setAttribute('title', 'Edit Markdown source');
		if (changed) {
			load(nextSource);
			emitChange('source');
		} else {
			surface.focus({ preventScroll: true });
			for (const api of tableEditors) api.position();
			scheduleGutterRefresh();
			paintRings();
		}
	}

	function isSourceMode() {
		return sourceMode;
	}

	// ── serialization & load ────────────────────────────────────────────────

	function serializeDetailed() {
		if (sourceMode) return { markdown: sourceEditorValue(), edited: true, losses: [] };
		flushInput();
		return serializeStudioDocument(surface, sourceContext, frontmatterState);
	}

	function serialize() {
		const result = serializeDetailed();
		if (result.losses.length) {
			const signature = JSON.stringify(result.losses);
			if (signature !== lastLossSignature) {
				lastLossSignature = signature;
				host.dispatchEvent(new CustomEvent('nui-doc-losses', {
					bubbles: true,
					detail: { losses: result.losses }
				}));
			}
			showNotice(`Saved with ${result.losses.length} unsupported node${result.losses.length === 1 ? '' : 's'} kept as source text.`);
		}
		return result.markdown;
	}

	function load(markdown, base = null) {
		if (typeof markdown !== 'string') throw new TypeError('load needs a Markdown string');
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		pendingInput = false;
		sourceMode = false;
		sourceEditor.hidden = true;
		delete host.dataset.ndsSource;
		sourceToggle.button.setAttribute('aria-pressed', 'false');
		closePicker();
		closeLinkBar(false);
		hideInlineBar();
		hideGapLine();
		destroyTableEditors();
		lastSelection = null;
		pendingDrop = null;
		draggedItem = null;

		surface.innerHTML = markdownToHtml(markdown, { frontmatter: 'strip', sourceMap: true, base });
		toEditableBlocks(surface);
		ensureTrailingSpace();
		sourceContext = createSourceContext(markdown, { surface });
		frontmatterState = parseStudioFrontmatter(sourceContext);
		sourceEditor.value = markdown;
		sourceBeforeEdit = markdown;
		enhanceTables();
		ensureMediaPlaceholders();
		stampCodeSpellcheck();
		lastLossSignature = '';

		history = [{
			html: snapshotHtml(),
			stateSignature: frontmatterSignature(),
			saved: null,
			frontmatterState: structuredClone(frontmatterState)
		}];
		historyIndex = 0;
		syncUndoButtons();

		selectedTarget = null;
		inspectorRevision += 1;
		inspectorKey = '';
		clearHoverTarget();
		paintSelection();
		refreshTree();
		const firstSection = surface.querySelector('.nui-blocks-section');
		if (firstSection) selectedTarget = { element: firstSection };
		else if (frontmatterState.exists) selectedTarget = { kind: 'frontmatter' };
		else {
			const firstNode = [...surface.children].find(child => classifyStudioNode(child));
			if (firstNode) selectedTarget = { element: firstNode };
		}
		paintSelection();
		refreshBreadcrumbs();
		if (selectedTarget && selectedTarget.element) {
			expandAncestors(selectedTarget.element);
			refreshTree();
		}
		syncInspector(true);
		refreshDiagnosticsBadge();
		scheduleGutterRefresh();
	}

	// ── wiring ──────────────────────────────────────────────────────────────

	on(surface, 'input', onInput);
	on(surface, 'paste', onPaste);
	on(surface, 'cut', onCut);
	on(surface, 'mousedown', selectSpecialBlock);
	on(surface, 'click', selectSpecialBlock);
	on(surface, 'nui-change', onTableUpdate);
	on(surface, 'nui-selection-change', onTableSelection);
	// Typing can empty or fill a container, and the placeholder must follow it at once —
	// a label that lingers after the first word is worse than no label.
	on(surface, 'input', () => markEmptyContainers());
	on(surface, 'click', openEmptyContainer);
	on(host, 'keydown', onKeyDown);

	on(canvasWrap, 'pointermove', onCanvasPointerMove, { passive: true });
	on(canvasWrap, 'mousemove', onCanvasPointerMove, { passive: true });
	on(canvasWrap, 'mouseleave', () => {
		if (!pickerContext || !pickerContext.fromGap) hideGapLine();
	});
	on(canvasWrap, 'scroll', () => hideGapLine(), { passive: true });

	for (const [splitter, which] of [[railSplitter, 'rail'], [inspectorSplitter, 'inspector']]) {
		on(splitter, 'pointerdown', event => beginResize(event, which));
		on(splitter, 'pointermove', moveResize);
		on(splitter, 'pointerup', endResize);
		on(splitter, 'pointercancel', endResize);
		on(splitter, 'lostpointercapture', endResize);
		on(splitter, 'dblclick', event => { event.preventDefault(); resetPaneWidth(which); });
		on(splitter, 'keydown', event => nudgePane(which, event));
	}

	on(gapLine, 'mousedown', event => event.preventDefault());
	on(gapLine, 'click', event => {
		event.preventDefault();
		openGapInsert();
	});

	on(sourceEditor, 'input', () => emitChange('source'));

	on(toolbar, 'pointerdown', captureToolbarSelection);
	on(toolbar, 'mousedown', onToolbarMouseDown);
	on(toolbar, 'click', onToolbarClick);
	on(linkInput, 'keydown', event => {
		if (event.key === 'Enter') {
			event.preventDefault();
			commitLink();
			return;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			closeLinkBar(true);
		}
	});
	on(linkInput, 'input', () => linkInput.setCustomValidity(''));

	on(railTabs, 'click', event => {
		const tab = event.target.closest && event.target.closest('.nds-rail-tab');
		if (tab) {
			setRailTab(tab.dataset.ndsTab);
			return;
		}
		if (event.target.closest && event.target.closest('.nds-rail-add')) {
			openInsertMenu({ kind: 'root', element: surface, isContainer: true });
		}
	});
	on(railTabs, 'keydown', event => {
		const ids = [...railTabButtons.keys()];
		const current = ids.indexOf(railTab);
		if (current === -1) return;
		let next = current;
		if (event.key === 'ArrowRight') next = (current + 1) % ids.length;
		else if (event.key === 'ArrowLeft') next = (current - 1 + ids.length) % ids.length;
		else if (event.key === 'Home') next = 0;
		else if (event.key === 'End') next = ids.length - 1;
		else return;
		event.preventDefault();
		setRailTab(ids[next]);
		railTabButtons.get(ids[next]).focus({ preventScroll: true });
	});

	on(canvasWrap, 'dragover', onCanvasDragOver);
	on(canvasWrap, 'drop', onCanvasDrop);
	on(canvasWrap, 'dragleave', onCanvasDragLeave);

	on(doc, 'selectionchange', onSelectionChange);
	on(doc, 'pointerdown', onDocumentPointerDown);
	on(view, 'resize', onViewportChange);
	on(view, 'scroll', onViewportChange, { capture: true, passive: true });

	const resizeObserver = typeof view.ResizeObserver === 'function'
		? new view.ResizeObserver(onViewportChange)
		: null;
	if (resizeObserver) {
		resizeObserver.observe(host);
		resizeObserver.observe(canvasWrap);
		// The surface's height is the document's, so a late image or a rewrapped
		// paragraph moves the selection ring off its block without any event firing.
		resizeObserver.observe(surface);
	}

	// ── public surface ──────────────────────────────────────────────────────

	function destroy() {
		if (destroyed) return;
		destroyed = true;
		cancelGapFrame();
		cancelGutterFrame();
		if (gutterDrag) finishGutterDrag();
		clearGutterBars();
		if (resizeState) {
			resizeState.splitter.classList.remove('is-resizing');
			host.classList.remove('is-resizing');
			resizeState = null;
		}
		hideGapLine();
		if (inputTimer) {
			clearTimeout(inputTimer);
			inputTimer = null;
		}
		if (noticeTimer) {
			clearTimeout(noticeTimer);
			noticeTimer = null;
		}
		for (const [target, type, handler, options] of listeners) target.removeEventListener(type, handler, options);
		listeners.length = 0;
		if (resizeObserver) resizeObserver.disconnect();
		if (ringObserver) ringObserver.disconnect();
		railPicker.destroy();
		modalPicker.destroy();
		destroyTableEditors();
		closePicker();
		closeProperties();
		clearHoverTarget();
		pickerContext = null;
		libraryDrag = null;
		draggedItem = null;
		pendingDrop = null;
		history = [];
		historyIndex = -1;
		host.textContent = '';
	}

	// The paper and slide tokens are derived from the settings, so they are written
	// once here rather than waiting for the first settings change.
	applySettings();
	load('');

	return {
		load,		serialize,
		serializeDetailed,
		diagnose,
		setProfile,
		getProfile: () => profile,
		setSourceMode,
		isSourceMode,
		setRailOpen,
		isRailOpen,
		setRailTab,
		getRailTab,
		setInspectorOpen,
		isInspectorOpen,
		selectNode,
		openProperties,
		showProperties,
		closeProperties,
		isPropertiesPanelOpen,
		getSettings: () => ({ ...settings }),
		setSettings(next) {
			if (!next || typeof next !== 'object') throw new TypeError('setSettings needs an object');
			if (next.fixedWidth !== undefined) settings.fixedWidth = Boolean(next.fixedWidth);
			if (next.insertLine !== undefined) settings.insertLine = Boolean(next.insertLine);
			if (next.selectionRing !== undefined) settings.selectionRing = Boolean(next.selectionRing);
			if (next.structureGutter !== undefined) settings.structureGutter = Boolean(next.structureGutter);
			if (next.paper !== undefined) {
				if (!PAPER_SIZES[next.paper]) {
					throw new RangeError(`paper must be one of ${Object.keys(PAPER_SIZES).join(', ')} — got ${JSON.stringify(next.paper)}`);
				}
				settings.paper = next.paper;
			}
			if (next.orientation !== undefined) {
				if (next.orientation !== 'portrait' && next.orientation !== 'landscape') {
					throw new RangeError(`orientation must be "portrait" or "landscape" — got ${JSON.stringify(next.orientation)}`);
				}
				settings.orientation = next.orientation;
			}
			if (next.zoom !== undefined) {
				const zoom = next.zoom === 'fit-width' || next.zoom === 'fit-height' ? next.zoom : Number(next.zoom);
				if (typeof zoom === 'number' && (!Number.isFinite(zoom) || zoom < 10 || zoom > 300)) {
					throw new RangeError(`zoom must be "fit-width", "fit-height" or a percentage between 10 and 300 — got ${JSON.stringify(next.zoom)}`);
				}
				if (typeof zoom === 'number' && Number.isNaN(zoom)) {
					throw new RangeError(`zoom must be "fit-width", "fit-height" or a percentage — got ${JSON.stringify(next.zoom)}`);
				}
				settings.zoom = zoom;
			}
			if (next.docWidth !== undefined) {
				const parsed = Number(next.docWidth);
				if (Number.isNaN(parsed)) throw new TypeError('docWidth must be a number (rem)');
				settings.docWidth = Math.min(160, Math.max(24, parsed));
			}
			applySettings();
		},
		undo,
		redo,
		getElement: () => surface,
		openInsertPicker() {
			const entries = STUDIO_LIBRARY.filter(entry => !(embedded && EMBEDDED_DISALLOWED.has(entry.command)));
			openPicker({ mode: 'library', entries, saved: saveSelection(surface) });
		},
		isPickerOpen() {
			return Boolean(pickerContext);
		},
		focusSurface(event) {
			surface.focus({ preventScroll: true });
			const sel = typeof view.getSelection === 'function' ? view.getSelection() : null;
			if (!sel) return;
			let range = null;
			if (event && typeof doc.caretRangeFromPoint === 'function') {
				range = doc.caretRangeFromPoint(event.clientX, event.clientY);
			}
			if (!range || !surface.contains(range.startContainer)) {
				range = doc.createRange();
				range.selectNodeContents(surface);
				range.collapse(true);
			}
			sel.removeAllRanges();
			sel.addRange(range);
		},
		destroy
	};
}

class NuiDocStudio extends HTMLElement {
	constructor() {
		super();
		this._studio = null;
		this._initialMarkdown = null;
	}

	connectedCallback() {
		if (this._studio) return;
		if (this._initialMarkdown === null) {
			const source = this.querySelector('script[type="text/markdown"]');
			this._initialMarkdown = source ? source.textContent : '';
		}
		this._studio = setupStudio(this);
		if (this._initialMarkdown) this._studio.load(this._initialMarkdown);
	}

	disconnectedCallback() {
		if (this._studio) {
			this._studio.destroy();
			this._studio = null;
		}
	}

	load(markdown, options = {}) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		// `base` is the document's URL: relative media destinations resolve against
		// it, the same rule a document rendered from a URL follows.
		this._studio.load(markdown, options && options.base);
	}

	serialize() {
		return this._studio ? this._studio.serialize() : '';
	}

	serializeDetailed() {
		return this._studio ? this._studio.serializeDetailed() : { markdown: '', edited: false, losses: [] };
	}

	diagnose(profile) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		return this._studio.diagnose(profile);
	}

	setProfile(profile) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		this._studio.setProfile(profile);
	}

	getProfile() {
		return this._studio ? this._studio.getProfile() : 'web';
	}

	setSourceMode(active) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		this._studio.setSourceMode(active);
	}

	isSourceMode() {
		return this._studio ? this._studio.isSourceMode() : false;
	}

	setRailOpen(open) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		this._studio.setRailOpen(open);
	}

	isRailOpen() {
		return this._studio ? this._studio.isRailOpen() : false;
	}

	setRailTab(tab) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		this._studio.setRailTab(tab);
	}

	getRailTab() {
		return this._studio ? this._studio.getRailTab() : 'outline';
	}

	setInspectorOpen(open) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		this._studio.setInspectorOpen(open);
	}

	isInspectorOpen() {
		return this._studio ? this._studio.isInspectorOpen() : false;
	}

	getSettings() {
		return this._studio ? this._studio.getSettings() : { fixedWidth: false, docWidth: 54 };
	}

	setSettings(next) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		this._studio.setSettings(next);
	}

	selectNode(target) {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		this._studio.selectNode(target);
	}

	// A host that embeds the studio has no room for the inspector rail, so the
	// properties of the selected block are reached through a floating panel
	// anchored to the block itself.
	openProperties() {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		return this._studio.openProperties();
	}

	showProperties() {
		if (!this._studio) throw new Error('nui-doc-studio is not connected');
		return this._studio.showProperties();
	}

	closeProperties() {
		if (this._studio) this._studio.closeProperties();
	}

	isPropertiesPanelOpen() {
		return this._studio ? this._studio.isPropertiesPanelOpen() : false;
	}

	undo() {
		return this._studio ? this._studio.undo() : false;
	}

	redo() {
		return this._studio ? this._studio.redo() : false;
	}

	focusSurface(event) {
		if (this._studio) this._studio.focusSurface(event);
	}

	openInsertPicker() {
		if (this._studio) this._studio.openInsertPicker();
	}

	isPickerOpen() {
		return this._studio ? this._studio.isPickerOpen() : false;
	}

	getSurfaceElement() {
		return this._studio ? this._studio.getElement() : null;
	}

	destroy() {
		if (this._studio) {
			this._studio.destroy();
			this._studio = null;
		}
	}
}

if (!customElements.get('nui-doc-studio')) {
	customElements.define('nui-doc-studio', NuiDocStudio);
}

export { NuiDocStudio };
export default NuiDocStudio;
