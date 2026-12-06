// NUI Blocks Editor addon — <nui-blocks-editor>
// Visual editor for MD-Blocks documents: sections, blocks, columns, vars,
// frontmatter, live preview (inline / hidden / own window). The component owns
// its full UI; hosts load and serialize documents through the API below.
//
// Attributes (all optional, absence = fully featured):
//   no-preview      — remove the preview pane, split divider and switcher
//   no-frontmatter  — remove the frontmatter card (doc still keeps its metadata)
//   preview         — initial mode: "inline" (default) | "hidden" | "window"
//
// API (after connect):
//   load(markdown | docModel)  — replace the document (text or parsed model)
//   loadUrl(url)                — fetch a markdown document and load it; its relative
//                                  paths resolve against that URL in every preview
//   serialize()                — document as md-blocks text
//   diagnose(profile = 'web')  — projection health of the current document
//                                  ('web' | 'print' | 'slides'); an unknown profile
//                                  throws the diagnostics engine's RangeError
//   destroy()                  — release window listeners / preview window
// Events:
//   nui-change (bubbles) — detail { doc, markdown }, fired on every edit sync
//
// Requires the host to link css/modules/nui-blocks-editor.css (addon rule:
// JS import AND CSS link). The editor never fetches or persists anything on
// its own — load/serialize is the whole storage contract.

import { nui } from '../../nui.js';
import { presetsFor, PRESETS } from '../../md-blocks-registry.js';
import { diagnoseDocument } from '../../md-blocks-diagnostics.js';
import './nui-code-editor.js';
import './nui-list.js';
import './nui-media-player.js';
import './nui-rich-text.js';

// Workspace markup, generated per instance. IDs become data-be attributes so
// two editors can coexist on one page; the popover trigger (resolved by id
// document-wide) is the one place that still needs a real id, namespaced by
// the instance uid.
const WORKSPACE_MARKUP = (cfg) => `
	<div class="editor-workspace" data-preview-mode="${cfg.preview}">
		<div class="editor-canvas-pane" data-be="pane-canvas">
			<div class="editor-blocks-header">
				<div class="editor-card-title">
					<nui-icon name="layers"></nui-icon>
					<span>Blocks</span>
				</div>
				${cfg.previewHidden ? '' : `
				<nui-button-container variant="segmented" data-be="preview-switcher">
					<nui-button state="active" data-preview="inline"><button type="button">Side by Side</button></nui-button>
					<nui-button data-preview="hidden"><button type="button">Hide Preview</button></nui-button>
					<nui-button data-preview="window"><button type="button">Own Window</button></nui-button>
				</nui-button-container>`}
				<div class="editor-actions">
					<nui-button variant="outline" size="small" data-be="health">
						<button type="button" aria-label="Projection diagnostics" title="Projection diagnostics"><nui-icon name="check_circle"></nui-icon><span data-be="health-label">Health</span></button>
					</nui-button>
					<nui-button variant="primary" size="small" data-be="copy-md">
						<button type="button">Copy Markdown</button>
					</nui-button>
				</div>
			</div>

			${cfg.frontmatter ? `
			<div class="editor-card editor-frontmatter-card">
				<div class="editor-card-header">
					<div class="editor-card-title">
						<nui-icon name="article"></nui-icon>
						<span>Document Metadata (Frontmatter)</span>
					</div>
					<nui-button variant="ghost" data-be="edit-frontmatter">
						<button type="button">Edit Meta</button>
					</nui-button>
				</div>
				<div class="editor-frontmatter-summary" data-be="frontmatter-summary">
					<span class="meta-item"><strong>Title:</strong> <span data-meta-title>Untitled Document</span></span>
					<span class="meta-chips" data-meta-chips></span>
				</div>
			</div>` : ''}

			<div class="editor-card editor-chrome-card" data-be="chrome-panel" style="display: none;">
				<div class="editor-card-header">
					<div class="editor-card-title">
						<nui-icon name="view_column"></nui-icon>
						<span>Repeating Deck Chrome (<code>repeat=header|footer</code>)</span>
					</div>
				</div>
				<div class="editor-chrome-body">
					<div class="chrome-slot" data-slot="header">
						<div class="chrome-slot-label">Header Chrome:</div>
						<input type="text" class="nui-native-input" data-be="chrome-header" placeholder="e.g. Acme Corp · Quarterly Review">
					</div>
					<div class="chrome-slot" data-slot="footer">
						<div class="chrome-slot-label">Footer Chrome:</div>
						<input type="text" class="nui-native-input" data-be="chrome-footer" placeholder="e.g. Confidential · 2026">
					</div>
				</div>
			</div>

			<div class="editor-add-strip add-top">
				<button type="button" class="add-icon-btn add-top" data-be="add-section-top" title="Add Section at Top">
					<nui-icon name="add_circle"></nui-icon>
				</button>
			</div>

			<nui-sortable class="editor-sections-container" data-be="sections-container"></nui-sortable>

			<div class="editor-add-strip add-bottom">
				<button type="button" class="add-icon-btn add-bottom" data-be="add-section-bottom" title="Add Section">
					<nui-icon name="add_circle"></nui-icon>
				</button>
			</div>
		</div>

		${cfg.previewHidden ? '' : `
		<div class="editor-split-handle" data-be="split-handle" role="separator"
			aria-orientation="vertical" aria-label="Resize editor and preview panes"
			aria-valuemin="0" aria-valuemax="100" aria-valuenow="58" tabindex="0"
			title="Drag to resize · double-click to reset"></div>

		<div class="editor-preview-pane" data-be="pane-preview">
			<nui-markdown data-be="live-preview" frontmatter="collapsed"></nui-markdown>
		</div>`}
	</div>
`;

function escapeHtml(str) {
	return String(str || '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// The media library dialog — the nui-list browse UI over a HOST-supplied set. It is a
// shared component, not per-editor state: Doc Studio opens the same picker, so it lives
// at module scope and registers on load. A host that wants this exact browser assigns it
// rather than writing one:
//   element.openMediaLibrary = ({ multiple, filterType }) =>
//     nui.components.mediaLibrary(items, { multiple, filterType })
// `filterType` narrows the set the way the call sites need: 'image' for media figures,
// 'player' for audio/video tracks, null for the icon badge. `title` names a dialog whose
// intent is neither of the built-in shapes. Returns the picked entries ([{ src, label }])
// or [] when cancelled. `multiple` switches between set picking and single picking.
function renderLibraryRow(item) {
	// Four columns, in the order nui-list's image-item variant expects:
	// id | thumbnail | name + path | variant list.
	const el = document.createElement('div');
	el.className = 'nui-list-image-item';
	el.innerHTML = `
		<div>${escapeHtml(item.id)}</div>
		<div class="image-cell"><img alt=""></div>
		<div>
			<div class="media-library-label">${escapeHtml(item.label)}</div>
			<div class="media-library-meta">${escapeHtml(item.src)}</div>
		</div>
		<div>${escapeHtml(item.variants)}</div>
	`;

	// nui-list calls `update` when it binds a row to a data index, so off-screen
	// rows never request a bitmap. The variant fades the thumb in via `.loaded`.
	// `thumb` is the host's cheap rendition; a host with one file only sets src,
	// and the tile shows that rather than requesting nothing.
	const img = el.querySelector('img');
	el.update = () => {
		img.classList.remove('loaded');
		img.onload = () => img.classList.add('loaded');
		img.src = item.thumb || item.src;
		if (img.complete) img.classList.add('loaded');
	};
	return el;
}

async function mediaLibrary(items, { multiple = true, filterType = null, title: titleOverride = null } = {}) {
	const container = document.createElement('div');
	container.className = 'media-library';
	container.style.cssText = 'flex: 1; min-height: 0; display: flex; flex-direction: column;';

	const wrapper = document.createElement('div');
	wrapper.style.cssText = 'flex: 1; min-height: 0; position: relative;';

	const listEl = document.createElement('nui-list');
	listEl.style.cssText = 'flex: 1; height: 100%;';
	wrapper.appendChild(listEl);
	container.appendChild(wrapper);

	let selected = [];
	let picked = [];

	// No dialog buttons: nui-list owns the footer (count + Clear + Add), as in
	// the CMS this is modelled on. The header supplies search and sort.
	const title = titleOverride || (filterType === 'player' ? (multiple ? 'Insert Audio / Video' : 'Choose Media Track')
		: multiple ? 'Insert Media' : 'Choose Icon');
	const { dialog, result } = await nui.components.dialog.page(
		title,
		container,
		{ contentScroll: false }
	);
	dialog.style.cssText = '--space-page-maxwidth: 720px;';

	// Nothing to add until something is picked.
	const syncAddButton = () => {
		const add = dialog.querySelector('.nui-list-footer-right button');
		if (add) add.disabled = selected.length === 0;
	};

	const addSelection = () => {
		if (!selected.length) return;
		picked = selected;
		dialog.close();
	};

	const libraryData = filterType === 'player'
		? items.filter(m => m.type === 'audio' || m.type === 'video')
		: filterType === 'image'
		? items.filter(m => m.type !== 'audio' && m.type !== 'video')
		: items;

	// The dialog has to finish layout before the list can measure a row, or the
	// list collapses to a zero-height container and renders nothing.
	customElements.whenDefined('nui-list').then(() => setTimeout(() => {
		listEl.loadData({
			data: libraryData,
			render: renderLibraryRow,
			multiple,
			search: [{ prop: 'id' }, { prop: 'label' }, { prop: 'src' }],
			sort: [
				{ label: 'Plate (A-Z)', prop: 'id' },
				{ label: 'Plate (Z-A)', prop: 'id', dir: 'desc' },
				{ label: 'Name', prop: 'label' }
			],
			footer: {
				buttons_left: [
					{ label: 'Clear', type: 'outline', fnc: () => listEl.setSelection([]) }
				],
				buttons_right: [
					{ label: multiple ? 'Add' : 'Choose', type: 'primary', fnc: addSelection }
				]
			},
			events: (ev) => {
				if (ev.type !== 'selection') return;
				selected = (listEl.getSelection(true) || []).map(item => item.data);
				syncAddButton();
			}
		});
		syncAddButton();
	}, 10));

	await result;
	return picked;
}
nui.components.mediaLibrary = mediaLibrary;

function initBlocksEditor(element, nui) {
	const { util } = nui;

	// Configuration — attributes read once at init; the element does not react
	// to attribute changes after connect.
	const cfg = {
		previewHidden: element.hasAttribute('no-preview'),
		frontmatter: !element.hasAttribute('no-frontmatter'),
		preview: element.getAttribute('preview') || 'inline'
	};
	if (cfg.previewHidden) cfg.preview = 'hidden';

	// Popover triggers are resolved by id document-wide, so they carry an
	// instance-unique prefix.
	const uid = element.dataset.beUid ||= 'be' + Math.random().toString(36).slice(2, 8);

	// One-time markup. Pages cache their wrapper, but a fresh editor element
	// always builds its own workspace.
	if (!element.dataset.beReady) {
		element.innerHTML = WORKSPACE_MARKUP(cfg);
		element.dataset.beReady = '1';
	}

	// Elements
	const be = (name) => element.querySelector(`[data-be="${name}"]`);
	const chromeHeaderInput = be('chrome-header');
	const chromeFooterInput = be('chrome-footer');
	const sectionsContainer = be('sections-container');
	const btnAddSecTop = be('add-section-top');
	const btnAddSecBottom = be('add-section-bottom');
	const btnCopyMd = be('copy-md');
	const previewSwitcher = be('preview-switcher');
	const paneCanvas = be('pane-canvas');
	const workspace = element.querySelector('.editor-workspace');
	const livePreview = be('live-preview');
	const btnEditFrontmatter = be('edit-frontmatter');
	const metaTitleDisplay = element.querySelector('[data-meta-title]');
	const metaChips = element.querySelector('[data-meta-chips]');

	// Current State
	let currentDoc = createDefaultDoc();
	// Where the loaded document lives. Its relative image paths resolve against THIS,
	// the same rule every real viewer applies (GitHub, VS Code, nui-markdown[src]).
	// Without it the preview resolved against the PAGE, so a document authored with
	// document-relative paths (`../../images/x.webp`) showed broken images here while
	// rendering correctly everywhere else — and the old fix for that, rewriting the
	// text on load, quietly rewrote the document's own portable paths into page-relative
	// ones, so the first save committed paths no other renderer could resolve.
	let docBase = null;
	let isSyncing = false;
	let previewMode = cfg.previewHidden ? 'hidden' : cfg.preview;
	let previewWindow = null;

	function createDefaultDoc() {
		// EMPTY, not a demo. Hosts load() real documents, and the editor renders
		// whatever it holds at connect time — a default with image references
		// fired requests for artwork that exists nowhere near the host's
		// document (broken-image 404s on every edit session, resolved against
		// the host's doc dir AND the app page). The showcase lives in the
		// Playground, which loads it explicitly.
		return {
			frontmatter: { title: 'Untitled Document' },
			mains: [
				{
					attrs: {},
					sections: [
						{
							attrs: { id: 'sec-1' },
							vars: [],
							nodes: [
								{
									type: 'block',
									attrs: { id: 'block-1' },
									nodes: [{ type: 'md', lines: [''] }]
								}
							]
						}
					]
				}
			]
		};
	}

	// Normalize unannotated markdown runs into explicit blocks for visual editing
	function normalizeDoc(doc) {
		if (!doc || !doc.mains) return doc;
		const fm = doc.frontmatter;
		if (fm && typeof fm.raw === 'string' && fm.data && typeof fm.data === 'object' && !Array.isArray(fm.data)
			&& Number.isInteger(fm.line) && Number.isInteger(fm.endLine)) {
			doc.frontmatter = fm.data;
		}
		for (const main of doc.mains) {
			for (const sec of main.sections || []) {
				const newNodes = [];
				for (const n of sec.nodes || []) {
					if (n.type === 'md') {
						newNodes.push({
							type: 'block',
							attrs: { id: generateId('b') },
							nodes: [n]
						});
					} else {
						newNodes.push(n);
					}
				}
				sec.nodes = newNodes;
			}
		}
		return doc;
	}

	// ── Chrome Inputs for Slides ──
	// The panel that shows these starts hidden and has no trigger since the Target
	// select was removed (it was that select's only effect). The editing itself still
	// works — unhide the panel to use it.
	function updateChromeFromDoc() {
		const main = currentDoc.mains?.[0];
		if (!main) return;
		let headerBlock = null;
		let footerBlock = null;
		for (const sec of main.sections || []) {
			for (const n of sec.nodes || []) {
				if (n.type === 'block' && n.attrs?.repeat === 'header') headerBlock = n;
				if (n.type === 'block' && n.attrs?.repeat === 'footer') footerBlock = n;
			}
		}
		if (chromeHeaderInput) {
			chromeHeaderInput.value = headerBlock ? getBlockText(headerBlock) : '';
		}
		if (chromeFooterInput) {
			chromeFooterInput.value = footerBlock ? getBlockText(footerBlock) : '';
		}
	}

	function applyChromeToDoc() {
		const main = currentDoc.mains?.[0];
		if (!main || !main.sections?.length) return;
		const sec = main.sections[0];
		for (const s of main.sections) {
			s.nodes = (s.nodes || []).filter(n => !(n.type === 'block' && (n.attrs?.repeat === 'header' || n.attrs?.repeat === 'footer')));
		}
		const headVal = chromeHeaderInput?.value?.trim();
		const footVal = chromeFooterInput?.value?.trim();
		if (headVal) {
			sec.nodes.unshift({
				type: 'block',
				attrs: { repeat: 'header' },
				nodes: [{ type: 'md', lines: [headVal] }]
			});
		}
		if (footVal) {
			sec.nodes.push({
				type: 'block',
				attrs: { repeat: 'footer' },
				nodes: [{ type: 'md', lines: [footVal] }]
			});
		}
		syncToOutputs();
	}

	chromeHeaderInput?.addEventListener('input', applyChromeToDoc);
	chromeFooterInput?.addEventListener('input', applyChromeToDoc);

	// ── Frontmatter Management ──
	function updateFrontmatterSummary() {
		const fm = currentDoc.frontmatter || {};
		if (metaTitleDisplay) {
			metaTitleDisplay.textContent = fm.title || 'Untitled Document';
		}
		if (metaChips) {
			metaChips.innerHTML = '';
			const chips = [];
			if (fm.lang) chips.push(String(fm.lang));
			if (Array.isArray(fm.authors) && fm.authors.length) {
				chips.push(`${fm.authors.length} author${fm.authors.length === 1 ? '' : 's'}`);
			}
			if (Array.isArray(fm.tags) && fm.tags.length) chips.push(fm.tags.join(' · '));
			if (fm.series) chips.push(`series: ${fm.series}`);
			if (fm.modified) chips.push(`modified ${fm.modified}`);
			for (const text of chips) {
				const s = document.createElement('span');
				s.className = 'meta-chip';
				s.textContent = text;
				metaChips.appendChild(s);
			}
		}
	}

	// ── Frontmatter Editor ──
	// Generic, shape-driven editor in a page-mode nui-dialog — works on ANY
	// YAML frontmatter, no key-name assertions. Supported data shapes:
	// - string → nui-input (date input for ISO YYYY-MM-DD, auto-resizing nui-textarea for multiline)
	// - number → number input
	// - boolean → nui-checkbox
	// - null → text input writing null back when empty
	// - list of scalars → nui-tag-input
	// - single map (object) → interactive key-value map widget
	// - list of maps (entries) → structured cards with key-value grid
	// - deep/mixed fallback → mini YAML textarea
	// - Raw YAML mode → full-fidelity YAML document editor with round-trip parsing

	const FM_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
	const FM_LONG_TEXT = 80;

	function fmHumanize(key) {
		return String(key).replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
	}

	function fmPopulate(scope) {
		for (const host of scope.querySelectorAll('nui-select')) {
			if (!host._fmItems) continue;
			host.setItems(host._fmItems);
			if (host._fmValue) host.setValue(host._fmValue);
			delete host._fmItems;
			delete host._fmValue;
		}
		for (const host of scope.querySelectorAll('nui-tag-input')) {
			if (!host._fmTags) continue;
			for (const t of host._fmTags) host.addTag(t);
			delete host._fmTags;
		}
	}

	function fmIconButton(icon, title, onClick) {
		const host = document.createElement('nui-button');
		host.setAttribute('variant', 'icon');
		host.innerHTML = `<button type="button" title="${title}" aria-label="${title}"><nui-icon name="${icon}"></nui-icon></button>`;
		host.addEventListener('click', (e) => {
			e.stopPropagation();
			onClick();
		});
		return host;
	}

	function fmInput(type, value, opts = {}) {
		const host = document.createElement('nui-input');
		host.dataset.kind = opts.kind || 'string';
		const input = document.createElement('input');
		input.type = type;
		input.value = value ?? '';
		if (opts.placeholder) input.placeholder = opts.placeholder;
		if (opts.step) input.step = opts.step;
		host.appendChild(input);
		if (opts.nullWhenEmpty) host.dataset.nullWhenEmpty = '1';
		return host;
	}

	function fmTextarea(value, opts = {}) {
		const host = document.createElement('nui-textarea');
		host.dataset.kind = opts.kind || 'string';
		if (opts.autoResize) host.setAttribute('auto-resize', '');
		const ta = document.createElement('textarea');
		ta.rows = opts.rows || 3;
		ta.value = value ?? '';
		ta.spellcheck = false;
		if (opts.mono) ta.className = 'fm-raw';
		host.appendChild(ta);
		return host;
	}

	function fmMapWidget(mapObj = {}) {
		const wrap = document.createElement('div');
		wrap.className = 'fm-map-container';
		wrap.dataset.kind = 'map';

		const rowsWrap = document.createElement('div');
		rowsWrap.className = 'fm-map-rows';
		wrap.appendChild(rowsWrap);

		function addRow(k = '', v = '') {
			const row = document.createElement('div');
			row.className = 'fm-map-row';
			row.innerHTML = `
				<div class="fm-map-key"><nui-input><input type="text" placeholder="key" value="${k}" data-map-key></nui-input></div>
				<div class="fm-map-val"><nui-input><input type="text" placeholder="value" value="${v ?? ''}" data-map-val></nui-input></div>
			`;
			row.appendChild(fmIconButton('close', 'Remove property', () => row.remove()));
			rowsWrap.appendChild(row);
		}

		for (const [k, v] of Object.entries(mapObj)) {
			addRow(k, typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''));
		}

		const addRowEl = document.createElement('div');
		addRowEl.className = 'fm-map-add-row';
		addRowEl.innerHTML = `
			<div class="fm-map-key"><nui-input><input type="text" placeholder="new property" data-new-prop-k></nui-input></div>
			<div class="fm-map-val"><nui-input><input type="text" placeholder="value" data-new-prop-v></nui-input></div>
		`;
		const addBtn = fmIconButton('add', 'Add property', () => {
			const kInp = addRowEl.querySelector('[data-new-prop-k]');
			const vInp = addRowEl.querySelector('[data-new-prop-v]');
			const k = kInp.value.trim();
			if (!k) return;
			addRow(k, vInp.value);
			kInp.value = '';
			vInp.value = '';
		});
		addRowEl.appendChild(addBtn);
		wrap.appendChild(addRowEl);

		return wrap;
	}

	function fmEntriesWidget(entries = [], fieldKey = '') {
		const wrap = document.createElement('div');
		wrap.className = 'fm-entries';
		wrap.dataset.kind = 'entries';

		let keys = [...new Set(entries.flatMap((e) => Object.keys(e || {})))];
		if (keys.length === 0) keys = ['name', 'role'];

		function collectCurrentEntries() {
			const list = [];
			for (const row of wrap.querySelectorAll('.fm-table-row')) {
				const item = {};
				for (const inp of row.querySelectorAll('[data-entry-key]')) {
					const k = inp.dataset.entryKey;
					const v = inp.querySelector('input')?.value;
					if (v !== undefined) item[k] = v;
				}
				list.push(item);
			}
			return list;
		}

		function renderTable(list) {
			wrap.innerHTML = '';

			const table = document.createElement('div');
			table.className = 'fm-entries-table';

			// Header row
			const headRow = document.createElement('div');
			headRow.className = 'fm-table-header';

			keys.forEach((k) => {
				const col = document.createElement('div');
				col.className = 'fm-col-header';
				col.innerHTML = `
					<span class="fm-col-title" title="Click to rename property">${fmHumanize(k)}</span>
					<button type="button" class="fm-col-del" title="Remove property '${k}'" aria-label="Remove property ${k}">×</button>
				`;
				// Inline rename on click
				const titleSpan = col.querySelector('.fm-col-title');
				titleSpan.addEventListener('click', () => {
					const inp = document.createElement('input');
					inp.type = 'text';
					inp.value = k;
					inp.className = 'fm-col-rename-inp';
					titleSpan.replaceWith(inp);
					inp.focus();
					inp.select();

					const commitRename = () => {
						const nk = inp.value.trim();
						if (!nk || nk === k) {
							inp.replaceWith(titleSpan);
							return;
						}
						if (keys.includes(nk)) {
							nui.components.banner.show({
								content: `Property '${nk}' already exists.`,
								priority: 'warning',
								autoClose: 3000
							});
							inp.replaceWith(titleSpan);
							return;
						}
						const current = collectCurrentEntries();
						const idx = keys.indexOf(k);
						if (idx !== -1) keys[idx] = nk;
						current.forEach((item) => {
							if (k in item) {
								item[nk] = item[k];
								delete item[k];
							}
						});
						renderTable(current);
					};

					inp.addEventListener('blur', commitRename, { once: true });
					inp.addEventListener('keydown', (e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							inp.removeEventListener('blur', commitRename);
							commitRename();
						} else if (e.key === 'Escape') {
							inp.removeEventListener('blur', commitRename);
							inp.replaceWith(titleSpan);
						}
					});
				});

				// Delete column
				col.querySelector('.fm-col-del').addEventListener('click', () => {
					if (keys.length <= 1) {
						nui.components.banner.show({
							content: 'Cannot remove the only property column.',
							priority: 'warning',
							autoClose: 2500
						});
						return;
					}
					const current = collectCurrentEntries();
					keys = keys.filter((key) => key !== k);
					current.forEach((item) => { delete item[k]; });
					renderTable(current);
				});
				headRow.appendChild(col);
			});

			const colActions = document.createElement('div');
			colActions.className = 'fm-col-actions-header';
			headRow.appendChild(colActions);

			table.appendChild(headRow);

			// Rows
			const rowsContainer = document.createElement('div');
			rowsContainer.className = 'fm-table-rows';

			function addRow(entry = {}) {
				const row = document.createElement('div');
				row.className = 'fm-table-row';

				for (const k of keys) {
					const cell = document.createElement('div');
					cell.className = 'fm-table-cell';
					const inp = fmInput('text', entry[k] ?? '');
					delete inp.dataset.kind;
					inp.dataset.entryKey = k;
					cell.appendChild(inp);
					row.appendChild(cell);
				}

				const actionCell = document.createElement('div');
				actionCell.className = 'fm-table-cell-actions';
				actionCell.appendChild(fmIconButton('close', 'Remove item', () => {
					if (rowsContainer.children.length > 1) {
						row.remove();
					} else {
						row.querySelectorAll('input').forEach((i) => { i.value = ''; });
					}
				}));
				row.appendChild(actionCell);

				rowsContainer.appendChild(row);
			}

			list.forEach((e) => addRow(e && typeof e === 'object' ? e : {}));
			table.appendChild(rowsContainer);

			// Footer with Add Item and Add Property
			const footer = document.createElement('div');
			footer.className = 'fm-table-footer';

			const addBtn = document.createElement('nui-button');
			addBtn.setAttribute('variant', 'outline');
			addBtn.setAttribute('size', 'small');
			addBtn.innerHTML = '<button type="button"><nui-icon name="add"></nui-icon>Add Item</button>';
			addBtn.addEventListener('click', () => {
				addRow({});
			});
			footer.appendChild(addBtn);

			const addPropGroup = document.createElement('div');
			addPropGroup.className = 'fm-add-prop-group';
			addPropGroup.innerHTML = `
				<nui-input><input type="text" placeholder="Add property (e.g. bio)" data-new-prop-input></nui-input>
				<nui-button variant="outline" size="small"><button type="button"><nui-icon name="add"></nui-icon>Add Property</button></nui-button>
			`;
			const propInput = addPropGroup.querySelector('input');
			const propBtn = addPropGroup.querySelector('button');
			const handleAddProp = () => {
				const nk = propInput.value.trim();
				if (!nk) return;
				if (keys.includes(nk)) {
					nui.components.banner.show({
						content: `Property '${nk}' already exists.`,
						priority: 'warning',
						autoClose: 3000
					});
					return;
				}
				const current = collectCurrentEntries();
				keys.push(nk);
				current.forEach((item) => {
					if (!(nk in item)) item[nk] = '';
				});
				renderTable(current);
			};
			propBtn.addEventListener('click', handleAddProp);
			propInput.addEventListener('keydown', (e) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					handleAddProp();
				}
			});
			footer.appendChild(addPropGroup);
			table.appendChild(footer);

			wrap.appendChild(table);
		}

		renderTable(entries.length ? entries : [{}]);
		return wrap;
	}

	function fmBuildField(key, value) {
		const row = document.createElement('div');
		row.className = 'fm-field';
		row.dataset.key = key;

		let widget;
		let typeLabel = 'TEXT';
		let kind = 'string';

		if (typeof value === 'string' && FM_DATE_RE.test(value)) {
			widget = fmInput('date', value);
			typeLabel = 'DATE';
			kind = 'date';
		} else if (typeof value === 'string' && (value.includes('\n') || value.length > FM_LONG_TEXT)) {
			widget = fmTextarea(value, { rows: 2, autoResize: true });
			typeLabel = 'TEXT';
			kind = 'multiline';
		} else if (typeof value === 'string') {
			widget = fmInput('text', value);
			typeLabel = 'TEXT';
			kind = 'string';
		} else if (value === null || value === undefined) {
			widget = fmInput('text', '', { placeholder: '(null / empty)', nullWhenEmpty: true });
			typeLabel = 'NULL';
			kind = 'string';
		} else if (typeof value === 'number') {
			widget = fmInput('number', value, { step: 'any' });
			widget.dataset.kind = 'number';
			typeLabel = 'NUMBER';
			kind = 'number';
		} else if (typeof value === 'boolean') {
			widget = document.createElement('nui-checkbox');
			widget.dataset.kind = 'boolean';
			const cb = document.createElement('input');
			cb.type = 'checkbox';
			cb.checked = value;
			const lb = document.createElement('label');
			lb.textContent = value ? 'True' : 'False';
			cb.addEventListener('change', () => { lb.textContent = cb.checked ? 'True' : 'False'; });
			widget.append(cb, lb);
			typeLabel = 'BOOL';
			kind = 'boolean';
		} else if (Array.isArray(value) && value.every((v) => v === null || typeof v !== 'object')) {
			widget = document.createElement('nui-tag-input');
			widget.dataset.kind = 'list';
			widget.setAttribute('editable', '');
			widget.setAttribute('placeholder', 'Add item…');
			widget._fmTags = value.filter((v) => v !== null && v !== undefined).map(String);
			typeLabel = 'TAGS';
			kind = 'list';
		} else if (Array.isArray(value) && value.every((v) => v !== null && typeof v === 'object' && !Array.isArray(v))) {
			widget = fmEntriesWidget(value, key);
			typeLabel = 'OBJECTS';
			kind = 'entries';
		} else if (typeof value === 'object' && !Array.isArray(value)) {
			widget = fmMapWidget(value);
			typeLabel = 'OBJECT';
			kind = 'map';
		} else {
			widget = fmTextarea(util.serializeYaml(value), { kind: 'yaml', rows: 4, mono: true });
			typeLabel = 'YAML';
			kind = 'yaml';
		}

		widget.dataset.kind = kind;

		const header = document.createElement('div');
		header.className = 'fm-field-header';

		const labelGroup = document.createElement('div');
		labelGroup.className = 'fm-field-label-group';

		const lbl = document.createElement('span');
		lbl.className = 'fm-field-label';
		lbl.textContent = fmHumanize(key);
		labelGroup.appendChild(lbl);

		if (fmHumanize(key).toLowerCase() !== key.toLowerCase()) {
			const raw = document.createElement('span');
			raw.className = 'fm-field-rawkey';
			raw.textContent = key;
			labelGroup.appendChild(raw);
		}

		const pill = document.createElement('span');
		pill.className = 'fm-field-type-pill';
		pill.textContent = typeLabel;
		labelGroup.appendChild(pill);

		header.appendChild(labelGroup);

		const actions = document.createElement('div');
		actions.className = 'fm-field-actions';
		actions.appendChild(fmIconButton('close', 'Remove field', () => row.remove()));
		header.appendChild(actions);

		row.appendChild(header);

		const body = document.createElement('div');
		body.className = 'fm-field-body';
		body.appendChild(widget);
		row.appendChild(body);

		return row;
	}

	function fmCollect(fieldsEl) {
		const out = {};
		for (const row of fieldsEl.querySelectorAll(':scope > .fm-field')) {
			const key = row.dataset.key;
			const w = row.querySelector('.fm-field-body > [data-kind]');
			if (!w) continue;
			switch (w.dataset.kind) {
				case 'string': {
					let v = w.querySelector('input')?.value ?? '';
					if (w.dataset.nullWhenEmpty && v.trim() === '') v = null;
					out[key] = v;
					break;
				}
				case 'multiline': {
					out[key] = w.querySelector('textarea')?.value ?? '';
					break;
				}
				case 'date': {
					out[key] = w.querySelector('input')?.value ?? '';
					break;
				}
				case 'number': {
					const v = w.querySelector('input')?.value ?? '';
					out[key] = v.trim() === '' ? null : Number(v);
					break;
				}
				case 'boolean': {
					out[key] = w.querySelector('input')?.checked ?? false;
					break;
				}
				case 'list': {
					const inp = w.querySelector('input');
					if (inp && inp.value.trim() && w.addTag) {
						w.addTag(inp.value.trim());
						inp.value = '';
					}
					out[key] = w.getValues ? w.getValues() : [];
					break;
				}
				case 'map': {
					const map = {};
					for (const r of w.querySelectorAll('.fm-map-row')) {
						const k = r.querySelector('[data-map-key]')?.value.trim();
						const v = r.querySelector('[data-map-val]')?.value;
						if (k) map[k] = v;
					}
					out[key] = map;
					break;
				}
				case 'entries': {
					const list = [];
					for (const row of w.querySelectorAll('.fm-table-row')) {
						const entry = {};
						for (const inp of row.querySelectorAll('[data-entry-key]')) {
							const k = inp.dataset.entryKey;
							const val = inp.querySelector('input')?.value;
							if (val !== undefined && val !== '') {
								entry[k] = val;
							}
						}
						if (Object.keys(entry).length > 0) {
							list.push(entry);
						}
					}
					out[key] = list;
					break;
				}
				case 'yaml': {
					try {
						out[key] = util.parseYaml(w.querySelector('textarea')?.value ?? '');
					} catch {
						out[key] = null;
					}
					break;
				}
			}
		}
		return out;
	}

	function fmIsMap(v) {
		return v !== null && typeof v === 'object' && !Array.isArray(v);
	}

	async function openFrontmatterEditor({ rawYaml = null } = {}) {
		let draft = rawYaml === null ? structuredClone(currentDoc.frontmatter || {}) : null;

		const { dialog, main, result } = await nui.components.dialog.page('Document Metadata', '', {
			buttons: [
				{ label: 'Cancel', value: 'cancel', type: 'outline' },
				{ label: 'Save', value: 'save', type: 'primary' }
			]
		});
		dialog.el('dialog').classList.add('fm-editor-dialog');

		const container = document.createElement('div');
		container.className = 'fm-editor';
		container.innerHTML = `
			<div class="fm-toolbar">
				<nui-button-container variant="segmented">
					<nui-button ${rawYaml === null ? 'state="active"' : ''} data-fm-mode="structured">
						<button type="button">Structured</button>
					</nui-button>
					<nui-button ${rawYaml !== null ? 'state="active"' : ''} data-fm-mode="raw">
						<button type="button">Raw YAML</button>
					</nui-button>
				</nui-button-container>
			</div>
			<div class="fm-fields"></div>
			<div class="fm-add-row">
				<div class="fm-add-key"><nui-input><input type="text" placeholder="New field name (e.g. category)" data-fm-new-key></nui-input></div>
				<div class="fm-add-type"><nui-select data-fm-new-type><select></select></nui-select></div>
				<nui-button variant="outline" size="small" data-fm-add><button type="button"><nui-icon name="add"></nui-icon>Add Field</button></nui-button>
			</div>`;
		main.appendChild(container);

		const fieldsEl = container.querySelector('.fm-fields');
		const addRowEl = container.querySelector('.fm-add-row');
		const btnStructured = container.querySelector('[data-fm-mode="structured"]');
		const btnRaw = container.querySelector('[data-fm-mode="raw"]');
		const typeSelect = container.querySelector('[data-fm-new-type]');
		typeSelect.setItems([
			{ value: 'text', label: 'Text (Single line)' },
			{ value: 'multiline', label: 'Long Text (Multiline)' },
			{ value: 'date', label: 'Date (YYYY-MM-DD)' },
			{ value: 'number', label: 'Number' },
			{ value: 'boolean', label: 'Boolean (True / False)' },
			{ value: 'list', label: 'List of Tags' },
			{ value: 'map', label: 'Object (Key-Value)' },
			{ value: 'entries', label: 'List of Objects' }
		]);

		let rawMode = rawYaml !== null;

		const rawTextarea = () => fieldsEl.querySelector('.fm-raw');

		function renderStructured() {
			fieldsEl.innerHTML = '';
			for (const [key, value] of Object.entries(draft)) {
				fieldsEl.appendChild(fmBuildField(key, value));
			}
			fmPopulate(fieldsEl);
		}

		function renderRaw(yamlText) {
			fieldsEl.innerHTML = '';
			const rawWrap = document.createElement('div');
			rawWrap.className = 'fm-raw-container';
			rawWrap.appendChild(fmTextarea(yamlText ?? util.serializeYaml(draft), { mono: true }));
			fieldsEl.appendChild(rawWrap);
			rawTextarea().focus();
		}

		function setMode(mode) {
			if (mode === 'raw') {
				if (!rawMode) {
					draft = fmCollect(fieldsEl);
					rawMode = true;
					btnStructured.removeAttribute('state');
					btnRaw.setAttribute('state', 'active');
					addRowEl.style.display = 'none';
					renderRaw();
				}
			} else {
				if (rawMode) {
					const rawText = rawTextarea().value;
					let parsed;
					try {
						parsed = util.parseYaml(rawText);
					} catch (err) {
						nui.components.banner.show({
							content: `YAML parse error: ${err.message}`,
							priority: 'alert',
							autoClose: 4000
						});
						return;
					}
					if (!fmIsMap(parsed)) {
						nui.components.banner.show({
							content: 'Frontmatter must be a YAML map (key-value pairs) — staying in raw mode.',
							priority: 'alert',
							autoClose: 4000
						});
						return;
					}
					draft = parsed;
					rawMode = false;
					btnRaw.removeAttribute('state');
					btnStructured.setAttribute('state', 'active');
					addRowEl.style.display = '';
					renderStructured();
				}
			}
		}

		btnStructured.addEventListener('click', () => setMode('structured'));
		btnRaw.addEventListener('click', () => setMode('raw'));

		container.querySelector('[data-fm-add]').addEventListener('click', () => {
			if (rawMode) return;
			const keyInput = container.querySelector('[data-fm-new-key]');
			const key = keyInput.value.trim();
			if (!key) return;
			draft = fmCollect(fieldsEl);
			if (key in draft) {
				nui.components.banner.show({
					content: `Field "${key}" already exists.`,
					priority: 'warning',
					autoClose: 3000
				});
				return;
			}
			const type = typeSelect.getValue();
			if (type === 'date') {
				const d = new Date();
				draft[key] = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
			} else if (type === 'multiline') {
				draft[key] = '';
			} else if (type === 'number') {
				draft[key] = 0;
			} else if (type === 'boolean') {
				draft[key] = false;
			} else if (type === 'list') {
				draft[key] = [];
			} else if (type === 'map') {
				draft[key] = {};
			} else if (type === 'entries') {
				draft[key] = [{ id: '', role: '' }];
			} else {
				draft[key] = '';
			}
			renderStructured();
			keyInput.value = '';
			const newField = fieldsEl.querySelector(`.fm-field[data-key="${key}"]`);
			if (newField) newField.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
		});

		if (rawMode) {
			addRowEl.style.display = 'none';
			renderRaw(rawYaml);
		} else {
			renderStructured();
		}

		// Validation on Save before dialog closes
		const saveNativeBtn = dialog.querySelector('footer button[data-value="save"]') ||
			[...dialog.querySelectorAll('footer button')].find((b) => b.textContent.trim() === 'Save');
		if (saveNativeBtn) {
			saveNativeBtn.addEventListener('click', (e) => {
				if (rawMode) {
					const rawText = rawTextarea().value;
					let parsed;
					try {
						parsed = util.parseYaml(rawText);
					} catch (err) {
						e.stopImmediatePropagation();
						nui.components.banner.show({
							content: `YAML parse error: ${err.message}`,
							priority: 'alert',
							autoClose: 4000
						});
						return;
					}
					if (!fmIsMap(parsed)) {
						e.stopImmediatePropagation();
						nui.components.banner.show({
							content: 'Frontmatter must be a YAML map — not saved.',
							priority: 'alert',
							autoClose: 4000
						});
						return;
					}
				}
			}, true);
		}

		result.then((value) => {
			if (value !== 'save') return;
			let next;
			if (rawMode) {
				const rawText = rawTextarea().value;
				const parsed = util.parseYaml(rawText);
				if (!fmIsMap(parsed)) return;
				next = parsed;
			} else {
				next = fmCollect(fieldsEl);
			}
			currentDoc.frontmatter = next;
			updateFrontmatterSummary();
			syncToOutputs();
		});
	}

	btnEditFrontmatter?.addEventListener('click', () => openFrontmatterEditor());

	// Sections reorder by drag — the container is a nui-sortable in the page
	// markup; on commit the DOM order is mirrored into the data (commitSortOrder).
	// Block lists and column contents get the same wiring at render time.
	sectionsContainer.addEventListener('nui-sortable-change', () => {
		const main = currentDoc.mains?.[0];
		if (main) commitSortOrder(sectionsContainer, main, 'sections');
	});

	// ── Render Sections Canvas ──
	function renderVisualEditor() {
		sectionsContainer.innerHTML = '';
		const main = currentDoc.mains?.[0];
		if (!main || !main.sections) return;

		updateFrontmatterSummary();
		updateChromeFromDoc();

		main.sections.forEach((sec, sIdx) => {
			const hero = isHeroSection(sec);
			const secEl = document.createElement('nui-sortable-item');
			secEl.className = 'editor-section-card' + (hero ? ' section-hero' : '');
			secEl.dataset.nodeIndex = sIdx;

			// Header
			const header = document.createElement('div');
			header.className = 'section-card-header';

			const titleGroup = document.createElement('div');
			titleGroup.className = 'section-title-group';
			titleGroup.innerHTML = `
				<span class="drag-handle"><nui-icon name="drag_indicator"></nui-icon></span>
				<span class="section-idx-badge">${sIdx + 1}</span>
				<input type="text" class="section-label-input" value="${escapeHtml(sec.attrs?.label || '')}" placeholder="Section Title">
			`;

			// Template chip — the section's current function, derived from its state
			// (never stored separately; the preset + content shape ARE the template).
			const chip = document.createElement('span');
			chip.className = 'section-template-chip';
			const chipText = hero ? 'Hero' : (String(sec.attrs?.preset || '').startsWith('band') ? 'Band' : '');
			chip.textContent = chipText;
			chip.style.display = chipText ? '' : 'none';
			titleGroup.appendChild(chip);

			const labelInput = titleGroup.querySelector('.section-label-input');
			labelInput.addEventListener('change', (e) => {
				sec.attrs = sec.attrs || {};
				// Empty is absent, not `label=""`: mbFormatAttrs writes an empty string
				// out as `label=""`, so clearing the field would leave the noise it was
				// meant to remove. Same rule as the style select.
				if (e.target.value) sec.attrs.label = e.target.value;
				else delete sec.attrs.label;
				syncToOutputs();
			});

			const controlsGroup = document.createElement('div');
			controlsGroup.className = 'section-controls-group';

			// Section options live behind the pen, not as permanent dropdowns — the
			// template decides which options exist. The pen carries an id because the panel
			// is wired to it by `for`, and the platform does the toggling.
			const optsTriggerId = `section-opts-trigger-${uid}-${sIdx}`;
			const optsBtn = createNuiIconButton('edit', 'Section options');
			optsBtn.id = optsTriggerId;
			controlsGroup.appendChild(optsBtn);

			controlsGroup.appendChild(createNuiIconButton('close', 'Delete Section', () => deleteSection(sIdx)));

			header.appendChild(titleGroup);
			header.appendChild(controlsGroup);
			secEl.appendChild(header);

			// Content Body (Nodes)
			const contentBody = document.createElement('div');
			contentBody.className = 'section-content-body';

			// A hero section holds exactly one media block (template rule), so it gets
			// no add-block strips — the media card is the whole section.
			if (!hero) {
				contentBody.appendChild(addStripTop(() => openInsertBlockPalette(sec, 0)));
			}

			// Render Nodes — the list is a nui-sortable: drag order IS node order.
			const nodesContainer = document.createElement('nui-sortable');
			nodesContainer.className = 'section-nodes-list';
			nodesContainer.addEventListener('nui-sortable-change', () => commitSortOrder(nodesContainer, sec, 'nodes'));

			(sec.nodes || []).forEach((node, nIdx) => {
				// Skip repeat blocks in the visual section list (handled in Chrome panel)
				if (node.type === 'block' && (node.attrs?.repeat === 'header' || node.attrs?.repeat === 'footer')) {
					return;
				}

				const nodeEl = renderNode(node, sec, nIdx);
				nodesContainer.appendChild(nodeEl);

				// Add strip after each block
				if (!hero) {
					nodesContainer.appendChild(addStripBottom(() => openInsertBlockPalette(sec, nIdx + 1)));
				}
			});

			contentBody.appendChild(nodesContainer);
			secEl.appendChild(contentBody);
			sectionsContainer.appendChild(secEl);
			applyCoverPreview(secEl, sec);

			// Only now is the gear reachable by id, which is how the panel finds its trigger.
			buildSectionOptions(sec, chip, header, optsTriggerId);

			// Add strip between sections
			sectionsContainer.appendChild(addStripBottom(() => openSectionTemplateDialog(sIdx + 1), 'section-divider'));
		});
	}

	// ── Render Node (Leaf Block, Columns, Var) ──
	function renderNode(node, parentContainer, nodeIdx) {
		const nodeCard = document.createElement('nui-sortable-item');
		nodeCard.className = 'editor-block-card';
		nodeCard.dataset.nodeIndex = nodeIdx;

		if (node.type === 'columns') {
			nodeCard.classList.add('editor-columns-card');
			renderColumnsNode(nodeCard, node, parentContainer, nodeIdx);
			return nodeCard;
		}

		if (node.type === 'var') {
			nodeCard.classList.add('editor-var-card');
			renderVarNode(nodeCard, node, parentContainer, nodeIdx);
			return nodeCard;
		}

		// Leaf Block — the type is fixed: chosen in the insert palette, declared by a
		// hero section, or derived structurally on load (blockType), never switched
		// afterwards. The type owns the body editor and the style list. The container
		// is passed because a cover section types its own sole block — that is a
		// property of the pair, not of the block alone.
		const bType = blockType(node, parentContainer);
		if (bType === 'media') {
			nodeCard.classList.add('editor-media-card');
			renderMediaBlockNode(nodeCard, node, parentContainer, nodeIdx);
			return nodeCard;
		}

		if (bType === 'player') {
			nodeCard.classList.add('editor-player-card');
			renderPlayerBlockNode(nodeCard, node, parentContainer, nodeIdx);
			return nodeCard;
		}

		if (bType === 'link') {
			nodeCard.classList.add('editor-link-card');
			renderLinkBlockNode(nodeCard, node, parentContainer, nodeIdx);
			return nodeCard;
		}

		if (bType === 'code') {
			nodeCard.classList.add('editor-code-card');
			renderCodeBlockNode(nodeCard, node, parentContainer, nodeIdx);
			return nodeCard;
		}

		// Table = prose-shaped body editor (the RTE roundtrips pipe tables and
		// has row/column context ops), but its own style list. Its hint names the
		// toolbar tool, because an empty table block has no rows to infer a shape from.
		if (bType === 'table') {
			nodeCard.classList.add('editor-table-card');
			renderLeafBlockNode(nodeCard, node, parentContainer, nodeIdx, tablePresets, 'Insert a table from the toolbar, or type a header row.');
			return nodeCard;
		}

		renderLeafBlockNode(nodeCard, node, parentContainer, nodeIdx);
		return nodeCard;
	}

	// The style select lists the vocabulary the EDITOR knows for this shape. A profile
	// may carry tokens the editor has never heard of — `byline` is RAUM's author line,
	// `cover:filmstrip` a profile's own modifier — and real documents contain them. A
	// curated list can DISPLAY such a token (below), but display is only half the
	// contract: without an escape hatch the editor can open documents it cannot write,
	// and a style it names is a style you cannot choose. So every style select ends
	// with one, guarded by the format's own grammar instead of any vocabulary —
	// `family[:modifier[:variant]]` (spec §5), one to three identifier segments.
	// Anything past that is the renderer's business: spec §5 makes an unknown preset
	// render plain with a diagnostic, so a profile token is legal, never fatal.
	//
	// The sentinel contains `:`, which no segment may (`PRESET_SEGMENT`), so it can
	// never collide with a real token — and it is branched on before any write, so it
	// cannot reach the document.
	const CUSTOM_PRESET = 'custom:';
	const PRESET_SEGMENT = /^[A-Za-z0-9_-]+$/;

	// Checked against the renderer's own reader rather than a second opinion:
	// `mbParsePreset` lowercases and strips anything outside `[a-z0-9_-]` per segment,
	// and reads at most three. A token that cannot survive that is not a preset, and
	// refusing it here beats writing a word that will not mean in the file what it
	// says in the field.
	function checkPresetToken(raw) {
		const text = String(raw || '').trim();
		if (!text) return { token: '' };
		const parts = text.split(':');
		if (parts.length > 3) return { error: 'At most three segments: family[:modifier[:variant]]' };
		if (parts.some(p => !PRESET_SEGMENT.test(p))) return { error: 'Segments are identifiers: letters, digits, _ and -' };
		return { token: parts.map(p => p.toLowerCase()).join(':') };
	}

	// ── Narration ─────────────────────────────────────────────────────────────
	// Narration is a KIND (`kind=narration`), not a preset: the body is spoken
	// Markdown and `speaker=` names who says it. Documents written before that split
	// carry `preset=narration` or `preset=narration:<speaker>`, and both must open —
	// so the reader accepts either form, and the WRITER emits only the clean one, on
	// the first edit of such a card. Nothing is rewritten on load: a document is
	// opened as authored, and only an author's own change migrates it.

	function isNarrationBlock(node) {
		const attrs = node?.attrs || {};
		if (attrs.kind === 'narration') return true;
		return String(attrs.preset || '').toLowerCase().split(':')[0] === 'narration';
	}

	// `speaker=` wins; the legacy modifier is the fallback. The preset is read through
	// the renderer's own casing rule (segments are lowercased), so `narration:David`
	// and `narration:david` name the same speaker.
	function narrationSpeaker(node) {
		const attrs = node?.attrs || {};
		if (attrs.speaker !== undefined && attrs.speaker !== null && String(attrs.speaker) !== '') {
			return String(attrs.speaker);
		}
		const parts = String(attrs.preset || '').toLowerCase().split(':');
		return parts[0] === 'narration' && parts[1] ? parts[1] : '';
	}

	// The clean form: kind=narration, speaker= when there is one, and no
	// preset=narration* left behind. `name=` and `audio=` belong to the author and are
	// never touched here.
	function cleanNarrationAttrs(node, speaker) {
		node.attrs = node.attrs || {};
		node.attrs.kind = 'narration';
		const id = String(speaker ?? narrationSpeaker(node)).trim();
		if (id) node.attrs.speaker = id;
		else delete node.attrs.speaker;
		if (String(node.attrs.preset || '').toLowerCase().split(':')[0] === 'narration') {
			delete node.attrs.preset;
		}
	}

	// One implementation of the style control, shared by block cards and column slots
	// (both had the same curated-list-with-display-only-unknowns shape). `labelEl` is
	// the "Style:" span beside it: a refused token repurposes that span for its
	// message, so saying WHY nothing was saved costs no new layout. `onCommit(token)`
	// writes the value — `''` means no preset — and is called only with a token that
	// passed the grammar, so no caller has to re-validate.
	//
	// `presets` may be an ARRAY or a FUNCTION returning one. A function is how a card
	// whose shape decides its vocabulary (a media block is single-image or gallery by
	// how many plates it holds) and every card that must see a runtime registration
	// get their list resolved at PAINT time rather than frozen at build time.
	function mountPresetControl({ container, presets, value, labelEl, ariaLabel, onCommit }) {
		const customOption = { value: CUSTOM_PRESET, label: 'Custom preset…' };
		const list = () => (typeof presets === 'function' ? presets() : presets);

		// Unset is not custom. Some lists (link, player) offer no empty option, so one
		// is prepended to give "no style" somewhere to sit — never a fabricated token.
		const listFor = () => [
			...(list().some(p => p.value === '') ? [] : [{ value: '', label: '' }]),
			...list(),
			customOption
		];
		const known = (token) => list().some(p => p.value === token);

		let current = value;
		// A custom token is shown THROUGH the hatch, never as a fabricated option in the
		// curated list: the select reads "Custom preset…" and the field beside it holds
		// the token itself — the same thing said once, editable, instead of a style that
		// is selectable but cannot be changed. The field is open whenever the token is
		// custom; it closes only because the style stopped being custom.
		let hatchOpen = !!(current && !known(current));
		const selectValue = () => (!current || known(current)) ? current : CUSTOM_PRESET;

		const selectWrap = document.createElement('nui-select');
		selectWrap.setAttribute('size', 'small');
		// Options are BUILT, never interpolated: a label is adopter input (registerPreset
		// takes it verbatim), and an option whose text came from an innerHTML string
		// would be markup an adopter's label could smuggle into the page.
		const nativeSelect = document.createElement('select');
		const painted = listFor().map(({ value: v, label }) => {
			const option = document.createElement('option');
			option.value = v;
			option.textContent = label;
			nativeSelect.appendChild(option);
			return { option, value: v };
		});
		const wanted = selectValue();
		const selectedOption = painted.find(({ value: v }) => v === wanted);
		if (selectedOption) selectedOption.option.selected = true;
		selectWrap.appendChild(nativeSelect);
		container.appendChild(selectWrap);

		const input = document.createElement('input');
		input.type = 'text';
		input.className = 'block-preset-input';
		input.placeholder = 'family[:modifier[:variant]]';
		input.spellcheck = false;
		input.setAttribute('aria-label', ariaLabel || 'Custom preset token');
		input.value = current;
		input.style.display = hatchOpen ? '' : 'none';
		container.appendChild(input);

		customElements.upgrade(selectWrap);

		// The first paint above goes through the slotted-`<option>` fallback because the
		// header is detached at build time and nui-select builds its state in
		// connectedCallback. The entry API therefore only exists once the card is in the
		// document, and a detached repaint (a card building itself, a media block
		// repainting its rail before it is inserted) must fall back to what is already
		// slotted rather than reach for a method that is not there yet. Programmatic
		// rebuilds can emit intermediate nui-change events; they repaint chrome only
		// and must never commit a transient empty value into the document.
		let painting = false;
		const paint = () => {
			if (!selectWrap.isConnected) return;
			painting = true;
			try {
				selectWrap.setItems(listFor().map(({ value: v, label }) => ({ value: v, label })));
				selectWrap.setValue(selectValue());
			} finally {
				painting = false;
			}
		};

		const clearError = () => {
			input.classList.remove('is-invalid');
			input.removeAttribute('title');
			labelEl.textContent = 'Style:';
			labelEl.classList.remove('is-error');
		};

		// Back to the truthful state for the current token: field open exactly when the
		// style is custom, holding exactly what the file holds.
		const settle = () => {
			clearError();
			hatchOpen = !!(current && !known(current));
			input.value = current;
			input.style.display = hatchOpen ? '' : 'none';
			paint();
		};

		const open = () => {
			clearError();
			hatchOpen = true;
			input.style.display = '';
			input.value = current;
			input.focus();
			// Caret at the end, nothing pre-selected: the field behaves like every other
			// text field here (the section title does the same — click in, type). A
			// select-all on open made every touch of the hatch destroy the whole token.
			input.setSelectionRange(input.value.length, input.value.length);
		};

		let cancelBlur = false;

		const commit = () => {
			const { token, error } = checkPresetToken(input.value);
			if (error) {
				// A refused token is a question, not a save: the field stays open, keeps
				// what was typed, and says why in the label that is already there. A
				// console line would be invisible to the person typing.
				input.classList.add('is-invalid');
				input.title = error;
				labelEl.textContent = error;
				labelEl.classList.add('is-error');
				return;
			}
			current = token;
			onCommit(token);
			settle();
		};

		input.addEventListener('input', clearError);
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') { e.preventDefault(); commit(); }
			else if (e.key === 'Escape') { e.preventDefault(); cancelBlur = true; settle(); }
		});
		// Clicking away means "keep it" — Enter is the accelerator, not the only way in.
		input.addEventListener('blur', () => {
			if (input.style.display === 'none') return;
			if (cancelBlur) { cancelBlur = false; return; }
			commit();
		});

		selectWrap.addEventListener('nui-change', (e) => {
			if (painting) return;
			const val = e.detail?.values?.[0] ?? '';
			// The sentinel is a STATE the select can already be in (a custom style),
			// not an action to re-run — re-picking the highlighted row, or a dropdown
			// closing on the same value, must not reach out and take the focus back.
			// The field only opens (and only then grabs focus) from a curated style.
			if (val === CUSTOM_PRESET) { if (!hatchOpen) open(); return; }
			// nui-select fires nui-change even when setValue() writes the value the
			// select already holds (paint() does exactly that). Without this guard,
			// settle() → paint() → setValue() → nui-change → settle() recurses to a
			// stack overflow the moment a repaint re-asserts the current value.
			if (val === current) return;
			current = val;
			onCommit(val);
			settle();
		});

		return { refresh: settle, open };
	}

	// Shared by every block card. `presets` is the style table for the preset
	// select — filtered by block type, since the type is fixed at creation and
	// only styles matching its shape are offered; it may be a function, resolved on
	// every paint. `onToggleRaw` is omitted for blocks with no raw mode;
	// `onPresetChange` lets a type react to a style change (e.g. prose revealing
	// the icon picker for image:icon). The mounted control rides on the returned
	// header as `presetControl` so a card whose vocabulary depends on its own state
	// (media: one plate or many) can re-resolve it.
	function buildBlockHeader(node, parentContainer, nodeIdx, presets, onToggleRaw, onPresetChange) {
		const header = document.createElement('div');
		header.className = 'block-card-header';

		const left = document.createElement('div');
		left.className = 'block-header-left';
		left.innerHTML = `
			<span class="drag-handle"><nui-icon name="drag_indicator"></nui-icon></span>
			<span class="block-idx-badge">${nodeIdx + 1}</span>
			<span class="block-style-label">Style:</span>
		`;

		header.presetControl = mountPresetControl({
			container: left,
			presets,
			value: node.attrs?.preset || '',
			labelEl: left.querySelector('.block-style-label'),
			onCommit: (token) => {
				node.attrs = node.attrs || {};
				if (token) node.attrs.preset = token;
				else delete node.attrs.preset;
				onPresetChange?.(token);
				syncToOutputs();
			}
		});

		const right = document.createElement('div');
		right.className = 'block-header-right';
		if (onToggleRaw) right.appendChild(createNuiIconButton('code', 'Toggle Code / WYSIWYG', onToggleRaw));
		right.appendChild(createNuiIconButton('close', 'Delete', () => deleteNode(parentContainer, nodeIdx)));

		header.appendChild(left);
		header.appendChild(right);
		return header;
	}

	// A media block's body is not prose: it is an image set with a lead image and
	// a caption. `images[0]` is the lead — the prominent plate in a gallery preset,
	// the figure in a single-image one. The markdown is still the only state.
	function renderMediaBlockNode(nodeCard, node, parentContainer, nodeIdx) {
		let { images, caption: captionLines } = parseMediaBlock(getBlockText(node).split('\n'));
		let isRawMode = false;

		const body = document.createElement('div');
		body.className = 'block-card-body media-block-body';

		// Preview of the lead image, with the two ways an image gets in.
		const preview = document.createElement('div');
		preview.className = 'media-preview';

		const frame = document.createElement('div');
		frame.className = 'media-frame';

		// In cover sections the caption renders as an OVERLAY inside the ratio area
		// (a strip is mostly caption, not image). The canvas mirrors that with a
		// read-only ghost so the frame is an honest preview of the rendered cover.
		const frameCaption = document.createElement('div');
		frameCaption.className = 'frame-caption';
		frame.appendChild(frameCaption);

		const controls = document.createElement('div');
		controls.className = 'media-controls';

		const fileInput = document.createElement('input');
		fileInput.type = 'file';
		fileInput.accept = 'image/*';
		fileInput.multiple = true;
		fileInput.style.display = 'none';
		fileInput.addEventListener('change', () => {
			for (const file of fileInput.files) {
				addImage({ src: URL.createObjectURL(file), alt: file.name, local: true });
			}
			fileInput.value = '';
		});
		controls.appendChild(fileInput);
		controls.appendChild(createNuiIconButton('upload', 'Upload from disk', () => fileInput.click()));
		controls.appendChild(createNuiIconButton('folder', 'Choose from the media library', () => pickImages()));

		preview.appendChild(frame);
		preview.appendChild(controls);

		// Compact row: the preview takes the width, the thumbnails stack in a
		// vertical rail beside it. Width is the plentiful axis in the editor
		// canvas, height the scarce one.
		const row = document.createElement('div');
		row.className = 'media-body-row';
		row.appendChild(preview);

		// The block's image set, lead first. The rail is a nui-sortable: drag
		// order IS the image order, and the first item is the lead. Adding
		// happens through the preview's upload/browse buttons.
		const side = document.createElement('div');
		side.className = 'media-side';
		const strip = document.createElement('nui-sortable');
		strip.className = 'media-thumbs';
		strip.setAttribute('data-layout', 'grid');
		side.appendChild(strip);

		row.appendChild(side);
		body.appendChild(row);

		// Everything after the images is the caption.
		const captionBlock = document.createElement('div');
		captionBlock.className = 'media-caption';
		const richTextEl = createRichText();
		const rawTextArea = document.createElement('textarea');
		rawTextArea.className = 'block-raw-textarea';
		rawTextArea.spellcheck = false;
		rawTextArea.style.display = 'none';
		captionBlock.appendChild(richTextEl);
		captionBlock.appendChild(rawTextArea);
		body.appendChild(captionBlock);

		// The vocabulary depends on how many plates the block holds (one = figure,
		// several = gallery) and on whether the section is a hero, so it is resolved
		// per paint rather than captured here; `paint()` re-resolves it after every
		// change to the image set.
		const mediaHeader = buildBlockHeader(node, parentContainer, nodeIdx,
			() => (inHeroContext(parentContainer) ? heroMediaPresets() : mediaPresets(images.length)),
			toggleRaw);
		nodeCard.appendChild(mediaHeader);
		nodeCard.appendChild(body);

		richTextEl.setMarkdown(captionLines.join('\n'));
		rawTextArea.value = serializeMediaLines(images, captionLines).join('\n');
		paint();

		richTextEl.addEventListener('nui-change', (e) => {
			if (e.target !== richTextEl) return;
			if (isRawMode) return;
			captionLines = (richTextEl.markdown || richTextEl.getMarkdown?.() || '').split('\n');
			commit({ repaint: false });
		});

		// A completed drag (pointer or keyboard) carries the new order in the
		// DOM. Each tile knows the index it was painted with, so the permutation
		// is a plain lookup — no id bookkeeping on the image objects. The event
		// also fires for a plain click (a zero-length drag); the identity
		// permutation is not a reorder and must not repaint — a repaint would
		// reset the frame's click-preview back to the lead.
		strip.addEventListener('nui-sortable-change', () => {
			const order = Array.from(strip.querySelectorAll('nui-sortable-item')).map(item => Number(item.dataset.idx));
			if (order.every((v, i) => v === i)) return;
			images = order.map(i => images[i]);
			commit();
		});

		// Removal is drag-out: the sortable always lands the tile back in the
		// rail on an outside drop, so the removal decision lives here — a
		// pointerup beyond the rail's bounds drops the image from the set. The
		// keyboard equivalent is Delete/Backspace on a focused tile.
		let dragOutImage = null;
		let downAt = null;
		strip.addEventListener('pointerdown', (e) => {
			const item = e.target.closest('nui-sortable-item');
			dragOutImage = item ? images[Number(item.dataset.idx)] : null;
			downAt = item ? { x: e.clientX, y: e.clientY } : null;
		});
		strip.addEventListener('pointerup', (e) => {
			const down = downAt;
			downAt = null;
			if (!dragOutImage) return;
			const r = strip.getBoundingClientRect();
			const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
			const img = dragOutImage;
			dragOutImage = null;
			if (!outside) {
				// A pointerup (nearly) where the pointerdown was is a click — the
				// component suppresses the real click event by preventDefaulting
				// pointerdown. Click previews the tile in the frame; the order and
				// the lead stay untouched (the frame returns to the lead on the
				// next commit).
				if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) showInFrame(img);
				return;
			}
			const i = images.indexOf(img);
			if (i === -1) return;
			images.splice(i, 1);
			commit();
		});
		strip.addEventListener('keydown', (e) => {
			if (e.key !== 'Delete' && e.key !== 'Backspace') return;
			const item = e.target.closest('nui-sortable-item');
			if (!item) return;
			e.preventDefault();
			images.splice(Number(item.dataset.idx), 1);
			commit();
		});

		// In raw mode the whole block is the source of truth, so media state is
		// re-derived from the text. The preview refreshes when raw mode is left.
		rawTextArea.addEventListener('input', () => {
			if (!isRawMode) return;
			const parsed = parseMediaBlock(rawTextArea.value.split('\n'));
			images = parsed.images;
			captionLines = parsed.caption;
			commit({ repaint: false });
		});

		function toggleRaw() {
			isRawMode = !isRawMode;
			if (isRawMode) {
				richTextEl.style.display = 'none';
				rawTextArea.style.display = 'block';
				rawTextArea.value = serializeMediaLines(images, captionLines).join('\n');
				return;
			}
			rawTextArea.style.display = 'none';
			richTextEl.style.display = 'block';
			const parsed = parseMediaBlock(rawTextArea.value.split('\n'));
			images = parsed.images;
			captionLines = parsed.caption;
			richTextEl.setMarkdown(captionLines.join('\n'));
			paint();
		}

		function commit({ repaint = true } = {}) {
			setBlockText(node, serializeMediaLines(images, captionLines).join('\n'));
			if (repaint) paint();
			syncToOutputs();
		}

		function addImage(image) {
			if (image.local) {
				console.warn(`Media block: "${image.alt}" is an object URL — the Playground mock has no upload storage, so no path can be persisted for it.`);
				nui.components.banner.show({
					content: 'Uploaded images are session-only here — the markdown path will not survive a reload.',
					priority: 'alert',
					autoClose: 5000
				});
			}
			images.push(image);
			commit();
		}

		function showInFrame(image) {
			frame.innerHTML = '';
			// 'full': the frame previews the document, so it shows what the reader
			// gets. The rail tile clicked to get here is a thumbnail by design.
			buildThumb(image.src, 'full').then(node => {
				if (frame.isConnected) {
					node.classList?.add('media-frame-img');
					frame.prepend(node);
				}
			});
			frame.appendChild(frameCaption);
			// Selection follows the frame: the clicked tile's number cell lights
			// up. The next commit repaints and selection returns to the lead.
			strip.querySelectorAll('.media-thumb.selected').forEach(t => t.classList.remove('selected'));
			const tile = strip.querySelectorAll('nui-sortable-item.media-thumb')[images.indexOf(image)];
			if (tile) tile.classList.add('selected');
		}

		function paint() {
			// One plate is a figure and several are a gallery, so the style list is
			// re-resolved whenever the image set changes — not just at build time.
			mediaHeader.presetControl?.refresh();
			const lead = images[0];
			frame.innerHTML = lead
				? ''
				: `<div class="media-empty"><nui-icon name="image"></nui-icon><span>No image yet</span></div>`;
			if (lead) {
				// The frame shows the FULL image, but the src may still need the
				// host's resolution (paths are not URLs). A host with a size ladder
				// returns the full rendition here and a thumbnail in the rail below —
				// same src, two sizes, which is why the resolver takes the size.
				buildThumb(lead.src, 'full').then(node => {
					if (frame.isConnected && images[0] === lead) {
						node.classList?.add('media-frame-img');
						frame.prepend(node);
					}
				});
			}
			frame.appendChild(frameCaption);
			const captionMd = captionLines.join('\n').trim();
			frameCaption.innerHTML = captionMd ? util.markdownToHtml(captionMd) : '';

			strip.innerHTML = '';
			images.forEach((im, i) => {
				const li = document.createElement('nui-sortable-item');
				li.className = 'media-thumb' + (i === 0 ? ' selected' : '') + (im.local ? ' local' : '');
				li.dataset.idx = i;
				li.title = (i === 0 ? 'Lead image. ' : '') + 'Drag to reorder — the first image is the lead. Drag out of the rail to remove. Click to preview.';

				const handle = document.createElement('span');
				handle.className = 'handle';
				handle.textContent = String(i + 1);

				li.append(handle);
				// The rail is a strip of small tiles: 'thumb' is what belongs here.
				// buildThumb resolves through the host (may await a blob URL).
				buildThumb(im.src, 'thumb').then(node => li.append(node));

				strip.appendChild(li);
			});
		}

		async function pickImages() {
			const entries = await openMediaLibrary({ multiple: true, filterType: 'image' });
			for (const entry of entries) addImage({ src: entry.src, alt: entry.label });
		}
	}

	// ── Media Player Block Node (preset=player) ──
	// Works like the media/image block, but for audio and video media:
	// - Shows a live preview player in the preview pane
	// - Sortable list of items in the side rail (with drag reorder and drag-out remove)
	// - Clicking a track in the list switches the preview player
	// - Upload / Media library picker to add audio and video files
	function renderPlayerBlockNode(nodeCard, node, parentContainer, nodeIdx) {
		let { tracks, caption: captionLines } = parsePlayerBlock(getBlockText(node).split('\n'));
		let isRawMode = false;
		let currentTrackIdx = 0;

		const body = document.createElement('div');
		body.className = 'block-card-body media-block-body player-block-body';

		const preview = document.createElement('div');
		preview.className = 'media-preview player-preview';

		const frame = document.createElement('div');
		frame.className = 'media-frame player-frame';

		preview.appendChild(frame);

		const row = document.createElement('div');
		row.className = 'media-body-row player-body-row';
		row.appendChild(preview);

		const side = document.createElement('div');
		side.className = 'media-side player-side';

		const strip = document.createElement('nui-sortable');
		strip.className = 'player-track-list';
		side.appendChild(strip);

		// Actions beneath tracklist: Browse library & Upload
		const fileInput = document.createElement('input');
		fileInput.type = 'file';
		fileInput.accept = 'audio/*,video/*';
		fileInput.multiple = true;
		fileInput.style.display = 'none';
		fileInput.addEventListener('change', () => {
			for (const file of fileInput.files) {
				addTrack({
					src: URL.createObjectURL(file),
					title: file.name,
					poster: '',
					local: true
				});
			}
			fileInput.value = '';
		});

		const sideActions = document.createElement('div');
		sideActions.className = 'player-side-actions';
		sideActions.appendChild(fileInput);

		const browseBtn = document.createElement('nui-button');
		browseBtn.setAttribute('variant', 'outline');
		browseBtn.setAttribute('size', 'small');
		browseBtn.className = 'btn-player-browse';
		browseBtn.innerHTML = '<button type="button"><nui-icon name="folder"></nui-icon>Browse</button>';
		browseBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			pickTracks();
		});

		const uploadBtn = document.createElement('nui-button');
		uploadBtn.setAttribute('variant', 'outline');
		uploadBtn.setAttribute('size', 'small');
		uploadBtn.className = 'btn-player-upload';
		uploadBtn.innerHTML = '<button type="button"><nui-icon name="upload"></nui-icon>Upload</button>';
		uploadBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			fileInput.click();
		});

		sideActions.appendChild(browseBtn);
		sideActions.appendChild(uploadBtn);
		side.appendChild(sideActions);

		row.appendChild(side);
		body.appendChild(row);

		const captionBlock = document.createElement('div');
		captionBlock.className = 'media-caption';
		const richTextEl = createRichText();
		const rawTextArea = document.createElement('textarea');
		rawTextArea.className = 'block-raw-textarea';
		rawTextArea.spellcheck = false;
		rawTextArea.style.display = 'none';
		captionBlock.appendChild(richTextEl);
		captionBlock.appendChild(rawTextArea);
		body.appendChild(captionBlock);

		nodeCard.appendChild(buildBlockHeader(node, parentContainer, nodeIdx, playerPresets, toggleRaw));
		nodeCard.appendChild(body);

		richTextEl.setMarkdown(captionLines.join('\n'));
		rawTextArea.value = serializePlayerLines(tracks, captionLines).join('\n');
		paint();

		richTextEl.addEventListener('nui-change', (e) => {
			if (e.target !== richTextEl) return;
			if (isRawMode) return;
			captionLines = (richTextEl.markdown || richTextEl.getMarkdown?.() || '').split('\n');
			commit({ repaint: false });
		});

		strip.addEventListener('nui-sortable-change', () => {
			const order = Array.from(strip.querySelectorAll('nui-sortable-item')).map(item => Number(item.dataset.idx));
			if (order.every((v, i) => v === i)) return;
			const currentTrack = tracks[currentTrackIdx];
			tracks = order.map(i => tracks[i]);
			currentTrackIdx = Math.max(0, tracks.indexOf(currentTrack));
			commit();
		});

		let dragOutTrack = null;
		let downAt = null;
		strip.addEventListener('pointerdown', (e) => {
			const item = e.target.closest('nui-sortable-item');
			dragOutTrack = item ? tracks[Number(item.dataset.idx)] : null;
			downAt = item ? { x: e.clientX, y: e.clientY } : null;
		});
		strip.addEventListener('pointerup', (e) => {
			const down = downAt;
			downAt = null;
			if (!dragOutTrack) return;
			const r = strip.getBoundingClientRect();
			const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
			const track = dragOutTrack;
			dragOutTrack = null;
			if (!outside) {
				if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
					currentTrackIdx = tracks.indexOf(track);
					showInFrame(track);
				}
				return;
			}
			const i = tracks.indexOf(track);
			if (i === -1) return;
			tracks.splice(i, 1);
			if (currentTrackIdx >= tracks.length) currentTrackIdx = Math.max(0, tracks.length - 1);
			commit();
		});
		strip.addEventListener('keydown', (e) => {
			if (e.key !== 'Delete' && e.key !== 'Backspace') return;
			const item = e.target.closest('nui-sortable-item');
			if (!item) return;
			e.preventDefault();
			const idx = Number(item.dataset.idx);
			tracks.splice(idx, 1);
			if (currentTrackIdx >= tracks.length) currentTrackIdx = Math.max(0, tracks.length - 1);
			commit();
		});

		rawTextArea.addEventListener('input', () => {
			if (!isRawMode) return;
			const parsed = parsePlayerBlock(rawTextArea.value.split('\n'));
			tracks = parsed.tracks;
			captionLines = parsed.caption;
			commit({ repaint: false });
		});

		function toggleRaw() {
			isRawMode = !isRawMode;
			if (isRawMode) {
				richTextEl.style.display = 'none';
				rawTextArea.style.display = 'block';
				rawTextArea.value = serializePlayerLines(tracks, captionLines).join('\n');
				return;
			}
			rawTextArea.style.display = 'none';
			richTextEl.style.display = 'block';
			const parsed = parsePlayerBlock(rawTextArea.value.split('\n'));
			tracks = parsed.tracks;
			captionLines = parsed.caption;
			richTextEl.setMarkdown(captionLines.join('\n'));
			paint();
		}

		function syncKind() {
			if (!node.attrs) node.attrs = {};
			const cur = tracks[0];
			if (cur) {
				const ext = (cur.src.split('?')[0].split('#')[0].split('.').pop() || '').toLowerCase();
				if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext)) node.attrs.kind = 'audio';
				else if (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext)) node.attrs.kind = 'video';
			}
		}

		function commit({ repaint = true } = {}) {
			syncKind();
			setBlockText(node, serializePlayerLines(tracks, captionLines).join('\n'));
			if (repaint) paint();
			syncToOutputs();
		}

		function addTrack(track) {
			if (track.local) {
				console.warn(`Media player block: "${track.title}" is an object URL — session only.`);
				nui.components.banner.show({
					content: 'Uploaded media is session-only here — will not survive reload.',
					priority: 'alert',
					autoClose: 5000
				});
			}
			tracks.push(track);
			currentTrackIdx = tracks.length - 1;
			commit();
		}

		async function showInFrame(track) {
			const ext = (track.src.split('?')[0].split('#')[0].split('.').pop() || '').toLowerCase();
			const isVideo = ['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext);
			const tag = isVideo ? 'video' : 'audio';
			// The media element needs the PLAYABLE file, not a poster: the frame is
			// a live player, so a size ladder must hand over the real rendition
			// (resolveThumb(src, 'full')), not the small one.
			const url = resolveDocUrl(typeof element.resolveThumb === 'function'
				? (await element.resolveThumb(track.src, 'full')) || track.src
				: track.src);
			const posterAttr = isVideo && track.poster ? ` poster="${escapeHtml(resolveDocUrl(track.poster))}"` : '';
			if (!url) {
				frame.innerHTML = `<div class="media-empty"><nui-icon name="${isVideo ? 'smart_display' : 'music_note'}"></nui-icon><span>${escapeHtml(track.title || track.src)}</span></div>`;
			} else {
				frame.innerHTML = `<nui-media-player type="${tag}"><${tag} controls playsinline preload="metadata" src="${escapeHtml(url)}"${posterAttr}></${tag}></nui-media-player>`;
			}

			strip.querySelectorAll('.player-track-item.selected').forEach(t => t.classList.remove('selected'));
			const activeItem = strip.querySelectorAll('nui-sortable-item.player-track-item')[tracks.indexOf(track)];
			if (activeItem) activeItem.classList.add('selected');
		}

		function paint() {
			const activeTrack = tracks[currentTrackIdx] || tracks[0];
			if (activeTrack) {
				showInFrame(activeTrack);
			} else {
				frame.innerHTML = `<div class="media-empty"><nui-icon name="smart_display"></nui-icon><span>No media track yet</span></div>`;
			}

			strip.innerHTML = '';
			tracks.forEach((track, i) => {
				const ext = (track.src.split('?')[0].split('#')[0].split('.').pop() || '').toLowerCase();
				const isVideo = ['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext);
				const iconName = isVideo ? 'smart_display' : 'music_note';

				const item = document.createElement('nui-sortable-item');
				item.className = 'player-track-item' + (i === currentTrackIdx ? ' selected' : '');
				item.dataset.idx = i;
				item.title = 'Drag to reorder. Drag out of the list to remove. Click to preview.';

				const handle = document.createElement('span');
				handle.className = 'handle';
				handle.textContent = String(i + 1);

				const icon = document.createElement('nui-icon');
				icon.setAttribute('name', iconName);

				const title = document.createElement('span');
				title.className = 'track-title';
				title.textContent = track.title || track.src;

				item.append(handle, icon, title);
				strip.appendChild(item);
			});
		}

		async function pickTracks() {
			const entries = await openMediaLibrary({ multiple: true, filterType: 'player' });
			for (const entry of entries) {
				addTrack({ src: entry.src, title: entry.label, poster: '' });
			}
		}
	}

	// The empty-state hint for a prose-shaped block, chosen by the STYLE it is wearing
// rather than by its type — an empty stat card and an empty paragraph are the same
// editor and want different words. This is what the old seeds provided, minus the
// part that reached the file.
	const CARD_HINTS = {
		stat: 'The number, then what it measures…',
		note: 'Note text…',
		warning: 'What to watch out for…',
		quote: 'The quotation, and who said it…',
		good: 'What to do…',
		danger: 'What to avoid…'
	};

	function leafHint(node) {
		if (isNarrationBlock(node)) return 'The words to speak, verbatim…';
		const preset = String(node.attrs?.preset || '').toLowerCase();
		const [family, modifier] = preset.split(':');
		if (family === 'card') return CARD_HINTS[modifier] || 'Card text…';
		if (family === 'list') return 'One step per line…';
		if (family === 'image') return 'Text beside the icon…';
		if (family === 'lead') return 'The one line that says what this is…';
		return 'Write, or paste Markdown…';
	}

	// The semantic role control. `role=` is a block ATTRIBUTE (note | warning), not a
	// preset: it says what the content IS, where `card:note` says how it is dressed.
	// Both may be on one block, so this is its own control and never a style.
	const ROLE_OPTIONS = [
		{ value: '', label: 'Default' },
		{ value: 'note', label: 'Note' },
		{ value: 'warning', label: 'Warning' }
	];

	function renderLeafBlockNode(nodeCard, node, parentContainer, nodeIdx, presets = leafPresets, placeholder) {
		// Toggle raw markdown / rich text mode
		let isRawMode = false;

		// The speaker this card is showing. Read ONCE here, from whichever form the
		// document uses: an explicit `speaker=`, or the legacy `preset=narration:<id>`
		// modifier. Kept in the card rather than re-read from the node, because a style
		// change rewrites `preset` and would otherwise take the legacy token with it.
		const narrationOnBuild = isNarrationBlock(node);
		let speakerValue = narrationSpeaker(node);

		const header = buildBlockHeader(node, parentContainer, nodeIdx, presets, () => {
			isRawMode = !isRawMode;
			if (isRawMode) {
				richTextEl.style.display = 'none';
				rawTextArea.style.display = 'block';
				rawTextArea.value = getBlockText(node);
			} else {
				rawTextArea.style.display = 'none';
				richTextEl.style.display = 'block';
				richTextEl.setMarkdown(getBlockText(node));
			}
		}, onPresetChange);

		// Narration is a KIND, and the mic is its switch: a prose block becomes delivery
		// text, and back. Without it a block created as narration could never be prose
		// again, and `speaker=` / `name=` / `audio=` would be stranded on a block the
		// parser rejects them on.
		const narrationBtn = createNuiIconButton('mic', 'Narration — delivery text (spoken, not shown)', toggleNarration);
		if (isNarrationBlock(node)) narrationBtn.setAttribute('state', 'active');
		header.querySelector('.block-header-right').insertBefore(narrationBtn, header.querySelector('.block-header-right').firstChild);
		nodeCard.appendChild(header);

		// Body editor (nui-rich-text + textarea fallback)
		const body = document.createElement('div');
		body.className = 'block-card-body';

		// Icon badge (preset=image:icon): the icon is a block ATTRIBUTE (spec §4.2),
		// not body content — the prose stays clean, so the picker row lives outside
		// the RTE and only exists while the style is active.
		const iconRow = document.createElement('div');
		iconRow.className = 'icon-badge-row';
		iconRow.style.display = 'none';

		const iconThumb = document.createElement('span');
		iconThumb.className = 'icon-badge-thumb';
		iconRow.appendChild(iconThumb);

		iconRow.appendChild(createNuiIconButton('folder', 'Choose icon from the media library', async () => {
			const [entry] = await openMediaLibrary({ multiple: false });
			if (!entry) return;
			node.attrs = node.attrs || {};
			node.attrs.icon = entry.src;
			paintIconRow();
			commitEdit();
		}));

		const iconAlt = document.createElement('input');
		iconAlt.type = 'text';
		iconAlt.className = 'nui-native-input';
		iconAlt.placeholder = 'Icon description (alt)';
		iconAlt.addEventListener('input', () => {
			node.attrs = node.attrs || {};
			if (iconAlt.value) node.attrs.alt = iconAlt.value;
			else delete node.attrs.alt;
			commitEdit();
		});
		iconRow.appendChild(iconAlt);

		function paintIconRow() {
			const src = node.attrs?.icon || '';
			iconThumb.innerHTML = src ? '' : '<nui-icon name="image"></nui-icon>';
			if (src) buildThumb(src).then(node => iconThumb.append(node));
			iconAlt.value = node.attrs?.alt || '';
		}

		function syncIconRow() {
			const active = node.attrs?.preset === 'image:icon';
			iconRow.style.display = active ? '' : 'none';
			if (active) paintIconRow();
		}

		// Narration is delivery text (spec §5.2): spoken, not shown. The canvas is not a
		// slide, so the words stay visible here — what the card has to say is that they
		// will not be, because nothing in the text itself hints at it and an author who
		// does not know the family would expect it to appear.
		function syncDeliveryNote() {
			const active = isNarrationBlock(node);
			deliveryNote.style.display = active ? '' : 'none';
			speakerField.style.display = active ? '' : 'none';
			if (active) nodeCard.dataset.delivery = 'true';
			else delete nodeCard.dataset.delivery;
			if (active) narrationBtn.setAttribute('state', 'active');
			else narrationBtn.removeAttribute('state');
		}

		// Every edit this card makes leaves through here, so a narration block is
		// rewritten to the clean form the moment anything about it changes — and a
		// non-narration block never grows a speaker.
		function commitEdit() {
			if (isNarrationBlock(node)) cleanNarrationAttrs(node, speakerValue);
			syncToOutputs();
		}

		function toggleNarration() {
			node.attrs = node.attrs || {};
			if (isNarrationBlock(node)) {
				// Leaving narration drops every narration-only attribute: the parser
				// reports speaker= / name= / audio= on a non-narration block as an error.
				if (node.attrs.kind === 'narration') delete node.attrs.kind;
				if (String(node.attrs.preset || '').toLowerCase().split(':')[0] === 'narration') delete node.attrs.preset;
				delete node.attrs.speaker;
				delete node.attrs.name;
				delete node.attrs.audio;
				speakerValue = '';
			} else {
				node.attrs.kind = 'narration';
			}
			renderVisualEditor();
			syncToOutputs();
		}

		// icon=/alt= only mean something on the image:icon preset (§4.2). Leaving
		// the style drops them — the file carries no dead attributes.
		function onPresetChange(val) {
			if (val !== 'image:icon' && node.attrs) {
				delete node.attrs.icon;
				delete node.attrs.alt;
			}
			// buildBlockHeader has already replaced preset=, so the legacy narration
			// state comes from render time rather than the new token.
			if (narrationOnBuild || isNarrationBlock(node)) cleanNarrationAttrs(node, speakerValue);
			syncIconRow();
			syncDeliveryNote();
		}

		const richTextEl = createRichText(placeholder || leafHint(node));
		const rawTextArea = document.createElement('textarea');
		rawTextArea.className = 'block-raw-textarea';
		rawTextArea.spellcheck = false;
		rawTextArea.style.display = 'none';

		const deliveryNote = document.createElement('div');
		deliveryNote.className = 'block-delivery-note';
		deliveryNote.innerHTML = '<nui-icon name="mic"></nui-icon><span>Delivery text — spoken, not shown on the slide</span>';
		deliveryNote.style.display = 'none';

		// Block attributes that are not body content. One row, so a card's chrome stays
		// a single strip above the prose: the role every prose/card block may carry, and
		// the speaker that only a narration block has.
		const attrsRow = document.createElement('div');
		attrsRow.className = 'block-attrs-row';

		const roleLabel = document.createElement('span');
		roleLabel.className = 'block-style-label';
		roleLabel.textContent = 'Role:';
		attrsRow.appendChild(roleLabel);

		const roleWrap = document.createElement('nui-select');
		roleWrap.setAttribute('size', 'small');
		roleWrap.setAttribute('aria-label', 'Semantic role');
		roleWrap.className = 'block-role-select';
		// A document may carry a role this list does not curate — the parser reports it
		// as an error and the editor must still open the file without rewriting it. So
		// the document's own value joins the list, exactly as an unknown code language
		// does.
		const roleItems = () => {
			const current = node.attrs?.role;
			const items = ROLE_OPTIONS.map(({ value, label }) => ({ value, label }));
			if (current !== undefined && current !== null && !items.some((item) => item.value === String(current))) {
				items.push({ value: String(current), label: String(current) });
			}
			return items;
		};
		const roleFallback = document.createElement('select');
		// Built, not interpolated: a role the document carries is author input.
		const rolePainted = roleItems().map(({ value, label }) => {
			const option = document.createElement('option');
			option.value = value;
			option.textContent = label;
			roleFallback.appendChild(option);
			return { option, value };
		});
		const roleWanted = String(node.attrs?.role ?? '');
		const roleSelected = rolePainted.find(({ value }) => value === roleWanted);
		if (roleSelected) roleSelected.option.selected = true;
		roleWrap.appendChild(roleFallback);
		customElements.upgrade(roleWrap);
		attrsRow.appendChild(roleWrap);

		let roleCurrent = String(node.attrs?.role ?? '');
		roleWrap.addEventListener('nui-change', (e) => {
			const val = e.detail?.values?.[0] ?? '';
			// nui-select fires nui-change even when setValue() writes the value it
			// already holds; without this guard the repaint below recurses.
			if (val === roleCurrent) return;
			roleCurrent = val;
			node.attrs = node.attrs || {};
			if (val) node.attrs.role = val;
			else delete node.attrs.role;
			commitEdit();
		});

		const speakerField = document.createElement('label');
		speakerField.className = 'block-speaker-field';
		const speakerLabel = document.createElement('span');
		speakerLabel.className = 'block-style-label';
		speakerLabel.textContent = 'Speaker:';
		const speakerInput = document.createElement('input');
		speakerInput.type = 'text';
		speakerInput.className = 'nui-native-input block-speaker-input';
		speakerInput.placeholder = 'speaker id, e.g. david';
		speakerInput.spellcheck = false;
		speakerInput.value = speakerValue;
		speakerInput.addEventListener('input', () => {
			speakerValue = speakerInput.value.trim();
			commitEdit();
		});
		speakerField.append(speakerLabel, speakerInput);
		attrsRow.appendChild(speakerField);

		body.appendChild(deliveryNote);
		body.appendChild(attrsRow);
		body.appendChild(iconRow);
		body.appendChild(richTextEl);
		body.appendChild(rawTextArea);
		nodeCard.appendChild(body);
		syncIconRow();
		syncDeliveryNote();
		// The role select is painted from its slotted <option>s, not from setItems():
		// the card is still detached here (renderVisualEditor appends it after this
		// returns) and nui-select builds its state in connectedCallback. The list is
		// fixed — Default / Note / Warning plus whatever the document already carries —
		// so the fallback markup is the whole contract.

		const initialContent = getBlockText(node);
		rawTextArea.value = initialContent;
		richTextEl.setMarkdown(initialContent);

		richTextEl.addEventListener('nui-change', (e) => {
			if (e.target !== richTextEl) return;
			if (isRawMode) return;
			const md = richTextEl.markdown || richTextEl.getMarkdown?.() || '';
			setBlockText(node, md);
			commitEdit();
		});

		rawTextArea.addEventListener('input', () => {
			if (!isRawMode) return;
			setBlockText(node, rawTextArea.value);
			commitEdit();
		});
	}

	// A Link block's body is exactly one Markdown link (spec §5.1). The editor is
	// therefore two fields, not an RTE — the text and the destination ARE the
	// content, and the preset (cta/download) is the treatment.
	function renderLinkBlockNode(nodeCard, node, parentContainer, nodeIdx) {
		nodeCard.appendChild(buildBlockHeader(node, parentContainer, nodeIdx, linkPresets));

		const body = document.createElement('div');
		body.className = 'block-card-body link-block-body';

		const parsed = parseLinkBody(getBlockText(node)) || { text: '', url: '' };

		const textInput = document.createElement('input');
		textInput.type = 'text';
		textInput.className = 'nui-native-input';
		textInput.placeholder = 'Link text';
		textInput.value = parsed.text;

		const urlInput = document.createElement('input');
		urlInput.type = 'text';
		urlInput.className = 'nui-native-input';
		urlInput.placeholder = 'https://… or relative/path';
		urlInput.value = parsed.url;

		const commit = () => {
			setBlockText(node, serializeLinkBody(textInput.value, urlInput.value));
			if (node.attrs?.preset === 'player') {
				const ext = (urlInput.value.split('?')[0].split('#')[0].split('.').pop() || '').toLowerCase();
				if (['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(ext)) {
					node.attrs.kind = 'audio';
				} else if (['mp4', 'webm', 'ogv', 'mov', 'm4v', 'mkv'].includes(ext)) {
					node.attrs.kind = 'video';
				}
			}
			syncToOutputs();
		};
		textInput.addEventListener('input', commit);
		urlInput.addEventListener('input', commit);

		body.appendChild(textInput);
		body.appendChild(urlInput);
		nodeCard.appendChild(body);
	}

	// A code block is code, not prose: a rich-text editor mangles it (indentation,
	// blank lines and `<` all mean something here), so the body is
	// `<nui-code-editor>` — the component built for exactly this: it highlights as
	// you type, keeps its value as `textContent` (no HTML round-trip, which is what
	// corrupted fences in the prose editor), and gives line numbers, auto-indent on
	// Enter and closing brackets for free. Only the language is a menu — the body is
	// the author's, free text.
	//
	// No style list: the format has no `code` preset family, so there is nothing to
	// offer and nothing to pick. `mountPresetControl` still renders the custom hatch,
	// so a profile token that DOES exist on a code block can still be authored.
	function renderCodeBlockNode(nodeCard, node, parentContainer, nodeIdx) {
		const header = buildBlockHeader(node, parentContainer, nodeIdx, CODE_PRESETS);
		nodeCard.appendChild(header);

		const body = document.createElement('div');
		body.className = 'block-card-body code-block-body';

		const parsed = parseCodeBody(getBlockText(node)) || { lang: '', code: '' };

		// A document may name a language this list does not curate (```rust, ```mermaid).
		// setValue() throws on an unknown value rather than silently picking another one,
		// so the document's own token joins the list — the editor opens what it reads.
		const items = CODE_LANGS.some(l => l.value === parsed.lang) || !parsed.lang
			? CODE_LANGS
			: [...CODE_LANGS, { value: parsed.lang, label: parsed.lang }];

		const langWrap = document.createElement('nui-select');
		langWrap.setAttribute('size', 'small');
		langWrap.setAttribute('aria-label', 'Code language');
		langWrap.className = 'code-lang-select';
		const fallback = document.createElement('select');
		fallback.innerHTML = items.map(({ value, label }) =>
			`<option value="${value}" ${value === parsed.lang ? 'selected' : ''}>${label}</option>`).join('');
		langWrap.appendChild(fallback);
		customElements.upgrade(langWrap);

		// Beside Delete, not below it. The language is a property OF THE BLOCK, and
		// the header is where every other block-level property lives — a control
		// stranded above the code it describes reads as a form field the block
		// happens to contain. It inherits the header's borderless-at-rest select
		// styling for free: that rule is scoped to `.block-card-header nui-select`,
		// not to a position, so moving it here is the whole trick.
		const headerRight = header.querySelector('.block-header-right');
		headerRight.insertBefore(langWrap, headerRight.querySelector('nui-button'));

		const codeEl = document.createElement('nui-code-editor');
		codeEl.setAttribute('data-lang', parsed.lang);
		codeEl.setAttribute('aria-label', 'Code');
		codeEl.setAttribute('placeholder', 'Code…');
		codeEl.textContent = parsed.code;

		const commit = () => {
			setBlockText(node, serializeCodeBody(langWrap.getValue(), codeEl.value).join('\n'));
			syncToOutputs();
		};
		// The code editor's own Tab handling (four spaces, auto-indent on Enter,
		// closing brackets) replaces everything a bare textarea would need here.
		codeEl.addEventListener('nui-change', commit);

		let langCurrent = parsed.lang;
		langWrap.addEventListener('nui-change', (e) => {
			const val = e.detail?.values?.[0] ?? '';
			// nui-select fires nui-change even when setValue() writes the value the
			// select already holds (setValue dispatches unconditionally), so a
			// setValue() in this handler is change → setValue(same) → change → …
			// down to a stack overflow — the exact regression mountPresetControl's
			// guard documents (d7f0a1b). The select's state already IS val when this
			// fires, so there is nothing to write back; only real changes commit.
			if (val === langCurrent) return;
			langCurrent = val;
			codeEl.lang = val;
			commit();
		});

		body.appendChild(codeEl);
		nodeCard.appendChild(body);
	}

	function renderColumnsNode(nodeCard, node, parentContainer, nodeIdx) {
		const header = document.createElement('div');
		header.className = 'block-card-header columns-header';

		const left = document.createElement('div');
		left.className = 'block-header-left';
		const colCount = node.cols?.length || 2;
		left.innerHTML = `
			<span class="drag-handle"><nui-icon name="drag_indicator"></nui-icon></span>
			<span class="block-idx-badge">C</span>
			<span class="columns-meta-label">${colCount} Columns</span>
		`;

		const right = document.createElement('div');
		right.className = 'block-header-right';
		const styleLabel = document.createElement('span');
		styleLabel.className = 'block-style-label';
		styleLabel.textContent = 'Style:';
		right.appendChild(styleLabel);
		mountPresetControl({
			container: right,
			presets: columnsPresets,
			value: node.attrs?.preset || '',
			labelEl: styleLabel,
			ariaLabel: 'Columns style preset',
			onCommit: (token) => {
				node.attrs = node.attrs || {};
				if (token) node.attrs.preset = token;
				else delete node.attrs.preset;
				syncToOutputs();
			}
		});
		right.appendChild(createNuiIconButton('close', 'Delete', () => deleteNode(parentContainer, nodeIdx)));

		header.appendChild(left);
		header.appendChild(right);
		nodeCard.appendChild(header);

		// Columns Container
		const colsRow = document.createElement('div');
		colsRow.className = 'columns-flex-row';

		(node.cols || []).forEach((col) => {
			const colSlot = document.createElement('div');
			colSlot.className = 'column-slot';

			// Slot style — the col's own preset (mb:col preset=), the same control as the
			// block header: a curated list, unknown tokens shown as themselves, and the
			// same escape hatch for a profile's own vocabulary.
			const styleRow = document.createElement('div');
			styleRow.className = 'col-style-row';
			const styleLab = document.createElement('span');
			styleLab.className = 'block-style-label';
			styleLab.textContent = 'Style:';
			styleRow.appendChild(styleLab);

			mountPresetControl({
				container: styleRow,
				presets: colPresets,
				value: col.attrs?.preset || '',
				labelEl: styleLab,
				ariaLabel: 'Column style preset',
				onCommit: (token) => {
					col.attrs = col.attrs || {};
					if (token) col.attrs.preset = token;
					else delete col.attrs.preset;
					syncToOutputs();
				}
			});

			colSlot.appendChild(styleRow);

			const colNodes = document.createElement('nui-sortable');
			colNodes.className = 'col-nodes-list';
			colNodes.addEventListener('nui-sortable-change', () => commitSortOrder(colNodes, col, 'nodes'));

			col.nodes = col.nodes || [];
			colSlot.appendChild(addStripTop(() => openInsertBlockPalette(col, 0, true)));

			col.nodes.forEach((cNode, cnIdx) => {
				const cEl = renderNode(cNode, col, cnIdx);
				colNodes.appendChild(cEl);
				colNodes.appendChild(addStripBottom(() => openInsertBlockPalette(col, cnIdx + 1, true)));
			});
			colSlot.appendChild(colNodes);

			colsRow.appendChild(colSlot);
		});

		nodeCard.appendChild(colsRow);
	}

	// A var is a NAMED SET of key-value pairs, serialized as one fenced json
	// object (spec §4.4). The editor writes only that form — scalar `value=`
	// and text-fence vars stay legal for hand authors and get a raw fallback
	// editor here, so their bytes survive untouched.
	function renderVarNode(nodeCard, node, parentContainer, nodeIdx) {
		const header = document.createElement('div');
		header.className = 'block-card-header var-header';

		const left = document.createElement('div');
		left.className = 'block-header-left';
		left.innerHTML = `
			<span class="drag-handle"><nui-icon name="drag_indicator"></nui-icon></span>
			<span class="block-idx-badge">V</span>
		`;

		const nameInput = document.createElement('input');
		nameInput.type = 'text';
		nameInput.className = 'nui-native-input var-name-input';
		nameInput.placeholder = 'name';
		nameInput.value = node.name || '';
		nameInput.addEventListener('input', () => {
			node.name = nameInput.value;
			syncToOutputs();
		});
		left.appendChild(nameInput);

		const right = document.createElement('div');
		right.className = 'block-header-right';
		right.appendChild(createNuiIconButton('close', 'Delete', () => deleteNode(parentContainer, nodeIdx)));

		header.appendChild(left);
		header.appendChild(right);
		nodeCard.appendChild(header);

		const body = document.createElement('div');
		body.className = 'block-card-body';
		nodeCard.appendChild(body);

		const isObject = node.value === undefined ||
			(node.value !== null && typeof node.value === 'object' && !Array.isArray(node.value));
		if (isObject) renderPairEditor();
		else renderRawFallback();

		// Pairs are edited in place — only adding/removing a pair rebuilds rows,
		// so typing never loses focus. The node is only touched on commit: a
		// rendered-but-unedited var keeps its authored serialization.
		function renderPairEditor() {
			const wrap = document.createElement('div');
			wrap.className = 'var-pairs';

			const commit = () => {
				const obj = {};
				wrap.querySelectorAll('.var-pair').forEach(row => {
					const key = row.querySelector('.var-key').value.trim();
					if (!key) return;
					obj[key] = parseVarValue(row.querySelector('.var-value').value);
				});
				node.fenced = 'json';
				node.value = obj;
				syncToOutputs();
			};

			const mkRow = (key, val) => {
				const row = document.createElement('div');
				row.className = 'var-pair';

				const keyInput = document.createElement('input');
				keyInput.type = 'text';
				keyInput.className = 'nui-native-input var-key';
				keyInput.placeholder = 'key';
				keyInput.value = key;

				const valInput = document.createElement('input');
				valInput.type = 'text';
				valInput.className = 'nui-native-input var-value';
				valInput.placeholder = 'value (string, 12, true, null, [..], {..})';
				valInput.value = typeof val === 'string' ? val : JSON.stringify(val);

				keyInput.addEventListener('input', commit);
				valInput.addEventListener('input', commit);

				const remove = createNuiIconButton('close', 'Remove pair', () => {
					row.remove();
					commit();
				});

				row.appendChild(keyInput);
				row.appendChild(valInput);
				row.appendChild(remove);
				return row;
			};

			for (const [k, v] of Object.entries(node.value || {})) {
				wrap.appendChild(mkRow(k, v));
			}

			const addBtn = document.createElement('nui-button');
			addBtn.setAttribute('variant', 'outline');
			addBtn.setAttribute('size', 'small');
			const addInner = document.createElement('button');
			addInner.type = 'button';
			addInner.textContent = 'Add pair';
			addBtn.appendChild(addInner);
			customElements.upgrade(addBtn);
			addBtn.addEventListener('click', () => {
				const row = mkRow('', '');
				wrap.insertBefore(row, addBtn);
				row.querySelector('.var-key').focus();
			});
			wrap.appendChild(addBtn);

			body.appendChild(wrap);
		}

		// Scalars, arrays and text payloads keep their authored form. JSON is
		// committed only while it parses — a json fence must never hold invalid
		// JSON (spec §4.4/§7); an unparsable draft is marked, not written.
		function renderRawFallback() {
			// A scalar from a plain value= attribute (no fence) is a one-line
			// affair — the prose-height textarea swallows the card for `12`.
			if (!node.fenced && (node.value === null || typeof node.value !== 'object')) {
				const input = document.createElement('input');
				input.type = 'text';
				input.className = 'nui-native-input var-scalar-input';
				input.value = String(node.value ?? '');
				input.placeholder = 'value (string, 12, true, null)';
				input.addEventListener('input', () => {
					node.value = parseVarValue(input.value);
					syncToOutputs();
				});
				body.appendChild(input);
				return;
			}
			const area = document.createElement('textarea');
			area.className = 'block-raw-textarea var-raw';
			area.spellcheck = false;
			area.value = node.fenced === 'text' || typeof node.value === 'string'
				? String(node.value ?? '')
				: JSON.stringify(node.value);
			area.title = node.fenced === 'text'
				? 'Text payload'
				: 'JSON payload — applied when it parses';
			area.addEventListener('input', () => {
				if (node.fenced === 'text') {
					node.value = area.value;
					syncToOutputs();
					return;
				}
				try {
					node.value = JSON.parse(area.value);
					area.classList.remove('invalid');
					syncToOutputs();
				} catch {
					area.classList.add('invalid');
				}
			});
			body.appendChild(area);
		}

		// Pair values are typed: "12"/"true"/"null"/JSON parse as themselves,
		// anything else stays a string.
		function parseVarValue(str) {
			const s = str.trim();
			if (!s) return '';
			try { return JSON.parse(s); } catch { return str; }
		}
	}

	// ── Node & Section Manipulations ──
	function getBlockText(node) {
		if (!node) return '';
		if (node.lines) return (node.lines || []).join('\n');
		if (node.type === 'md') return (node.lines || []).join('\n');
		if (node.nodes && node.nodes.length) {
			return node.nodes.map(getBlockText).filter(Boolean).join('\n\n');
		}
		return '';
	}

	function setBlockText(node, text) {
		const lines = String(text || '').split('\n');
		if (node.type === 'md') {
			node.lines = lines;
		} else {
			node.nodes = [{ type: 'md', lines }];
		}
	}

	// ── Media Blocks ──
	// MD-Blocks defines a media block structurally, not by its preset: the block's
	// first node is an image or an image list, and everything after the images is
	// the caption. Detecting by that shape keeps the editor and the renderer in
	// agreement — a block cannot look like prose here and render as a figure.
	// A `preset=image:icon` block is NOT media: its asset lives in an `icon=`
	// attribute so the prose stays clean for generic renderers.
	const IMAGE_LINE_RE = /^!\[([^\]]*)\]\(\s*(\S+?)(?:\s+"[^"]*")?\s*\)$/;
	const IMAGE_ITEM_RE = /^[-*]\s+!\[([^\]]*)\]\(\s*(\S+?)(?:\s+"[^"]*")?\s*\)$/;

	function parseMediaBlock(lines) {
		let i = 0;
		while (i < lines.length && lines[i].trim() === '') i++;

		const images = [];
		const re = IMAGE_ITEM_RE.test(lines[i] ?? '') ? IMAGE_ITEM_RE : IMAGE_LINE_RE;
		while (i < lines.length && re.test(lines[i])) {
			const m = lines[i].match(re);
			images.push({ alt: m[1], src: m[2] });
			i++;
		}
		return { images, caption: lines.slice(i) };
	}

	function serializeMediaLines(images, captionLines) {
		const line = (im) => `![${im.alt || ''}](${im.src})`;
		const head = images.length === 1 ? [line(images[0])] : images.map(im => `- ${line(im)}`);
		const caption = captionLines.slice();
		while (caption.length && caption[0].trim() === '') caption.shift();
		return caption.length ? [...head, '', ...caption] : head;
	}

	function isMediaBlock(node) {
		return parseMediaBlock(getBlockText(node).split('\n')).images.length > 0;
	}

	// ── Player Blocks (preset=player) ──
	// A media player block holds one or more audio/video links (optionally with
	// poster for video) followed by a caption. In single form it's [Title](url) or
	// [![Poster](poster)](video.mp4); in list form it's a list of links.
	const PLAYER_EXT_RE = /\.(mp4|webm|mov|m4v|ogv|mp3|wav|ogg|oga|m4a|flac)$/i;
	const PLAYER_LINK_RE = /^\[([^\]]+)\]\(([^)\s]+)\)$/;
	const PLAYER_POSTER_RE = /^\[!\[([^\]]*)\]\(([^)\s]+)\)\]\(([^)\s]+)\)$/;
	const PLAYER_LIST_LINK_RE = /^[-*+]\s+\[([^\]]+)\]\(([^)\s]+)\)$/;
	const PLAYER_LIST_POSTER_RE = /^[-*+]\s+\[!\[([^\]]*)\]\(([^)\s]+)\)\]\(([^)\s]+)\)$/;

	function parsePlayerBlock(lines) {
		let i = 0;
		while (i < lines.length && lines[i].trim() === '') i++;

		const tracks = [];
		const head = lines[i] || '';

		if (PLAYER_POSTER_RE.test(head)) {
			const m = head.match(PLAYER_POSTER_RE);
			tracks.push({ title: m[1], poster: m[2], src: m[3] });
			i++;
		} else if (PLAYER_LINK_RE.test(head)) {
			const m = head.match(PLAYER_LINK_RE);
			tracks.push({ title: m[1], poster: '', src: m[2] });
			i++;
		} else {
			while (i < lines.length) {
				const line = lines[i].trim();
				if (!line) { i++; continue; }
				const mp = line.match(PLAYER_LIST_POSTER_RE);
				const ml = line.match(PLAYER_LIST_LINK_RE);
				if (mp) {
					tracks.push({ title: mp[1], poster: mp[2], src: mp[3] });
					i++;
				} else if (ml) {
					tracks.push({ title: ml[1], poster: '', src: ml[2] });
					i++;
				} else {
					break;
				}
			}
		}

		return { tracks, caption: lines.slice(i) };
	}

	function serializePlayerLines(tracks, captionLines) {
		const formatTrack = (t) => {
			if (t.poster) return `[![${t.title || ''}](${t.poster})](${t.src})`;
			return `[${t.title || t.src}](${t.src})`;
		};

		const head = tracks.length === 1
			? [formatTrack(tracks[0])]
			: tracks.map(t => `- ${formatTrack(t)}`);

		const caption = captionLines.slice();
		while (caption.length && caption[0].trim() === '') caption.shift();
		return caption.length ? [...head, '', ...caption] : head;
	}

	// ── Block types (fixed at creation) ──
	// The type is chosen in the insert palette and never changes in the UI —
	// there is no type conversion, because the types have incompatible body
	// shapes (spec §5.1 "Authored Markdown Shape"). Type is not a file concept:
	// on load it is derived structurally, using the format's own definitions —
	// a link-family preset on a single-link body is a Link block, a first-node
	// image (list) is a Media block (§4.2), everything else is Prose. Derived
	// once and cached on the node (`_type`, session-only, never serialized) so
	// raw-mode edits don't silently retype a block mid-session.
	//
	// The cache is why the hero case needed more than a derivation: an empty body
	// has no structure to read, and the cache would then hold `prose` for the rest
	// of the session. Structural derivation says what a block's OWN body makes it;
	// a cover section says what its content is for. Both are file state.
	const LINK_BODY_RE = /^\[([^\]]*)\]\(([^)\s]*)\)$/;

	function parseLinkBody(text) {
		const m = String(text || '').trim().match(LINK_BODY_RE);
		return m ? { text: m[1], url: m[2] } : null;
	}

	function serializeLinkBody(text, url) {
		const u = String(url || '').trim();
		const t = String(text || '').replace(/[\[\]]/g, '').trim();
		return `[${t || u}](${u})`;
	}

	// A table block's body is a pipe table: a header row followed by a
	// delimiter row. Same derivation style as link/media — the format's own
	// definition (§4.2), no new attribute.
	const TABLE_DELIM_RE = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|\s*$/;

	function isTableBody(text) {
		const lines = String(text || '').split('\n').filter(l => l.trim());
		return lines.length >= 2 && lines[0].trim().startsWith('|') && TABLE_DELIM_RE.test(lines[1].trim());
	}

	// ── Code blocks ──
	// A code block's body is one fenced code block. Fenced code is baseline
	// CommonMark and carries no directive of its own, so — like a table — the
	// editor types it by the body's own shape, not by a preset family. There is
	// deliberately no `code:` preset in the vocabulary: what a code block needs is
	// its language, which the fence's info string already is.
	//
	// The fence is parsed and rebuilt rather than edited as raw text, because the
	// two halves are different jobs: the info string is a small closed set of
	// tokens the highlighter knows, and the body is arbitrary text the author owns
	// byte for byte. Round-tripping through one textarea would put the language in
	// the same free-text field as the code.
	const CODE_FENCE_RE = /^(`{3,})([^\n`]*)\n([\s\S]*?)\n?\1`*$/;

	function parseCodeBody(text) {
		const m = String(text || '').trim().match(CODE_FENCE_RE);
		return m ? { lang: m[2].trim().split(/\s+/)[0] || '', code: m[3] } : null;
	}

	// A block whose ENTIRE body is one fence. A prose block that merely contains a
	// fence is prose — typing it as code would throw away the paragraphs around it.
	function isCodeBody(text) {
		return !!parseCodeBody(text);
	}

	// Indented code inside the fence is content and is preserved exactly; only the
	// fence's own lines are added. Trailing newlines in the textarea are dropped so
	// an empty body writes as ```lang\n``` rather than growing a blank line per save.
	//
	// The fence is grown past the longest backtick run in the body. A Markdown example
	// contains backticks by definition, and a 3-backtick fence would be closed by the
	// example's own — the block would then hold half a fence and re-parse as something
	// else entirely. CommonMark's rule (closing run ≥ opening run) is also what the
	// renderer implements, so both sides agree on which fence is which.
	function serializeCodeBody(lang, code) {
		const body = String(code ?? '').replace(/\s+$/, '');
		const info = String(lang || '').trim();
		let longest = 2;
		for (const run of body.match(/`+/g) || []) longest = Math.max(longest, run.length);
		const fence = '`'.repeat(Math.max(3, longest + 1));
		return body ? [fence + info, body, fence] : [fence + info, fence];
	}

	function isPlayerBlock(node) {
		const preset = String(node.attrs?.preset || '').toLowerCase();
		if (preset !== 'player') return false;
		return parsePlayerBlock(getBlockText(node).split('\n')).tracks.length > 0;
	}

	// A hero section holds exactly one media block — the editor rule, enforced by the
	// canvas giving a hero no add-strips so there can never be a second one. The
	// section's `preset=cover` is durable in the file, while a fresh hero block has no
	// media yet and so nothing for the structural derivation below to read: an empty
	// body derives as prose and the hero arrives as a text card. So a cover section's
	// sole block is media BY the section's declaration. This is also what makes the type
	// survive a reload — `_type` is session-only and never reaches the document.
	function isHeroMediaBlock(node, container) {
		// Sections carry `vars`; columns don't. A column's single block is not a hero's.
		if (!container || !Array.isArray(container.vars)) return false;
		const content = (container.nodes || []).filter(n => !(n.type === 'block' && (n.attrs?.repeat === 'header' || n.attrs?.repeat === 'footer')));
		return content.length === 1 && content[0] === node && isHeroSection(container);
	}

	function blockType(node, container) {
		// Resolved before the cache: a cover section whose only block reads as prose is
		// exactly the broken state this rule exists to prevent, and it must not be
		// frozen in by a type derived while the body was still empty.
		if (isHeroMediaBlock(node, container)) node._type = 'media';
		// Narration is prose BY DECLARATION: kind=narration says the body is spoken
		// Markdown, so a narration block whose body happens to be one link or one fence
		// is still a narration card — and must keep its speaker, which the link/code
		// cards have no control for. Resolved before the cache for the same reason the
		// hero is: narration is an attribute the author can toggle, not a body shape.
		if (isNarrationBlock(node)) node._type = 'prose';
		if (node._type) return node._type;
		if (isPlayerBlock(node)) node._type = 'player';
		else {
			const family = String(node.attrs?.preset || '').toLowerCase().split(':')[0];
			const text = getBlockText(node);
			if (family === 'link' && parseLinkBody(text)) node._type = 'link';
			else if (family === 'table' && isTableBody(text)) node._type = 'table';
			else if (isMediaBlock(node)) node._type = 'media';
			else if (isTableBody(text)) node._type = 'table';
			// Last, because it is the weakest claim: a body that is nothing but one
			// fence is code, but a body that merely contains a fence is prose.
			else if (isCodeBody(text)) node._type = 'code';
			else node._type = 'prose';
		}
		return node._type;
	}

	// Shared media picker. The host's override point: assigning
	// `element.openMediaLibrary` replaces this. Contract:
	//   async ({ multiple = true, filterType = null } = {}) → [{ src, label, thumb }]
	// or [] when cancelled. `thumb` is optional and only feeds the picker tile.
	// The editor never persists what the picker returns; srcs are written verbatim
	// into the markdown, so the host decides paths vs URLs vs object URLs.
	//
	// With no hook assigned the picker opens EMPTY and says so. A shipped addon has
	// no media to offer — the previous built-in list was 130 Playground-relative
	// paths baked into the module, which is demo data in library code and resolves
	// to nothing in any host but this repo's Playground. A host that wants a
	// browser assigns the hook; the Playground demo does exactly that.
	const openMediaLibrary = (opts = {}) =>
		typeof element.openMediaLibrary === 'function'
			? element.openMediaLibrary(opts)
			: emptyMediaLibrary(opts);

	// No library configured: an explicit empty state, not a silent zero-height list.
	// `filterType` still picks the title so the host sees which pick failed to wire.
	async function emptyMediaLibrary({ multiple = true, filterType = null } = {}) {
		const title = filterType === 'player' ? (multiple ? 'Insert Audio / Video' : 'Choose Media Track')
			: multiple ? 'Insert Media' : 'Choose Icon';
		const note = document.createElement('div');
		note.className = 'media-library-empty';
		note.innerHTML = `
			<nui-icon name="image"></nui-icon>
			<p>No media library is wired.</p>
			<p class="media-library-empty-hint">Assign <code>element.openMediaLibrary</code> to browse one.</p>
		`;
		const { dialog, result } = await nui.components.dialog.page(title, note, { contentScroll: false });
		dialog.style.cssText = '--space-page-maxwidth: 720px;';
		await result;
		return [];
	}

	// The same resolution markdownToHtml applies, for the URLs the editor builds
	// ITSELF — thumbnails, the frame, players. Passing `base` to the renderer covers
	// the preview pane and nothing else: a raw `../../images/x.webp` handed to an
	// <img> in this page resolves against the PAGE, not the document, so every
	// document-relative image broke in the canvas while rendering fine beside it.
	// `/`-rooted, absolute-scheme and fragment destinations are left alone, matching
	// the renderer rule for rule — one definition of "relative", not two.
	function resolveDocUrl(url) {
		if (!docBase || !url) return url;
		if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('/') || url.startsWith('#')) return url;
		try {
			return new URL(url, docBase).href;
		} catch (e) {
			return url;
		}
	}

	// Every rich-text editor the canvas builds needs the document base, so an image
	// in a block's prose resolves against the document and not the page. Set before
	// the element is inserted, because it renders on upgrade.
	function createRichText(placeholder) {
		const el = document.createElement('nui-rich-text');
		if (docBase) el.setAttribute('base', docBase);
		if (placeholder) el.setAttribute('placeholder', placeholder);
		return el;
	}

	// Thumbnails are the HOST's business: a path-backed src may have no cheap
	// URL (FS handles, CMS stores), so a host assigns resolveThumb(src, size) →
	// URL (async) or null. Without one the src is used as-is, and a failed load
	// leaves the named file-icon state — a rail of named tiles beats broken images.
	//
	// `size` is what the CALLER needs, not what the host happens to hold: 'thumb'
	// for a rail tile or the icon badge (a 160p plate is right there and wasteful
	// in the frame), 'full' for the frame, which previews the document and must
	// show what the reader gets. A host with one rendition returns it for both;
	// one with a size ladder — the demo's 160p/1080p pair, a CMS's derivatives —
	// picks by name. Returning null is never fatal: the caller falls back to the
	// stored src, so declining a size degrades to the real file, not to nothing.
	async function buildThumb(src, size = 'thumb') {
		// The host is asked with the AUTHORED src — its map is keyed by the stored
		// path — and only the URL that reaches the DOM is resolved.
		const url = resolveDocUrl(typeof element.resolveThumb === 'function'
			? (await element.resolveThumb(src, size)) || src
			: src);
		if (url) {
			const img = document.createElement('img');
			img.src = url;
			img.alt = '';
			// eager, deliberately: lazy images appended into freshly built
			// scrollers can miss the intersection callback and never load.
			img.loading = 'eager';
			return img;
		}
		const icon = document.createElement('nui-icon');
		icon.setAttribute('name', 'image');
		icon.classList.add('media-thumb-icon');
		return icon;
	}

	// ── Style menus ────────────────────────────────────────────────────────────
	// Styles are scoped by block TYPE: the select only offers presets that suit the
	// shape. Every list is derived from the canonical MD-Blocks capability registry
	// (NUI/md-blocks-registry.js) so renderer, Doc Studio and Blocks Editor never
	// drift — and it is derived ON EVERY CALL, never frozen at module load: the
	// registry grows and shrinks through registerPreset()/unregisterPreset(), and a
	// menu that cached its options would need a module reimport to show a preset an
	// adopter registered a second ago.
	//
	// The CURATED sets below are the working vocabulary — the same ones Doc Studio
	// offers, so the two editors never disagree about what a style does. A built-in
	// outside its set is deliberately not offered (`lead` changes nothing in the
	// canvas; the rest are arrangements this editor has no control for). A loaded
	// document's own token still displays and round-trips through the custom hatch
	// on every style select, and anything REGISTERED at runtime is appended whatever
	// the set says — an adopter's preset is theirs to offer.
	const SHIPPED_PRESETS = new Map(PRESETS.map((entry) => [entry.value, entry]));

	const CURATED = {
		block: ['card', 'card:note', 'card:warning', 'list:steps'],
		columns: ['card', 'band'],
		col: ['card', 'card:note', 'card:warning'],
		table: ['table:clean', 'table:clean:fit', 'table:specs'],
		link: ['link:cta', 'link:download'],
		player: ['player'],
		mediaSingle: ['image:hero:bleed', 'image:left', 'image:right', 'image:left:small', 'image:right:small'],
		mediaGallery: ['gallery', 'gallery:featured', 'gallery:mosaic', 'gallery:row', 'gallery:masonry']
	};

	// Identity, not value: a runtime registration replaces the descriptor object the
	// registry hands out, so `SHIPPED_PRESETS.get(value) !== entry` is what tells an
	// override of a built-in apart from the built-in itself.
	function isRuntimeEntry(entry) {
		return entry.value !== '' && SHIPPED_PRESETS.get(entry.value) !== entry;
	}

	function styleOptions(scope, allowed, defaultLabel, { withDefault = true } = {}) {
		const allow = new Set(allowed);
		return presetsFor(scope, { defaultLabel })
			.filter((entry) => entry.value === ''
				? withDefault
				: allow.has(entry.value) || isRuntimeEntry(entry))
			.map(({ value, label }) => ({ value, label }));
	}

	const leafPresets = () => styleOptions('block', CURATED.block, 'Standard Prose');
	const columnsPresets = () => styleOptions('columns', CURATED.columns, 'Default');
	const tablePresets = () => styleOptions('table', CURATED.table, 'Table: Default Grid');
	const colPresets = () => styleOptions('col', CURATED.col, 'Plain');
	const linkPresets = () => styleOptions('link', CURATED.link, 'Plain Link', { withDefault: false });
	const playerPresets = () => styleOptions('player', CURATED.player, 'Auto', { withDefault: false });

	// A media block's vocabulary follows its own shape: one plate is a figure, several
	// are a gallery. Resolved per paint, so adding a second image re-offers the list.
	const mediaPresets = (imageCount) => (imageCount > 1
		? styleOptions('media', CURATED.mediaGallery, 'Media: Gallery')
		: styleOptions('media', CURATED.mediaSingle, 'Media: Figure'));

	// Code blocks carry no style: the format has no `code` preset family, so the
	// select offers only the unset state plus the custom hatch every style select
	// ends with. The hatch stays because a profile can still put a token here.
	const CODE_PRESETS = [
		{ value: '', label: 'Code' }
	];

	// Every token nui-syntax-highlight.js branches on — five grammars, six tokens
	// (`html`/`xml` share a branch, as do `js`/`javascript` and `ts`/`typescript`).
	// The long aliases are deliberately absent: they highlight identically and one
	// entry per language is what a picker is for. Everything else still fences and
	// still copies — it just renders unhighlighted — so the menu is the set worth
	// offering, not every language a reader might type. A language outside it is
	// still accepted, and joins the list on load (see the render).
	const CODE_LANGS = [
		{ value: '', label: 'Plain text' },
		{ value: 'js', label: 'JavaScript' },
		{ value: 'ts', label: 'TypeScript' },
		{ value: 'html', label: 'HTML' },
		{ value: 'xml', label: 'XML' },
		{ value: 'css', label: 'CSS' },
		{ value: 'json', label: 'JSON' }
	];

	// Block option sets are scoped by the section template: in a hero, the media
	// block's preset is the cover's ARRANGEMENT, nothing else. Auto = the
	// enhanced-renderer's default: a single plate fills, multiple plates ROTATE
	// (slideshow, 5s crossfade, pausable). Row pins the static even split.
	//
	// It still goes through the shared resolver, with an empty curated set: a hero's
	// media block IS a media block, so a preset an adopter registered for `media` is
	// theirs to offer here too — and an override of `gallery:row` replaces this
	// editor's own row instead of standing beside it as a duplicate.
	const heroMediaPresets = () => {
		const base = [
			{ value: '', label: 'Auto' },
			{ value: 'gallery:row', label: 'Row (static, even split)' }
		];
		const registered = styleOptions('media', [], 'Auto', { withDefault: false });
		const overridden = new Set(registered.map((option) => option.value));
		return base.filter((option) => !overridden.has(option.value)).concat(registered);
	};

	// Drag-reorder commit: the sortable already arranged the DOM; mirror that
	// order into the data and re-render (the add-strips between cards are
	// positional, so they rebuild). Nodes not rendered as items (repeat chrome
	// blocks) keep their original slots. No-op drags (dropped where started)
	// skip the rebuild.
	function commitSortOrder(listEl, holder, prop) {
		const domOrder = [...listEl.querySelectorAll(':scope > nui-sortable-item')].map(el => Number(el.dataset.nodeIndex));
		if (domOrder.length < 2) return;
		const arr = holder[prop];
		const moved = new Set(domOrder);
		const movedNodes = domOrder.map(i => arr[i]);
		let k = 0;
		const next = arr.map((n, i) => moved.has(i) ? movedNodes[k++] : n);
		if (next.every((n, i) => n === arr[i])) return;
		holder[prop] = next;
		renderVisualEditor();
		syncToOutputs();
	}

	function deleteSection(index) {
		const main = currentDoc.mains?.[0];
		if (!main || !main.sections) return;
		if (main.sections.length <= 1) {
			main.sections[0] = { attrs: { label: 'Section 1' }, vars: [], nodes: [] };
		} else {
			main.sections.splice(index, 1);
		}
		renderVisualEditor();
		syncToOutputs();
	}

	function deleteNode(container, index) {
		if (!container.nodes) return;
		container.nodes.splice(index, 1);
		renderVisualEditor();
		syncToOutputs();
	}

	// ── Insert Block Palette Dialog ──
	async function openInsertBlockPalette(targetContainer, insertIdx, isInsideColumn = false) {
		// The palette is the ONLY place a block's type is chosen — after creation
		// the type is fixed. Groups mirror the ontology: Content (styling blocks),
		// Layout (containers), Data (vars). Card entries are templates (spec §5.1):
		// they create prose blocks with a preset, not new types.
		const dialogHtml = `
			<div class="palette-group">
				<div class="palette-group-label">Content</div>
				<div class="palette-grid">
					<div class="palette-item" data-type="prose">
						<div class="palette-icon"><nui-icon name="article"></nui-icon></div>
						<div class="palette-text">
							<strong>Markdown Prose</strong>
							<span>Paragraphs, headings, and lists</span>
						</div>
					</div>
					<div class="palette-item" data-type="narration">
						<div class="palette-icon"><nui-icon name="mic"></nui-icon></div>
						<div class="palette-text">
							<strong>Narration</strong>
							<span>Spoken delivery text — not shown on the slide (kind=narration)</span>
						</div>
					</div>
					<div class="palette-item" data-type="card-note">
						<div class="palette-icon"><nui-icon name="info"></nui-icon></div>
						<div class="palette-text">
							<strong>Note Card</strong>
							<span>Callout box (preset=card:note)</span>
						</div>
					</div>
					<div class="palette-item" data-type="card-warning">
						<div class="palette-icon"><nui-icon name="warning"></nui-icon></div>
						<div class="palette-text">
							<strong>Warning Card</strong>
							<span>Alert callout (preset=card:warning)</span>
						</div>
					</div>
					<div class="palette-item" data-type="card-stat">
						<div class="palette-icon"><nui-icon name="bar_chart"></nui-icon></div>
						<div class="palette-text">
							<strong>Stat / KPI Callout</strong>
							<span>Highlighted number/metric</span>
						</div>
					</div>
					<div class="palette-item" data-type="media-figure">
						<div class="palette-icon"><nui-icon name="image"></nui-icon></div>
						<div class="palette-text">
							<strong>Media Figure</strong>
							<span>Image(s) with an optional caption</span>
						</div>
					</div>
					<div class="palette-item" data-type="media-player">
						<div class="palette-icon"><nui-icon name="play"></nui-icon></div>
						<div class="palette-text">
							<strong>Media Player</strong>
							<span>Video or audio inline player (preset=player)</span>
						</div>
					</div>
					<div class="palette-item" data-type="link-cta">
						<div class="palette-icon"><nui-icon name="link"></nui-icon></div>
						<div class="palette-text">
							<strong>Link / CTA</strong>
							<span>Button-style link — text + URL</span>
						</div>
					</div>
					<div class="palette-item" data-type="table">
						<div class="palette-icon"><nui-icon name="table_view"></nui-icon></div>
						<div class="palette-text">
							<strong>Table</strong>
							<span>Pipe table with presentation styles</span>
						</div>
					</div>
					<div class="palette-item" data-type="code">
						<div class="palette-icon"><nui-icon name="code"></nui-icon></div>
						<div class="palette-text">
							<strong>Code Block</strong>
							<span>Fenced code with a language</span>
						</div>
					</div>
				</div>
			</div>
			${!isInsideColumn ? `
			<div class="palette-group">
				<div class="palette-group-label">Layout</div>
				<div class="palette-grid">
					<div class="palette-item" data-type="columns-two">
						<div class="palette-icon"><nui-icon name="view_column"></nui-icon></div>
						<div class="palette-text">
							<strong>Two Columns</strong>
							<span>Side-by-side layout (weights=[1,1])</span>
						</div>
					</div>
					<div class="palette-item" data-type="columns-three">
						<div class="palette-icon"><nui-icon name="view_column"></nui-icon></div>
						<div class="palette-text">
							<strong>Three Columns</strong>
							<span>Triple column layout (weights=[1,1,1])</span>
						</div>
					</div>
				</div>
			</div>
			<div class="palette-group">
				<div class="palette-group-label">Data</div>
				<div class="palette-grid">
					<div class="palette-item" data-type="var">
						<div class="palette-icon"><nui-icon name="data_object"></nui-icon></div>
						<div class="palette-text">
							<strong>Named Variable</strong>
							<span>mb:var metadata field</span>
						</div>
					</div>
				</div>
			</div>
			` : ''}
		`;

		const { dialog, main: dialogMain, result } = await nui.components.dialog.page(
			'Insert Block',
			dialogHtml,
			{
				placement: 'center',
				buttons: [
					{ label: 'Cancel', value: 'cancel', type: 'outline' }
				]
			}
		);

		// Handle selection
		const scope = dialogMain || dialog;
		scope.querySelectorAll('.palette-item').forEach(item => {
			item.addEventListener('click', () => {
				const type = item.dataset.type;
				dialog.close();
				dialog.remove();
				createAndInsertBlock(targetContainer, insertIdx, type);
			});
		});

		await result;
	}

	// Every new block starts EMPTY.
	//
	// Seed text is written into the DOCUMENT, where it is indistinguishable from
	// something the author wrote and it survives every save. A stat card seeded
	// `# 99.9% / System Uptime` does not read as demo data on a live page — it reads
	// as a claim the site is making. The player block below was already fixed this
	// way for exactly that reason; the rest were simply left behind.
	//
	// What the seed bought was discoverability — "what is this block for?" — and
	// that is a DISPLAY need, not a storage need. Every block body here already has
	// an editor-chrome empty state (a placeholder on the rich-text editor and the
	// code editor, field placeholders on a link, upload buttons on media, `Add pair`
	// on a var), so the hint survives without a single character entering the file.
	// One behaviour for the Playground and for a deployed host: a demo that seeds and
	// a host that does not are not the same product, and the demo would stop being
	// evidence for the thing it is demoing.
	function createAndInsertBlock(targetContainer, insertIdx, type) {
		let newNode = null;
		const emptyBody = () => [{ type: 'md', lines: [''] }];

		if (type === 'prose') {
			newNode = {
				type: 'block',
				attrs: { id: generateId('b') },
				nodes: emptyBody()
			};
		} else if (type === 'narration') {
			// Prose-shaped body, delivery role. Narration is a KIND, not a preset — the
			// palette writes the clean form, and a legacy `preset=narration` document is
			// migrated to it on that block's first edit.
			newNode = {
				type: 'block',
				attrs: { id: generateId('b'), kind: 'narration' },
				nodes: emptyBody()
			};
		} else if (type === 'card-note') {
			newNode = {
				type: 'block',
				attrs: { id: generateId('b'), preset: 'card:note' },
				nodes: emptyBody()
			};
		} else if (type === 'card-warning') {
			newNode = {
				type: 'block',
				attrs: { id: generateId('b'), preset: 'card:warning' },
				nodes: emptyBody()
			};
		} else if (type === 'card-stat') {
			newNode = {
				type: 'block',
				attrs: { id: generateId('b'), preset: 'card:stat' },
				nodes: emptyBody()
			};
		} else if (type === 'media-figure') {
			newNode = {
				type: 'block',
				_type: 'media',
				attrs: { id: generateId('b') },
				nodes: emptyBody()
			};
		} else if (type === 'media-player') {
			newNode = {
				type: 'block',
				_type: 'player',
				attrs: { id: generateId('b'), kind: 'video', preset: 'player' },
				nodes: emptyBody()
			};
		} else if (type === 'link-cta') {
			newNode = {
				type: 'block',
				_type: 'link',
				attrs: { id: generateId('b'), preset: 'link:cta' },
				nodes: emptyBody()
			};
		} else if (type === 'table') {
			newNode = {
				type: 'block',
				_type: 'table',
				attrs: { id: generateId('b') },
				nodes: emptyBody()
			};
		} else if (type === 'code') {
			newNode = {
				type: 'block',
				_type: 'code',
				attrs: { id: generateId('b') },
				nodes: emptyBody()
			};
		} else if (type === 'columns-two') {
			const emptyColumn = () => ({
				attrs: {},
				nodes: [{ type: 'block', attrs: { id: generateId('b') }, nodes: emptyBody() }]
			});
			newNode = {
				type: 'columns',
				attrs: { id: generateId('cols'), weights: [1, 1] },
				cols: [emptyColumn(), emptyColumn()]
			};
		} else if (type === 'columns-three') {
			const emptyColumn = () => ({
				attrs: {},
				nodes: [{ type: 'block', attrs: { id: generateId('b') }, nodes: emptyBody() }]
			});
			newNode = {
				type: 'columns',
				attrs: { id: generateId('cols'), weights: [1, 1, 1] },
				cols: [emptyColumn(), emptyColumn(), emptyColumn()]
			};
		} else if (type === 'var') {
			// Canonical form: name + fenced json object of key-value pairs. The value
			// starts empty — the pair editor shows an `Add pair` button and no rows, so
			// `enabled: true` would be a fact about the document that nobody chose. The
			// NAME is the exception: spec §4.4 makes it required, so an unnamed var cannot
			// serialize at all. It is the identifier here, in the same category as the
			// generated block id, not authored content.
			newNode = {
				type: 'var',
				name: 'settings',
				fenced: 'json',
				value: {}
			};
		}

		if (newNode) {
			// The palette fixes the block's type at creation — stamp it so the
			// canvas never re-derives it from body content mid-session.
			if (newNode.type === 'block' && !newNode._type) newNode._type = 'prose';
			targetContainer.nodes = targetContainer.nodes || [];
			targetContainer.nodes.splice(insertIdx, 0, newNode);
			renderVisualEditor();
			syncToOutputs();
		}
	}

	// Is this container a hero section? Sections carry `vars`; columns don't — the
	// guard keeps a media block inside a column on the full palette.
	function inHeroContext(container) {
		return !!(container && Array.isArray(container.vars) && isHeroSection(container));
	}

	// ── Section Templates ──
	// Templates are FUNCTIONS, not stored state (spec §5.1: composite editor palette
	// entries expand into primitives; they are not vocabulary). The file only ever
	// holds simple presets — the template is re-derived from preset + content shape
	// on every render, so the UI can never disagree with the document.

	// A section is a HERO when its preset family is `cover`, or when its whole
	// content is exactly one media block (a contain-mode hero). A normal section
	// that a user fills with a single media block IS a hero — same structure,
	// same treatment.
	function isHeroSection(sec) {
		const family = String(sec.attrs?.preset || '').toLowerCase().split(':')[0];
		if (family === 'cover') return true;
		const content = (sec.nodes || []).filter(n => !(n.type === 'block' && (n.attrs?.repeat === 'header' || n.attrs?.repeat === 'footer')));
		return content.length === 1 && content[0].type === 'block' && isMediaBlock(content[0]);
	}

	// Section options <-> preset token. The cover height is a NAMED aspect-ratio
	// variant (square/wide/banner/strip), never a raw value — spec §3 bans style
	// values on directives, and a width-relative ratio works in every profile.
	//
	// The popover models only what it can label. A FAMILY it does not know
	// (`teaser`) and any SEGMENT it does not own (`cover:filmstrip`) belong to a
	// profile, and inventing a replacement for them is worse than not offering the
	// control at all: `cover:filmstrip` composed as `cover` is silent data loss on
	// a change to an unrelated option. So `modeled` gates the whole panel and
	// `extras` rides along with every token it writes.
	const SEC_FAMILIES = new Set(['', 'cover', 'band']);
	const SEC_MODELED = new Set(['cover', 'band', 'bleed', 'inverted', 'square', 'banner', 'strip']);

	function parseSecOpts(sec) {
		const parts = String(sec.attrs?.preset || '').toLowerCase().split(':').filter(Boolean);
		const family = parts[0] || '';
		return {
			family,
			modeled: SEC_FAMILIES.has(family),
			extras: parts.filter(p => !SEC_MODELED.has(p)),
			placement: family === 'cover' ? 'cover' : 'contain',
			ratio: family === 'cover' && ['square', 'banner', 'strip'].includes(parts[1]) ? parts[1] : 'wide',
			band: family === 'band',
			bleed: parts.includes('bleed'),
			inverted: parts.includes('inverted')
		};
	}

	function composePreset(opts) {
		// Unmodelled segments keep their place at the end of the token, so an option
		// this panel does own can still be changed without touching what it does not.
		const tail = opts.extras.map(e => ':' + e).join('');
		if (opts.placement === 'cover') {
			return 'cover' + (opts.ratio && opts.ratio !== 'wide' ? ':' + opts.ratio : '') + tail;
		}
		if (opts.band) {
			// The registry's canonical token is `band:inverted:bleed`, so the modifier
			// before the variant. The renderer maps modifier and variant to independent
			// classes, so both orders paint the same — but only this one is a token the
			// registry knows, and a section authored as `band:inverted:bleed` must come
			// back byte-identical after an unrelated option change.
			return 'band' + (opts.inverted ? ':inverted' : '') + (opts.bleed ? ':bleed' : '') + tail;
		}
		return '';
	}

	// The canvas mirrors the section's cover options: a cover hero's media frame
	// fills and crops like the rendered cover (same aspect-ratio tokens), a contain
	// hero shows the image whole. Called on render and live from the options popover.
	function applyCoverPreview(secEl, sec) {
		if (!secEl) return;
		const hero = isHeroSection(sec);
		secEl.classList.toggle('section-hero', hero);
		const card = secEl.querySelector('.editor-media-card');
		if (!card) return;
		const opts = parseSecOpts(sec);
		const cover = hero && opts.placement === 'cover';
		card.classList.toggle('editor-cover', cover);
		card.classList.toggle('editor-cover-square', cover && opts.ratio === 'square');
		card.classList.toggle('editor-cover-banner', cover && opts.ratio === 'banner');
		card.classList.toggle('editor-cover-strip', cover && opts.ratio === 'strip');
	}

	// Section options live in a nui-popover bubble anchored to the gear — the tooltip's
	// surface, holding controls. The bubble sits in the top layer, so the section card's
	// `overflow: hidden` cannot clip it, and outside-click and Escape dismissal are the
	// platform's rather than ours. Built once per section, after the section is in the
	// document: the panel resolves its trigger by id at upgrade time. The gear is the
	// trigger, so nothing here toggles anything.
	function buildSectionOptions(sec, chip, header, triggerId) {
		const hero = isHeroSection(sec);
		const opts = parseSecOpts(sec);
		const pop = document.createElement('nui-popover');
		pop.setAttribute('for', triggerId);
		pop.setAttribute('aria-label', 'Section options');
		// Pinned below the gear rather than left on `auto`: auto prefers `top` whenever
		// there is room, which is the right call for a tooltip but wrong for a menu that
		// belongs to a section header. The placement is still clamped into the viewport,
		// so a section near the bottom of the screen keeps the panel on-screen.
		pop.setAttribute('placement', 'bottom');

		const apply = () => {
			sec.attrs = sec.attrs || {};
			const preset = composePreset(opts);
			if (preset) sec.attrs.preset = preset;
			else delete sec.attrs.preset;
			const chipText = isHeroSection(sec) ? 'Hero' : (preset.startsWith('band') ? 'Band' : '');
			chip.textContent = chipText;
			chip.style.display = chipText ? '' : 'none';
			applyCoverPreview(header.closest('.editor-section-card'), sec);
			syncToOutputs();
		};

		const mkRow = (labelText, control) => {
			const row = document.createElement('div');
			row.className = 'section-opts-row';
			const lab = document.createElement('label');
			lab.textContent = labelText;
			row.appendChild(lab);
			row.appendChild(control);
			return row;
		};

		const mkCheck = (checked, onChange) => {
			const input = document.createElement('input');
			input.type = 'checkbox';
			input.checked = checked;
			input.addEventListener('change', () => onChange(input.checked));
			return input;
		};

		// Items are declared here but applied after the panel is in the document: the
		// select builds its state in connectedCallback, so setItems() does not exist on a
		// detached element. Writing the slotted <select> instead would work, but that is
		// the documented fallback rather than the entry API.
		const pendingSelects = [];
		const mkSelect = (options, current, onChange) => {
			const wrap = document.createElement('nui-select');
			wrap.setAttribute('size', 'small');
			wrap.appendChild(document.createElement('select'));
			customElements.upgrade(wrap);
			pendingSelects.push({ wrap, options, current, onChange });
			return wrap;
		};

		// A section whose preset family this panel does not model gets NO controls — not
		// disabled ones. The rows below describe `cover` and `band`, so offering them for
		// `teaser` would rewrite the author's FAMILY as though it were one of their
		// segments (`band` + the preserved extras → `band:teaser`), which is a different
		// token with a different meaning. The token is preserved verbatim and shown; that
		// is the whole job here, and doing less would be worse than doing nothing.
		if (!opts.modeled) {
			const value = document.createElement('span');
			value.className = 'section-opts-static';
			value.textContent = sec.attrs?.preset || '';
			pop.appendChild(mkRow('Preset', value));
			const note = document.createElement('p');
			note.className = 'section-opts-note';
			note.textContent = 'A profile preset. The options here describe the built-in templates (cover, band) only, so this token is left exactly as authored.';
			pop.appendChild(note);
			header.appendChild(pop);
			return pop;
		}

		if (hero) {
			const ratioRow = mkRow('Aspect ratio', mkSelect(
				[['square', 'Square (1:1)'], ['wide', 'Wide (16:9)'], ['banner', 'Banner (16:5)'], ['strip', 'Strip (16:3)']],
				opts.ratio,
				(v) => { opts.ratio = v || 'wide'; apply(); }
			));
			const bandRow = mkRow('Band', mkCheck(opts.band, (c) => { opts.band = c; if (!c) { opts.inverted = false; opts.bleed = false; } syncRows(); apply(); }));
			const bleedRow = mkRow('Bleed (edge-to-edge)', mkCheck(opts.bleed, (c) => { opts.bleed = c; apply(); }));
			const invRow = mkRow('Inverted', mkCheck(opts.inverted, (c) => { opts.inverted = c; apply(); }));

			pop.appendChild(mkRow('Placement', mkSelect(
				[['cover', 'Cover — media is the background'], ['contain', 'Contain — media shown whole']],
				opts.placement,
				(v) => { opts.placement = v || 'cover'; syncRows(); apply(); }
			)));
			pop.appendChild(ratioRow);
			pop.appendChild(bandRow);
			pop.appendChild(bleedRow);
			pop.appendChild(invRow);

			function syncRows() {
				ratioRow.style.display = opts.placement === 'cover' ? '' : 'none';
				bandRow.style.display = opts.placement === 'contain' ? '' : 'none';
				bleedRow.style.display = (opts.placement === 'contain' && opts.band) ? '' : 'none';
				invRow.style.display = (opts.placement === 'contain' && opts.band) ? '' : 'none';
			}
			syncRows();
		} else {
			const bandRow = mkRow('Band (colored background)', mkCheck(opts.band, (c) => { opts.band = c; if (!c) { opts.inverted = false; opts.bleed = false; } syncRows(); apply(); }));
			const bleedRow = mkRow('Bleed (edge-to-edge)', mkCheck(opts.bleed, (c) => { opts.bleed = c; apply(); }));
			const invRow = mkRow('Inverted (high contrast)', mkCheck(opts.inverted, (c) => { opts.inverted = c; apply(); }));
			pop.appendChild(bandRow);
			pop.appendChild(bleedRow);
			pop.appendChild(invRow);
			function syncRows() {
				bleedRow.style.display = opts.band ? '' : 'none';
				invRow.style.display = opts.band ? '' : 'none';
			}
			syncRows();
		}

		header.appendChild(pop);

		pendingSelects.forEach(({ wrap, options, current, onChange }) => {
			wrap.setItems(options.map(([value, label]) => ({ value, label })));
			if (current) wrap.setValue(current);
			wrap.addEventListener('nui-change', (e) => onChange(e.detail?.values?.[0] ?? ''));
		});

		return pop;
	}

	// ── Add Section (template dialog) ──
	async function openSectionTemplateDialog(insertAt) {
		const dialogHtml = `
			<div class="palette-grid">
				<div class="palette-item" data-type="normal">
					<div class="palette-icon"><nui-icon name="article"></nui-icon></div>
					<div class="palette-text">
						<strong>Normal Section</strong>
						<span>Headings, text, media — any blocks. Optional colored band via section options.</span>
					</div>
				</div>
				<div class="palette-item" data-type="hero">
					<div class="palette-icon"><nui-icon name="image"></nui-icon></div>
					<div class="palette-text">
						<strong>Hero Section</strong>
						<span>One media block as a visual feature — background media with overlay text.</span>
					</div>
				</div>
			</div>
		`;

		const { dialog, main: dialogMain, result } = await nui.components.dialog.page(
			'Add Section',
			dialogHtml,
			{
				placement: 'center',
				buttons: [
					{ label: 'Cancel', value: 'cancel', type: 'outline' }
				]
			}
		);

		const scope = dialogMain || dialog;
		scope.querySelectorAll('.palette-item').forEach(item => {
			item.addEventListener('click', () => {
				dialog.close();
				dialog.remove();
				addSection(insertAt, item.dataset.type);
			});
		});

		await result;
	}

	function addSection(insertAt, template = 'normal') {
		const main = currentDoc.mains?.[0];
		if (!main) return;
		main.sections = main.sections || [];
		const hero = template === 'hero';
		// Empty, for the same reason every block is (see createAndInsertBlock). A hero
		// is unaffected by starting empty: `isHeroMediaBlock` types a cover section's
		// SOLE block as media from the section's own preset, so an empty hero body
		// arrives as a media block showing its upload empty state — which is what a
		// fresh hero should be anyway, since it has no image yet.
		const newSec = {
			attrs: hero ? { id: generateId('sec'), preset: 'cover' } : { id: generateId('sec') },
			vars: [],
			nodes: [{ type: 'block', attrs: { id: generateId('b') }, nodes: [{ type: 'md', lines: [''] }] }]
		};
		if (hero) newSec.attrs.preset = 'cover';
		if (typeof insertAt === 'number') {
			main.sections.splice(insertAt, 0, newSec);
		} else {
			main.sections.push(newSec);
		}
		renderVisualEditor();
		syncToOutputs();
	}

	btnAddSecTop?.addEventListener('click', () => openSectionTemplateDialog(0));
	btnAddSecBottom?.addEventListener('click', () => openSectionTemplateDialog());

	// ── Projection health ─────────────────────────────────────────────────────
	// The same engine Doc Studio's topbar uses (NUI/md-blocks-diagnostics.js), over
	// the document as it would be saved. The badge is refreshed from syncToOutputs(),
	// so it always describes what serialize() returns right now — never a stale
	// snapshot from the last time somebody opened the dialog.
	const DIAG_PROFILES = [
		{ id: 'web', label: 'Web' },
		{ id: 'print', label: 'Print' },
		{ id: 'slides', label: 'Slides' }
	];
	let diagProfile = 'web';

	function diagnose(targetProfile = diagProfile, markdown = util.serializeBlocks(currentDoc)) {
		return diagnoseDocument(markdown, { profile: targetProfile });
	}

	function refreshHealthBadge(markdown) {
		const host = be('health');
		if (!host) return;
		const report = diagnose(diagProfile, markdown);
		const issues = report.summary.errors + report.summary.warnings;
		host.querySelector('nui-icon')?.setAttribute('name', issues > 0 ? 'warning' : 'check_circle');
		const label = host.querySelector('[data-be="health-label"]');
		if (label) label.textContent = issues > 0 ? `${issues} issue${issues === 1 ? '' : 's'}` : 'Healthy';
		host.classList.toggle('is-warn', issues > 0);
		const title = `Projection diagnostics (${diagProfile}) — ${report.summary.errors} errors, `
			+ `${report.summary.warnings} warnings, ${report.summary.info} notes`;
		const inner = host.querySelector('button');
		if (inner) {
			inner.setAttribute('title', title);
			inner.setAttribute('aria-label', title);
		}
		host.dataset.beHealth = String(issues);
	}

	async function openDiagnosticsDialog() {
		const { dialog, main, result } = await nui.components.dialog.page('Projection diagnostics', '', {
			buttons: [{ label: 'Close', value: 'close', type: 'primary' }]
		});
		dialog.el('dialog')?.classList.add('be-diag-dialog');

		const container = document.createElement('div');
		container.className = 'be-diag';

		const targets = document.createElement('nui-button-container');
		targets.setAttribute('variant', 'segmented');
		targets.setAttribute('role', 'group');
		targets.setAttribute('aria-label', 'Projection target');
		const targetButtons = DIAG_PROFILES.map((spec) => {
			const host = document.createElement('nui-button');
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = spec.label;
			button.dataset.profile = spec.id;
			host.appendChild(button);
			host.addEventListener('click', () => {
				diagProfile = spec.id;
				paint();
			});
			targets.appendChild(host);
			return { spec, host };
		});
		container.appendChild(targets);

		const body = document.createElement('div');
		body.className = 'be-diag-body';
		container.appendChild(body);
		(main || dialog).appendChild(container);

		function paint() {
			for (const { spec, host } of targetButtons) {
				if (spec.id === diagProfile) host.setAttribute('state', 'active');
				else host.removeAttribute('state');
			}
			const report = diagnose(diagProfile);
			body.textContent = '';

			const summary = document.createElement('p');
			summary.className = 'be-diag-summary';
			summary.textContent = `${diagProfile.toUpperCase()} projection — ${report.summary.errors} errors, `
				+ `${report.summary.warnings} warnings, ${report.summary.info} notes.`;
			body.appendChild(summary);

			if (!report.items.length) {
				const clean = document.createElement('p');
				clean.className = 'be-diag-empty';
				clean.textContent = 'No issues found for this projection target.';
				body.appendChild(clean);
			} else {
				const list = document.createElement('ul');
				list.className = 'be-diag-list';
				for (const item of report.items) {
					const li = document.createElement('li');
					li.className = `be-diag-item is-${item.severity}`;
					const badge = document.createElement('span');
					badge.className = 'be-diag-badge';
					badge.textContent = item.code;
					const message = document.createElement('span');
					message.className = 'be-diag-msg';
					message.textContent = item.message;
					li.append(badge, message);
					list.appendChild(li);
				}
				body.appendChild(list);
			}
			refreshHealthBadge();
		}

		paint();
		await result;
	}

	be('health')?.addEventListener('click', () => openDiagnosticsDialog());

	// ── Two-Way Sync ──
	function syncToOutputs({ emit = true } = {}) {
		if (isSyncing) return;
		isSyncing = true;
		try {
			const md = util.serializeBlocks(currentDoc);
			// `base` makes the RENDER resolve the document's own relative paths. It does
			// not touch `md` — the serialized markdown keeps the paths as authored, so
			// saving preserves a document that still renders in GitHub, VS Code and a
			// bare <nui-markdown src>. The pop-out inherits the same resolved URLs from
			// this one render instead of re-resolving against its own blank page.
			const html = util.markdownToHtml(md, { base: docBase });
			if (livePreview) {
				livePreview.innerHTML = html;
				util.enhanceSlideshows?.(livePreview);
				util.enhancePlayers?.(livePreview);
				// Narration is playable by default (browser speech), but only through
				// the enhancement pass — raw injected HTML carries no control.
				util.enhanceNarration?.(livePreview);
			}
			renderPreviewWindow(html);
			refreshHealthBadge(md);
			// load() syncs outputs (preview, window) but does NOT announce a
			// change: loading a document is not editing it. Hosts debounce
			// nui-change into autosave — a load echo would mark files dirty.
			if (emit) element.dispatchEvent(new CustomEvent('nui-change', {
				detail: { doc: currentDoc, markdown: md },
				bubbles: true
			}));
		} finally {
			isSyncing = false;
		}
	}

	// ── Preview Modes ──
	// The canvas is always the editing surface. The preview is either beside it (inline),
	// put away (hidden), or in its own window. When it is not inline the divider has
	// nothing to divide, so the canvas takes the full width on its own.
	function setPreviewMode(mode) {
		// no-preview locks the editor to the hidden preview; a mode the layout
		// cannot hold would be a lie on every render.
		if (cfg.previewHidden) mode = 'hidden';
		if (mode === 'window' && !ensurePreviewWindow()) return;
		previewMode = mode;
		if (mode !== 'window') closePreviewWindow();
		workspace.setAttribute('data-preview-mode', mode);
		previewSwitcher?.querySelectorAll('nui-button').forEach(btn => {
			if (btn.dataset.preview === mode) btn.setAttribute('state', 'active');
			else btn.removeAttribute('state');
		});
		// Full width is won on the CHILD of nui-page, never the page. The theme
		// constrains `nui-page > *`, never `nui-page` itself, so the attribute goes
		// on THIS element — the host places it (or a wrapper) directly in the page.
		// An attribute on the inner workspace would read as full-bleed and
		// constrain nothing, because the workspace is never a page child.
		if (mode === 'inline') element.setAttribute('breakout', '');
		syncToOutputs();
		applySplitPreference();
	}

	// ── Preview in its own window ──
	// The popup gets a plain container and finished HTML, NOT the <nui-markdown> element
	// moved across. Custom elements are registered per window, so a moved node would
	// arrive un-upgraded and inert. Writing HTML also keeps the pop-out mechanism
	// swappable: window.open today, documentPictureInPicture is one function's change.
	function ensurePreviewWindow() {
		if (previewWindow && !previewWindow.closed) {
			previewWindow.focus();
			return true;
		}
		// '_blank', NOT a fixed name. With a name, `open` returns any window already
		// using it — including a leftover from an earlier attempt — and a window this
		// document did not create is not necessarily scriptable from here. That reuse
		// is what produced a SecurityError on the first version.
		const win = window.open('', '_blank', 'width=760,height=900');
		if (!win) {
			// The mode cannot mean what it says if there is no window, so say so rather
			// than leaving a button that appears to work.
			nui.components.banner?.show({
				content: 'The browser blocked the preview window. Allow pop-ups for this page, then try again.',
				priority: 'warning',
				autoClose: 6000
			});
			return false;
		}

		try {
			win.document.title = 'Blocks Preview';
			win.document.body.innerHTML = '<div id="preview-root"></div>';

			// Copy the stylesheets so the popup looks like the preview it replaced.
			// `.href` is already resolved absolute — the raw attribute would resolve
			// against the popup's about:blank and silently load nothing.
			for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
				const clone = win.document.createElement('link');
				clone.rel = 'stylesheet';
				clone.href = link.href;
				win.document.head.appendChild(clone);
			}
			for (const style of document.querySelectorAll('style')) {
				win.document.head.appendChild(style.cloneNode(true));
			}

			// Host-level custom properties travel with the HTML. A stylesheet copy alone
			// is not enough: a host that retunes a token does it on the element it owns —
			// the Playground sets `--space-page-maxwidth: 60rem` on <nui-app>, overriding
			// the theme's 56rem — and an element's inline style is not something the popup
			// inherits, because the popup has no such element. Without this the pop-out
			// silently fell back to the theme default and its measure disagreed with the
			// split view by exactly the host's override. Only `--` properties are copied:
			// the rest of an app shell's inline style is layout for a layout the popup
			// does not have.
			const host = document.querySelector('nui-app');
			const tokens = host?.style;
			if (tokens) {
				for (let i = 0; i < tokens.length; i++) {
					const prop = tokens.item(i);
					if (prop.startsWith('--')) win.document.body.style.setProperty(prop, tokens.getPropertyValue(prop));
				}
			}

			const layout = win.document.createElement('style');
			// The pop-out must look like the inline preview it replaced, so it gets the
			// SAME measure the split view gets — and no measure of its own. Constraining
			// the container (`#preview-root > *`) is the model the theme rejects: it caps
			// the surface, so a band shrinks down to the reading width instead of spanning
			// it. The theme's block rules already hold the CONTENT, so this only supplies
			// what the popup owns: the page background and the `doc` container the
			// rendered document's own @container rules measure against.
			//
			// Left padding is zero, matching the split pane and the demo page — bands
			// span to the window edge. The right inset mirrors the split pane's preview:
			// breathing room between the document and the window scrollbar, which is the
			// popup's counterpart of the pane scrollbar (nui-blocks-editor.css).
			layout.textContent = 'body{margin:0;background:var(--color-base,#fff)}'
				// Host sheets travel into the popup wholesale, and app shells routinely
				// lock the document (`html, body { overflow: hidden }` — their OWN
				// scroll containers need it). In here there is no shell: the viewport
				// IS the scroller, so the copy must not win. This style is appended
				// last and matches those selectors' specificity, so it overrides them
				// without !important.
				+ 'html,body{height:auto;overflow:visible}'
				+ '#preview-root{padding:var(--nui-space,1rem) calc(var(--nui-space,1rem) + var(--nui-space-half,0.5rem)) var(--nui-space,1rem) 0;container:doc / inline-size}';
			win.document.head.appendChild(layout);

			previewWindow = win;
			return true;
		} catch (err) {
			// Another window is a boundary, not your own DOM: the browser can hand back
			// something this document is not allowed to script. Report it and close the
			// half-built window, rather than leaving it on screen behind a mode that
			// claims to be working.
			console.error('[blocks-editor] could not prepare the preview window:', err);
			win.close();
			nui.components.banner?.show({
				content: 'Could not open the preview window: ' + err.message,
				priority: 'alert',
				autoClose: 6000
			});
			return false;
		}
	}

	function closePreviewWindow() {
		if (previewWindow && !previewWindow.closed) previewWindow.close();
		previewWindow = null;
	}

	// Closing the popup has no reliable event to hang this on. A freshly opened window
	// fires `pagehide` for its OWN initial about:blank being replaced, so that listener
	// reports a close that has not happened — measured: pagehide fires immediately while
	// `closed` stays false for as long as you watch. Reading it as a close made the
	// button look dead, since the mode snapped straight back to inline.
	//
	// So the closure is checked where it actually matters: whenever we render, and when
	// focus returns to this window — which is what happens when the user closes it.
	function revertIfPreviewWindowGone() {
		if (previewMode !== 'window') return;
		if (previewWindow && !previewWindow.closed) return;
		previewWindow = null;
		setPreviewMode('inline');
	}

	window.addEventListener('focus', revertIfPreviewWindowGone);

	// The popup's document is re-acquired on every render instead of held. A held
	// reference goes stale if the window's document is ever replaced, and writes into a
	// detached copy fail silently — the window would just sit there empty with no clue
	// why. Re-acquiring also makes the check for "this window is no longer ours" free.
	function renderPreviewWindow(html) {
		if (previewMode !== 'window') return;
		revertIfPreviewWindowGone();
		if (previewMode !== 'window') return;

		let root = null;
		try {
			root = previewWindow.document.getElementById('preview-root');
		} catch (err) {
			root = null;
		}
		if (!root) {
			console.warn('[blocks-editor] the preview window is no longer scriptable from this '
				+ 'page — its document was replaced. Falling back to the inline preview.');
			closePreviewWindow();
			setPreviewMode('inline');
			nui.components.banner?.show({
				content: 'The preview window was taken over by the browser. The preview is back here instead.',
				priority: 'warning',
				autoClose: 6000
			});
			return;
		}
		root.innerHTML = html;
	}

	previewSwitcher?.addEventListener('click', (e) => {
		const btn = e.target.closest('nui-button[data-preview]');
		if (!btn) return;
		setPreviewMode(btn.dataset.preview);
	});

	// ── Split View Divider ──
	// The two panes are sized by one number: --be-split, the percentage of the container
	// width the canvas gets (the preview takes the rest). Only the DRAG measures the live
	// canvas rect — everything else works from the stored percentage, so the value never
	// depends on when a handler happened to run relative to layout.
	const splitHandle = be('split-handle');
	const SPLIT_DEFAULT_PCT = 58;
	// Below this, a pane is too narrow to edit a 3-column structure in.
	const SPLIT_MIN_PANE_PX = 320;

	// The divider track and the gap on either side of it are read from the rendered
	// layout — they are theme-driven, and duplicating them here would leave a constant
	// that silently goes stale.
	// Two values, deliberately. `splitPreference` is what the user chose; `splitApplied`
	// is that choice clamped to what the container can currently hold. The clamp is
	// LOSSY — it cannot be inverted — so a single stored number would let any momentarily
	// narrow layout overwrite the choice permanently. Measured on this page, the content
	// column collapses to ~842px for ~250ms while a sidebar transition runs, and a
	// `resize` listener that clamped and stored would latch 320/842 = 38% from that
	// transient and never recover. Keeping the preference intact makes the clamp
	// self-correcting: as the column widens again the preference is re-clamped and the
	// pane returns to where it was put.
	let splitPreference = SPLIT_DEFAULT_PCT;

	function splitGeometry() {
		const gap = parseFloat(getComputedStyle(workspace).columnGap) || 0;
		const total = workspace.clientWidth;
		// What the two panes actually have to divide between them.
		const free = total - splitHandle.offsetWidth - gap * 2;
		return { total, free, gap };
	}

	function applySplit(canvasPct) {
		const next = canvasPct.toFixed(2);
		if (workspace.style.getPropertyValue('--be-split') === next) return;
		workspace.style.setProperty('--be-split', next);
		splitHandle.setAttribute('aria-valuenow', String(Math.round(canvasPct)));
	}

	// Returns null when the container is too small to satisfy both minimums, in which
	// case the layout is left alone rather than pinned to a meaningless value.
	//
	// The pane widths are percentages of the container's content box, but the minimums
	// are pixel sizes for the PANES — so pixel values convert through `total`, not
	// through `free`. Dividing by `free` (the obvious-looking choice, and this code's
	// first version) puts the floor short by the divider and the two gaps: a 320px
	// minimum rendered as 342px, and the drag silently stopped early.
	function clampSplitPct(canvasPct) {
		const { total, free } = splitGeometry();
		const minPct = (SPLIT_MIN_PANE_PX / total) * 100;
		const maxPct = ((free - SPLIT_MIN_PANE_PX) / total) * 100;
		if (!(total > 0) || maxPct <= minPct) return null;
		return Math.min(maxPct, Math.max(minPct, canvasPct));
	}

	// Re-clamps the preference against the CURRENT container. This is the only thing the
	// container listener does — clamping is safe to repeat, storing is not.
	//
	// The view check is a precondition of the measurement, not a guard against an
	// unlikely case: outside Split View the divider is hidden and the grid gap does not
	// apply, so `splitGeometry` would read a container that has no divider track and no
	// gaps — and clamp a perfectly good preference down to fit a layout it does not
	// belong to. That wrong value then persists back into Split View, so merely visiting
	// Live Preview would move the divider.
	function applySplitPreference() {
		if (workspace.getAttribute('data-preview-mode') !== 'inline') return;
		const pct = clampSplitPct(splitPreference);
		if (pct !== null) applySplit(pct);
	}

	// The drag and keyboard speak in pixel widths for the canvas; the preference is a
	// percentage, so the conversion goes through `total`. What the user sees clamped is
	// what gets remembered — a drag onto the floor stores the floor.
	function setSplitWidth(canvasWidthPx) {
		const pct = clampSplitPct((canvasWidthPx / splitGeometry().total) * 100);
		if (pct === null) return;
		splitPreference = pct;
		applySplit(pct);
	}

	function resetSplit() {
		splitPreference = SPLIT_DEFAULT_PCT;
		applySplitPreference();
	}

	splitHandle?.addEventListener('pointerdown', (e) => {
		if (workspace.getAttribute('data-preview-mode') !== 'inline') return;
		e.preventDefault();
		const startX = e.clientX;
		const startWidth = paneCanvas.getBoundingClientRect().width;
		splitHandle.setPointerCapture(e.pointerId);
		splitHandle.classList.add('dragging');

		const onMove = (ev) => setSplitWidth(startWidth + (ev.clientX - startX));
		const onEnd = (ev) => {
			splitHandle.classList.remove('dragging');
			splitHandle.releasePointerCapture(ev.pointerId);
			splitHandle.removeEventListener('pointermove', onMove);
			splitHandle.removeEventListener('pointerup', onEnd);
			splitHandle.removeEventListener('pointercancel', onEnd);
		};
		splitHandle.addEventListener('pointermove', onMove);
		splitHandle.addEventListener('pointerup', onEnd);
		splitHandle.addEventListener('pointercancel', onEnd);
	});

	// Keyboard equivalent of the drag (APG window-splitter pattern).
	splitHandle?.addEventListener('keydown', (e) => {
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			const step = ((e.shiftKey ? 10 : 2) / 100) * splitGeometry().total;
			setSplitWidth(paneCanvas.getBoundingClientRect().width + (e.key === 'ArrowLeft' ? -step : step));
		} else if (e.key === 'Home' || e.key === 'End') {
			e.preventDefault();
			setSplitWidth(e.key === 'Home' ? SPLIT_MIN_PANE_PX : splitGeometry().free - SPLIT_MIN_PANE_PX);
		} else if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			resetSplit();
		}
	});

	splitHandle?.addEventListener('dblclick', resetSplit);

	// Observe the CONTAINER, not the window. A window resize is a single event, but the
	// column width this layout depends on keeps changing for ~250ms afterwards while the
	// sidebar transition runs — so a window listener sees one transient width, and the
	// applied value would be left describing a layout that no longer exists. The observer
	// fires on every step of that change, re-clamping against each one.
	const resizeObserver = new ResizeObserver(applySplitPreference);
	resizeObserver.observe(workspace);
	applySplitPreference();

	btnCopyMd?.addEventListener('click', async () => {
		const md = util.serializeBlocks(currentDoc);
		try {
			await navigator.clipboard.writeText(md);
			nui.components.banner.show({
				content: 'MD-Blocks Markdown copied to clipboard!',
				priority: 'info',
				autoClose: 3000
			});
		} catch {
			nui.components.banner.show({
				content: 'Failed to copy to clipboard',
				priority: 'alert',
				autoClose: 3000
			});
		}
	});

	async function loadDocument(url) {
		try {
			const res = await fetch(url);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const text = await res.text();
			// Resolved against the page, because the document may be addressed
			// page-relative ("pages/...") exactly as the fetch above was.
			docBase = new URL(url, location.href).href;
			currentDoc = normalizeDoc(util.parseBlocks(text));
			renderVisualEditor();
			syncToOutputs();
			nui.components.banner.show({
				content: 'Document loaded successfully.',
				priority: 'info',
				autoClose: 3000
			});
		} catch (e) {
			console.warn('Could not fetch document:', e);
			nui.components.banner.show({
				content: 'Failed to load document.',
				priority: 'alert',
				autoClose: 3000
			});
		}
	}

	// ── NUI Helpers ──
	function createNuiIconButton(iconName, title, onClick, extraClass = '') {
		const nuiBtn = document.createElement('nui-button');
		nuiBtn.setAttribute('variant', 'icon');
		if (extraClass) nuiBtn.classList.add(extraClass);
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.title = title;
		btn.setAttribute('aria-label', title);
		btn.innerHTML = `<nui-icon name="${iconName}"></nui-icon>`;
		nuiBtn.appendChild(btn);
		customElements.upgrade(nuiBtn);
		// Optional: a button that carries a `popovertarget` is toggled by the platform, and
		// adding a click handler as well would fight it.
		if (onClick) {
			nuiBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				onClick();
			});
		}
		return nuiBtn;
	}

	// Add strips are anchored to one edge of their container. The strip at the
	// top of a list hangs off the block below it; every other strip hangs off the
	// block above it. The edge is picked by which factory you call — there is no
	// position string to get wrong.
	function addStripTop(onClick, extraClass = '') {
		return createAddStrip(onClick, 'add-top', extraClass);
	}

	function addStripBottom(onClick, extraClass = '') {
		return createAddStrip(onClick, 'add-bottom', extraClass);
	}

	function createAddStrip(onClick, edge, extraClass = '') {
		const strip = document.createElement('div');
		strip.className = `editor-add-strip ${edge} ${extraClass}`.trim();
		strip.innerHTML = `
			<button type="button" class="add-icon-btn ${edge}" title="Add Block">
				<nui-icon name="add_circle"></nui-icon>
			</button>
		`;
		strip.querySelector('button').addEventListener('click', (e) => {
			e.stopPropagation();
			onClick();
		});
		return strip;
	}

	function generateId(prefix = 'id') {
		return `${prefix}-${Math.random().toString(36).substring(2, 7)}`;
	}

	// ── Public API ──
	// load() accepts md-blocks text or an already-parsed doc model. The model
	// branch clones: the caller's object must not be aliased by editor state.
	element.load = (input) => {
		if (typeof input === 'string') {
			currentDoc = normalizeDoc(util.parseBlocks(input));
		} else {
			if (!input || typeof input !== 'object') {
				throw new TypeError('nui-blocks-editor.load: markdown string or parsed doc model required');
			}
			currentDoc = normalizeDoc(structuredClone(input));
		}
		renderVisualEditor();
		syncToOutputs({ emit: false });
	};
	element.loadUrl = (url) => loadDocument(url);
	element.serialize = () => util.serializeBlocks(currentDoc);
	// The projection health of the document as it would be saved. An unknown profile
	// is the diagnostics engine's own RangeError — this is a passthrough, not a second
	// opinion about what a profile is.
	element.diagnose = (profile = 'web') => diagnoseDocument(element.serialize(), { profile });
	element.destroy = () => {
		window.removeEventListener('focus', revertIfPreviewWindowGone);
		resizeObserver?.disconnect();
		closePreviewWindow();
		element.dataset.beReady = '';
	};

	// Initial render. setPreviewMode carries the breakout attribute the split
	// layout needs, so pre-setting the attribute in the markup is not enough.
	renderVisualEditor();
	syncToOutputs();
	setPreviewMode(previewMode);
}

class NuiBlocksEditor extends HTMLElement {
	constructor() {
		super();
		// The public API arrives only after `nui.ready()` resolves, but a host
		// calling load() on a freshly created element — before or after append —
		// is the natural pattern. Calls before init queue here and replay once
		// the real methods exist — the API never "does not exist yet".
		this._beQueue = [];
		this.load = (input) => this._beQueue.push(input);
	}

	connectedCallback() {
		if (this._initialized) return;
		this._initialized = true;
		(async () => {
			await nui.ready();
			delete this.load;
			initBlocksEditor(this, nui);
			for (const input of this._beQueue) this.load(input);
			this._beQueue = null;
		})();
	}

	disconnectedCallback() {
		this.destroy?.();
		this._initialized = false;
	}
}

customElements.define('nui-blocks-editor', NuiBlocksEditor);

export { NuiBlocksEditor };

