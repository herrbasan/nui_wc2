// NUI Doc Studio — Inspector panel.
//
// Renders the property editor for the studio's current selection. The panel owns
// no document state: every edit leaves through the callbacks contract, and the
// studio decides whether to re-render (it only does so when the selected node
// identity changes), so a control being edited here must never be destroyed
// while it holds focus.
//
// Markup rule: every control is a real NUI component wrapping a native element
// (nui-input / nui-textarea / nui-select / nui-button / nui-icon). Native
// <option> elements are populated BEFORE the <nui-select> reaches the document,
// because its connectedCallback reads them exactly once.

import { PRESETS, presetsFor, describePreset } from '../../md-blocks-registry.js';

const KNOWN_KINDS = new Set([
	'frontmatter', 'section', 'columns', 'col', 'block', 'media', 'pre',
	'table', 'var', 'chromeHeader', 'chromeFooter',
	'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'hr'
]);

const LEAF_KINDS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'hr']);

const SHIPPED_PRESETS = new Set(PRESETS);

function pickPresets(scope, allowedValues, defaultLabel) {
	const allowed = new Set(allowedValues);
	return presetsFor(scope, { defaultLabel })
		.filter(opt => opt.value === '' || allowed.has(opt.value) || !SHIPPED_PRESETS.has(opt))
		.map(({ value, label }) => ({ value, label }));
}

// Resolve at render time: curated shipped presets stay short, while runtime
// registrations and overrides join the next inspector render.
const sectionPresets = () => pickPresets('section', ['band', 'band:bleed', 'band:inverted', 'band:inverted:bleed'], 'Default');
const colPresets = () => pickPresets('col', ['card', 'card:note', 'card:warning'], 'Default');
const blockPresets = () => pickPresets('block', ['card', 'card:note', 'card:warning'], 'Plain');
const columnsPresets = () => pickPresets('columns', ['card', 'band'], 'Default');
const tablePresets = () => pickPresets('table', ['table:clean', 'table:clean:fit', 'table:specs'], 'Default Grid');
const olPresets = () => pickPresets('list', ['list:steps'], 'Default List');
const singleImagePresets = () => pickPresets('media', ['image:hero:bleed', 'image:left', 'image:right', 'image:left:small', 'image:right:small'], 'Default');
const galleryPresets = () => pickPresets('media', ['gallery', 'gallery:featured', 'gallery:mosaic', 'gallery:row', 'gallery:masonry'], 'Default Grid');
const playablePresets = () => pickPresets('media', ['player'], 'Plain Link');

const LEAF_TYPES = [
	{ value: 'p', label: 'Paragraph' },
	{ value: 'h1', label: 'Heading 1' },
	{ value: 'h2', label: 'Heading 2' },
	{ value: 'h3', label: 'Heading 3' },
	{ value: 'ul', label: 'Bullet List' },
	{ value: 'ol', label: 'Numbered List' },
	{ value: 'blockquote', label: 'Quote' }
];

const CODE_LANGUAGES = [
	'plain', 'javascript', 'typescript', 'html', 'css', 'json',
	'yaml', 'bash', 'python', 'sql', 'rust', 'markdown'
];

const QUICK_FRONTMATTER_KEYS = ['title', 'subtitle', 'author', 'date'];

// Command ids follow the slash-command catalogue (nui-doc-commands.js) so the
// same id means the same insert everywhere in the studio.
const SECTION_INSERTS = [
	{ command: 'p', label: '+ Text' },
	{ command: 'columns', label: '+ Columns' },
	{ command: 'card', label: '+ Card' },
	{ command: 'table', label: '+ Table' },
	{ command: 'image', label: '+ Media' },
	{ command: 'var', label: '+ Var' }
];

const COL_INSERTS = [
	{ command: 'p', label: '+ Text' },
	{ command: 'card', label: '+ Card' },
	{ command: 'ul', label: '+ List' },
	{ command: 'code', label: '+ Code' },
	{ command: 'table', label: '+ Table' },
	{ command: 'image', label: '+ Media' }
];

const REQUIRED_CALLBACKS = {
	frontmatter: ['onFrontmatter'],
	section: ['onPreset', 'onAttr', 'onInsert', 'onMove', 'onDuplicate', 'onDelete'],
	columns: ['onPreset', 'onColumns', 'onMove', 'onDuplicate', 'onDelete'],
	col: ['onPreset', 'onAttr', 'onInsert', 'onMove', 'onDuplicate', 'onDelete'],
	block: ['onPreset', 'onAttr', 'onMove', 'onDuplicate', 'onDelete'],
	media: ['onMedia', 'onMove', 'onDuplicate', 'onDelete'],
	pre: ['onCodeLang', 'onMove', 'onDuplicate', 'onDelete'],
	table: ['onTableAction', 'onMove', 'onDuplicate', 'onDelete'],
	var: ['onVar', 'onMove', 'onDuplicate', 'onDelete'],
	chromeHeader: ['onInsert'],
	chromeFooter: ['onInsert'],
	p: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	h1: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	h2: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	h3: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	h4: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	h5: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	h6: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	ul: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	ol: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	blockquote: ['onConvert', 'onMove', 'onDuplicate', 'onDelete'],
	hr: ['onMove', 'onDuplicate', 'onDelete']
};

let datalistSeq = 0;

function fail(message) {
	throw new TypeError(`nui-doc-studio-inspector: ${message}`);
}

function requireElement(value, name) {
	if (!value || typeof value !== 'object' || value.nodeType !== 1) {
		fail(`${name} must be a DOM element`);
	}
	return value;
}

function requireCallbacks(callbacks, kind) {
	if (!callbacks || typeof callbacks !== 'object') {
		fail('callbacks must be an object');
	}
	const missing = (REQUIRED_CALLBACKS[kind] || []).filter(name => typeof callbacks[name] !== 'function');
	if (missing.length) {
		fail(`callbacks for kind "${kind}" are missing: ${missing.join(', ')}`);
	}
	return callbacks;
}

// The studio's merge order (see nui-doc-layout.js): the node's own metadata
// layer overrides the parsed directive attributes, and an empty override means
// "this attribute is cleared".
function currentPreset(selection) {
	const meta = selection.meta;
	if (meta && meta.preset !== null && meta.preset !== undefined) {
		return String(meta.preset);
	}
	const attrs = selection.attrs || {};
	return typeof attrs.preset === 'string' ? attrs.preset : '';
}

function currentWeights(selection) {
	const meta = selection.meta;
	if (meta && Array.isArray(meta.weights)) return meta.weights;
	const attrs = selection.attrs || {};
	return Array.isArray(attrs.weights) ? attrs.weights : null;
}

function attrValue(selection, key) {
	const attrs = selection.attrs || {};
	const value = attrs[key];
	return typeof value === 'string' ? value : '';
}

function displayValue(value) {
	if (value == null) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return JSON.stringify(value);
}

function makeGroup(doc, label) {
	const group = doc.createElement('div');
	group.className = 'nds-insp-group';
	if (label) {
		const head = doc.createElement('div');
		head.className = 'nds-insp-label';
		head.textContent = label;
		group.appendChild(head);
	}
	return group;
}

function makeRow(doc) {
	const row = doc.createElement('div');
	row.className = 'nds-insp-row';
	return row;
}

// A labelled property row: a fixed-width caption column and a flexible control
// column, so a rail of fields reads as one aligned grid (Figma-style) rather
// than a stack of unlabelled controls.
function makeField(doc, labelText, controlEl, options = {}) {
	const field = doc.createElement('div');
	field.className = options.stack ? 'nds-insp-field nds-insp-field--stack' : 'nds-insp-field';
	const label = doc.createElement('span');
	label.className = 'nds-insp-field-label';
	label.textContent = labelText;
	const ctrl = doc.createElement('div');
	ctrl.className = 'nds-insp-field-ctrl';
	ctrl.appendChild(controlEl);
	field.append(label, ctrl);
	return field;
}

function makeNote(doc, text) {
	const note = doc.createElement('p');
	note.className = 'nds-insp-note';
	note.textContent = text;
	return note;
}

// Alignment rides the open `data:` namespace: the parser keeps `data:align`, the renderer
// stamps it as `data-align`, and the theme acts on it. One attribute, so a node carries
// either a horizontal or a vertical value — text takes left/center/right, a container
// takes top/middle/bottom. "Default" removes the attribute rather than writing an empty
// one, so the source stays clean.
const ALIGN_TEXT = [
	{ label: 'Default', value: '' },
	{ label: 'Left', value: 'left' },
	{ label: 'Center', value: 'center' },
	{ label: 'Right', value: 'right' }
];

const ALIGN_CONTAINER = [
	{ label: 'Default', value: '' },
	{ label: 'Top', value: 'top' },
	{ label: 'Middle', value: 'middle' },
	{ label: 'Bottom', value: 'bottom' }
];

const ALIGN_CONTAINER_KINDS = new Set(['section', 'col', 'block']);

function appendAlignment(doc, group, selection, callbacks) {
	if (typeof callbacks.onAttr !== 'function') return;
	const items = ALIGN_CONTAINER_KINDS.has(selection.kind) ? ALIGN_CONTAINER : ALIGN_TEXT;
	group.appendChild(makeField(doc, 'Alignment', makeSegmented(doc, {
		value: attrValue(selection, 'data:align'),
		items,
		ariaLabel: 'Alignment',
		onPick: value => callbacks.onAttr('data:align', value)
	})));
}

function makeInput(doc, options) {
	const wrap = doc.createElement('nui-input');
	wrap.setAttribute('size', options.size || 'small');
	const input = doc.createElement('input');
	input.type = options.type || 'text';
	input.value = options.value ?? '';
	if (options.placeholder) input.placeholder = options.placeholder;
	if (options.ariaLabel) input.setAttribute('aria-label', options.ariaLabel);
	if (options.list) input.setAttribute('list', options.list);
	// 'change' (commit), not 'input' (every keystroke): a re-render mid-word
	// would take the caret with it.
	input.addEventListener('change', () => options.onCommit(input.value));
	wrap.appendChild(input);
	return wrap;
}

function makeTextarea(doc, options) {
	const wrap = doc.createElement('nui-textarea');
	wrap.setAttribute('auto-resize', '');
	const textarea = doc.createElement('textarea');
	textarea.value = options.value ?? '';
	if (options.placeholder) textarea.placeholder = options.placeholder;
	if (options.ariaLabel) textarea.setAttribute('aria-label', options.ariaLabel);
	textarea.addEventListener('change', () => options.onCommit(textarea.value));
	wrap.appendChild(textarea);
	return wrap;
}

function makeSelect(doc, options) {
	const wrap = doc.createElement('nui-select');
	wrap.setAttribute('size', options.size || 'small');
	const select = doc.createElement('select');
	if (options.ariaLabel) select.setAttribute('aria-label', options.ariaLabel);
	const wanted = options.value ?? '';
	for (const option of options.options) {
		const node = doc.createElement('option');
		node.value = option.value;
		node.textContent = option.label;
		select.appendChild(node);
	}
	// A value the catalogue does not know is surfaced verbatim rather than
	// silently reset to "Default" — the document says what it says.
	if (wanted !== '' && !options.options.some(option => option.value === wanted)) {
		const node = doc.createElement('option');
		node.value = wanted;
		node.textContent = wanted;
		select.appendChild(node);
	}
	// Assigned after the options exist and before the wrapper reaches the DOM:
	// the component reads the selection once, in its connectedCallback.
	select.value = wanted;
	select.addEventListener('change', () => options.onChange(select.value));
	wrap.appendChild(select);
	return wrap;
}

function makeButton(doc, options) {
	const wrap = doc.createElement('nui-button');
	wrap.setAttribute('size', 'small');
	if (options.variant) wrap.setAttribute('variant', options.variant);
	const button = doc.createElement('button');
	button.type = 'button';
	if (options.label) button.textContent = options.label;
	if (options.icon) {
		const icon = doc.createElement('nui-icon');
		icon.setAttribute('name', options.icon);
		button.appendChild(icon);
	}
	if (options.ariaLabel) button.setAttribute('aria-label', options.ariaLabel);
	if (options.title) button.setAttribute('title', options.title);
	if (options.disabled) button.disabled = true;
	button.addEventListener('click', event => {
		event.preventDefault();
		options.onClick();
	});
	wrap.appendChild(button);
	return wrap;
}

function makeSegmented(doc, options) {
	const seg = doc.createElement('div');
	seg.className = 'nds-insp-seg';
	seg.setAttribute('role', 'group');
	seg.setAttribute('aria-label', options.ariaLabel);
	for (const item of options.items) {
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'nds-insp-seg-btn';
		button.textContent = item.label;
		button.setAttribute('aria-pressed', item.value === options.value ? 'true' : 'false');
		button.addEventListener('click', event => {
			event.preventDefault();
			options.onPick(item.value);
		});
		const wrap = doc.createElement('nui-button');
		wrap.setAttribute('size', 'small');
		wrap.setAttribute('variant', 'outline');
		wrap.appendChild(button);
		seg.appendChild(wrap);
	}
	return seg;
}

function makeChips(doc, options) {
	const chips = doc.createElement('div');
	chips.className = 'nds-insp-chips';
	for (const item of options.items) {
		const button = makeButton(doc, {
			label: item.label,
			variant: 'outline',
			ariaLabel: item.ariaLabel || item.label,
			onClick: () => options.onPick(item)
		});
		if (options.toggle) {
			const native = button.querySelector('button');
			if (native) native.setAttribute('aria-pressed', item.pressed ? 'true' : 'false');
		}
		chips.appendChild(button);
	}
	return chips;
}

function makeActionBar(doc, selection, callbacks) {
	const bar = doc.createElement('div');
	bar.className = 'nds-insp-actions';
	bar.appendChild(makeButton(doc, {
		variant: 'icon',
		icon: 'unfold_less',
		ariaLabel: 'Move up',
		title: 'Move up',
		disabled: !selection.canMoveUp,
		onClick: () => callbacks.onMove('up')
	}));
	bar.appendChild(makeButton(doc, {
		variant: 'icon',
		icon: 'unfold_more',
		ariaLabel: 'Move down',
		title: 'Move down',
		disabled: !selection.canMoveDown,
		onClick: () => callbacks.onMove('down')
	}));
	bar.appendChild(makeButton(doc, {
		variant: 'icon',
		icon: 'content_copy',
		ariaLabel: 'Duplicate',
		title: 'Duplicate',
		onClick: () => callbacks.onDuplicate()
	}));
	bar.appendChild(makeButton(doc, {
		variant: 'danger',
		icon: 'delete',
		ariaLabel: 'Delete',
		title: 'Delete',
		disabled: !selection.canDelete,
		onClick: () => callbacks.onDelete()
	}));
	return bar;
}

function parseWeights(raw) {
	const parts = String(raw).split(/[,:]/).map(part => part.trim()).filter(part => part.length > 0);
	if (!parts.length) return { error: 'Enter at least one weight, for example 2, 1' };
	const numbers = [];
	for (const part of parts) {
		const value = Number(part);
		if (!Number.isFinite(value) || value <= 0) {
			return { error: `"${part}" is not a positive number` };
		}
		numbers.push(value);
	}
	return { weights: numbers };
}

function ratioPresets(count) {
	if (count === 2) {
		return [
			{ value: null, label: 'Equal (1:1)' },
			{ value: [2, 1], label: '2 : 1' },
			{ value: [1, 2], label: '1 : 2' },
			{ value: [3, 1], label: '3 : 1' }
		];
	}
	if (count === 3) {
		return [
			{ value: null, label: 'Equal (1:1:1)' },
			{ value: [2, 1, 1], label: '2 : 1 : 1' },
			{ value: [1, 2, 1], label: '1 : 2 : 1' }
		];
	}
	return [{ value: null, label: 'Equal' }];
}

function weightsMatch(weights, preset) {
	if (preset === null) return !weights;
	if (!weights || weights.length !== preset.length) return false;
	return weights.every((value, index) => value === preset[index]);
}

function renderFrontmatter(doc, selection, callbacks) {
	const state = selection.frontmatterState;
	if (!state || !Array.isArray(state.entries)) {
		fail('selection.frontmatterState must carry an entries array');
	}
	const entries = state.entries.map(entry => ({ key: entry.key, value: entry.value }));

	const group = makeGroup(doc, 'Frontmatter');
	const list = doc.createElement('div');
	list.className = 'nds-insp-fm-list';
	group.appendChild(list);

	const emit = () => callbacks.onFrontmatter({ ...state, entries: entries.map(item => ({ ...item })), edited: true });

	const focusLastKey = () => {
		const last = list.lastElementChild;
		const input = last && last.querySelector('input');
		if (input) input.focus({ preventScroll: true });
	};

	const rebuild = () => {
		list.textContent = '';
		entries.forEach((entry, index) => {
			const row = doc.createElement('div');
			row.className = 'nds-insp-fm-row';

			const keyInput = makeInput(doc, {
				value: displayValue(entry.key),
				ariaLabel: `Frontmatter key ${index + 1}`,
				placeholder: 'key',
				onCommit: value => {
					entries[index].key = value;
					emit();
				}
			});

			const valueInput = makeInput(doc, {
				value: displayValue(entry.value),
				ariaLabel: `Frontmatter value for ${displayValue(entry.key) || `field ${index + 1}`}`,
				placeholder: 'value',
				onCommit: value => {
					entries[index].value = value;
					emit();
				}
			});

			const remove = makeButton(doc, {
				variant: 'icon',
				icon: 'close',
				ariaLabel: `Remove ${displayValue(entry.key) || `field ${index + 1}`}`,
				title: 'Remove field',
				onClick: () => {
					entries.splice(index, 1);
					rebuild();
					emit();
				}
			});

			row.appendChild(keyInput);
			row.appendChild(valueInput);
			row.appendChild(remove);
			list.appendChild(row);
		});
	};

	rebuild();

	const actions = makeRow(doc);
	actions.appendChild(makeButton(doc, {
		label: '+ Add Field',
		variant: 'outline',
		onClick: () => {
			entries.push({ key: '', value: '' });
			rebuild();
			emit();
			focusLastKey();
		}
	}));
	group.appendChild(actions);

	const present = new Set(entries.map(entry => String(entry.key ?? '').trim().toLowerCase()));
	const quick = QUICK_FRONTMATTER_KEYS.filter(key => !present.has(key));
	if (quick.length) {
		const quickGroup = makeGroup(doc, 'Quick add');
		quickGroup.appendChild(makeChips(doc, {
			items: quick.map(key => ({ key, label: key, ariaLabel: `Add ${key} field` })),
			onPick: item => {
				entries.push({ key: item.key, value: '' });
				rebuild();
				emit();
				focusLastKey();
			}
		}));
		group.appendChild(quickGroup);
	}

	return group;
}

function appendProjectionNote(doc, group, selection) {
	const preset = currentPreset(selection);
	const profile = selection.profile || 'web';
	if (!preset) return;
	const desc = describePreset(preset);
	if (!desc || !desc.targets) return;
	const behavior = desc.targets[profile];
	if (!behavior || behavior === 'native') return;
	const label = profile.charAt(0).toUpperCase() + profile.slice(1);
	group.appendChild(makeNote(doc, `${label} projection: ${behavior}`));
}

function renderLinks(doc, links) {
	const group = makeGroup(doc, `Links (${links.length})`);
	for (const link of links) {
		const text = link.diagnostic
			? `[${link.scope}] ${link.label} — ${link.diagnostic}`
			: `[${link.scope}] ${link.label} → ${link.href}`;
		const note = makeNote(doc, text);
		if (link.diagnostic) note.className = 'nds-insp-error';
		group.appendChild(note);
	}
	return group;
}

function renderSection(doc, selection, callbacks) {
	const group = makeGroup(doc, 'Section');

	group.appendChild(makeField(doc, 'Style', makeSelect(doc, {
		value: currentPreset(selection),
		options: sectionPresets(),
		ariaLabel: 'Section style preset',
		onChange: value => callbacks.onPreset(value)
	})));
	appendAlignment(doc, group, selection, callbacks);
	appendProjectionNote(doc, group, selection);

	group.appendChild(makeField(doc, 'Label', makeInput(doc, {
		value: attrValue(selection, 'label'),
		placeholder: 'Outline name',
		ariaLabel: 'Section label',
		onCommit: value => callbacks.onAttr('label', value)
	})));

	group.appendChild(makeField(doc, 'ID', makeInput(doc, {
		value: attrValue(selection, 'id'),
		placeholder: 'Anchor id',
		ariaLabel: 'Section id',
		onCommit: value => callbacks.onAttr('id', value)
	})));

	const insert = makeGroup(doc, 'Quick insert');
	const insertRow = makeRow(doc);
	insertRow.className = 'nds-insp-row nds-insp-chips';
	for (const item of SECTION_INSERTS) {
		insertRow.appendChild(makeButton(doc, {
			label: item.label,
			variant: 'outline',
			onClick: () => callbacks.onInsert(item.command)
		}));
	}
	insert.appendChild(insertRow);
	group.appendChild(insert);

	return group;
}

function renderColumns(doc, selection, callbacks) {
	if (typeof selection.colCount !== 'number') {
		fail('selection.colCount must be a number for kind "columns"');
	}
	const count = selection.colCount;
	const weights = currentWeights(selection);
	const group = makeGroup(doc, 'Columns');

	const countGroup = makeGroup(doc, 'Slots');
	countGroup.appendChild(makeSegmented(doc, {
		ariaLabel: 'Column count',
		value: String(count),
		items: [
			{ value: '2', label: '2' },
			{ value: '3', label: '3' },
			{ value: '4', label: '4' }
		],
		onPick: value => callbacks.onColumns({ count: Number(value), weights: null })
	}));
	group.appendChild(countGroup);

	const ratioGroup = makeGroup(doc, 'Ratio');
	const ratios = ratioPresets(count);
	ratioGroup.appendChild(makeChips(doc, {
		toggle: true,
		items: ratios.map(item => ({
			label: item.label,
			ariaLabel: `Column ratio ${item.label}`,
			pressed: weightsMatch(weights, item.value),
			preset: item.value
		})),
		onPick: item => callbacks.onColumns({ count, weights: item.preset })
	}));

	const weightsError = doc.createElement('p');
	weightsError.className = 'nds-insp-error';
	weightsError.hidden = true;

	group.appendChild(ratioGroup);

	group.appendChild(makeField(doc, 'Style', makeSelect(doc, {
		value: currentPreset(selection),
		options: columnsPresets(),
		ariaLabel: 'Columns style preset',
		onChange: value => callbacks.onPreset(value)
	})));

	group.appendChild(makeField(doc, 'Weights', makeInput(doc, {
		value: weights ? weights.join(', ') : '',
		placeholder: 'e.g. 2, 1',
		ariaLabel: 'Custom column weights',
		onCommit: value => {
			const parsed = parseWeights(value);
			if (parsed.error) {
				weightsError.textContent = parsed.error;
				weightsError.hidden = false;
				return;
			}
			weightsError.textContent = '';
			weightsError.hidden = true;
			callbacks.onColumns({ count, weights: parsed.weights });
		}
	})));

	group.appendChild(weightsError);

	const addColumn = makeGroup(doc, null);
	const addRow = makeRow(doc);
	addRow.appendChild(makeButton(doc, {
		label: '+ Add Column',
		variant: 'outline',
		disabled: count >= 6,
		onClick: () => callbacks.onColumns({ count: count + 1, weights: null })
	}));
	addColumn.appendChild(addRow);
	group.appendChild(addColumn);

	return group;
}

function renderCol(doc, selection, callbacks) {
	const group = makeGroup(doc, 'Column');

	group.appendChild(makeField(doc, 'Style', makeSelect(doc, {
		value: currentPreset(selection),
		options: colPresets(),
		ariaLabel: 'Column style preset',
		onChange: value => callbacks.onPreset(value)
	})));
	appendAlignment(doc, group, selection, callbacks);

	group.appendChild(makeField(doc, 'Label', makeInput(doc, {
		value: attrValue(selection, 'label'),
		placeholder: 'Outline name',
		ariaLabel: 'Column label',
		onCommit: value => callbacks.onAttr('label', value)
	})));

	group.appendChild(makeField(doc, 'ID', makeInput(doc, {
		value: attrValue(selection, 'id'),
		placeholder: 'Anchor id',
		ariaLabel: 'Column id',
		onCommit: value => callbacks.onAttr('id', value)
	})));

	const insert = makeGroup(doc, 'Quick insert');
	const insertRow = makeRow(doc);
	insertRow.className = 'nds-insp-row nds-insp-chips';
	for (const item of COL_INSERTS) {
		insertRow.appendChild(makeButton(doc, {
			label: item.label,
			variant: 'outline',
			onClick: () => callbacks.onInsert(item.command)
		}));
	}
	insert.appendChild(insertRow);
	group.appendChild(insert);

	return group;
}

function renderBlock(doc, selection, callbacks) {
	const group = makeGroup(doc, 'Block');
	const options = selection.blockContentKind === 'table'
		? tablePresets()
		: (selection.blockContentKind === 'ol' ? olPresets() : blockPresets());

	group.appendChild(makeField(doc, 'Style', makeSelect(doc, {
		value: currentPreset(selection),
		options,
		ariaLabel: 'Block style preset',
		onChange: value => callbacks.onPreset(value)
	})));
	appendAlignment(doc, group, selection, callbacks);
	appendProjectionNote(doc, group, selection);

	group.appendChild(makeField(doc, 'Label', makeInput(doc, {
		value: attrValue(selection, 'label'),
		placeholder: 'Outline name',
		ariaLabel: 'Block label',
		onCommit: value => callbacks.onAttr('label', value)
	})));

	group.appendChild(makeField(doc, 'ID', makeInput(doc, {
		value: attrValue(selection, 'id'),
		placeholder: 'Anchor id',
		ariaLabel: 'Block id',
		onCommit: value => callbacks.onAttr('id', value)
	})));

	return group;
}

function renderMedia(doc, selection, callbacks) {
	const info = selection.mediaInfo;
	if (!info || typeof info !== 'object') {
		fail('selection.mediaInfo must be an object for kind "media"');
	}
	const attrs = selection.attrs || {};
	const mediaType = info.mediaType || 'image';
	const shape = info.shape || 'single';
	const items = Array.isArray(info.items) ? info.items : [];
	const isCollection = shape === 'collection';

	const state = {
		src: typeof attrs.img === 'string' ? attrs.img : (typeof info.src === 'string' ? info.src : ''),
		alt: typeof attrs.alt === 'string' ? attrs.alt : (typeof info.alt === 'string' ? info.alt : ''),
		poster: typeof info.poster === 'string' ? info.poster : '',
		caption: typeof info.caption === 'string' ? info.caption : '',
		preset: currentPreset(selection)
	};
	const emit = (patch) => callbacks.onMedia(patch);

	const typeLabel = mediaType.charAt(0).toUpperCase() + mediaType.slice(1);
	const group = makeGroup(doc, isCollection ? `Media · ${typeLabel} collection (${items.length})` : `Media · ${typeLabel}`);

	if (isCollection) {
		const preview = items.slice(0, 4).map((item, i) => `${i + 1}. ${item.label || item.src || '(untitled)'}`).join(' · ');
		const suffix = items.length > 4 ? ` (+${items.length - 4} more)` : '';
		group.appendChild(makeNote(doc, `${preview}${suffix}`));
	} else {
		group.appendChild(makeField(doc, 'Source', makeInput(doc, {
			value: state.src,
			placeholder: mediaType === 'image' ? 'https://…/image.png' : `https://…/media.${mediaType === 'audio' ? 'mp3' : 'mp4'}`,
			ariaLabel: 'Media source URL',
			onCommit: value => {
				state.src = value;
				emit({ src: value });
			}
		})));

		group.appendChild(makeField(doc, mediaType === 'image' ? 'Alt' : 'Label', makeInput(doc, {
			value: state.alt,
			placeholder: mediaType === 'image' ? 'Alt text' : 'Accessible label',
			ariaLabel: mediaType === 'image' ? 'Media alt text' : 'Media label',
			onCommit: value => {
				state.alt = value;
				emit({ alt: value });
			}
		})));

		if (mediaType === 'video' && !info.isLink) {
			group.appendChild(makeField(doc, 'Poster', makeInput(doc, {
				value: state.poster,
				placeholder: 'Poster image URL',
				ariaLabel: 'Video poster URL',
				onCommit: value => {
					state.poster = value;
					emit({ poster: value });
				}
			})));
		}
	}

	group.appendChild(makeField(doc, 'Caption', makeInput(doc, {
		value: state.caption,
		placeholder: 'Caption',
		ariaLabel: 'Media caption',
		onCommit: value => {
			state.caption = value;
			emit({ caption: value });
		}
	})));

	const mediaOptions = mediaType === 'video' || mediaType === 'audio'
		? playablePresets()
		: (isCollection ? galleryPresets() : singleImagePresets());

	group.appendChild(makeField(doc, 'Style', makeSelect(doc, {
		value: state.preset,
		options: mediaOptions,
		ariaLabel: 'Media style preset',
		onChange: value => {
			state.preset = value;
			emit({ preset: value });
		}
	})));
	appendProjectionNote(doc, group, selection);

	return group;
}

function renderPre(doc, selection, callbacks) {
	const group = makeGroup(doc, 'Code');
	datalistSeq += 1;
	const listId = `nds-code-langs-${datalistSeq}`;

	group.appendChild(makeField(doc, 'Lang', makeInput(doc, {
		value: typeof selection.codeLang === 'string' ? selection.codeLang : '',
		placeholder: 'Language',
		ariaLabel: 'Code language',
		list: listId,
		onCommit: value => callbacks.onCodeLang(value)
	})));

	const datalist = doc.createElement('datalist');
	datalist.id = listId;
	for (const language of CODE_LANGUAGES) {
		const option = doc.createElement('option');
		option.value = language;
		datalist.appendChild(option);
	}
	group.appendChild(datalist);

	const presets = makeGroup(doc, 'Quick pick');
	presets.appendChild(makeChips(doc, {
		items: CODE_LANGUAGES.map(language => ({
			label: language,
			ariaLabel: `Code language ${language}`,
			language
		})),
		onPick: item => callbacks.onCodeLang(item.language)
	}));
	group.appendChild(presets);

	return group;
}

function renderTable(doc, selection, callbacks) {
	const info = selection.tableInfo;
	if (!info || typeof info !== 'object') {
		fail('selection.tableInfo must be an object for kind "table"');
	}
	const group = makeGroup(doc, 'Table');
	group.appendChild(makeNote(doc, `${info.rows} rows × ${info.cols} cols`));
	group.appendChild(makeNote(doc, 'Click cells on the canvas for direct table editing.'));

	const actions = makeRow(doc);
	actions.appendChild(makeButton(doc, {
		label: 'Toggle Header',
		variant: 'outline',
		onClick: () => callbacks.onTableAction('toggle-header')
	}));
	actions.appendChild(makeButton(doc, {
		label: '+ Row',
		variant: 'outline',
		onClick: () => callbacks.onTableAction('add-row')
	}));
	actions.appendChild(makeButton(doc, {
		label: '+ Column',
		variant: 'outline',
		onClick: () => callbacks.onTableAction('add-col')
	}));
	group.appendChild(actions);

	if ((selection.canPromoteToBlock || selection.tablePreset !== undefined) && typeof callbacks.onPreset === 'function') {
		group.appendChild(makeField(doc, 'Style', makeSelect(doc, {
			value: selection.tablePreset !== undefined ? selection.tablePreset : currentPreset(selection),
			options: tablePresets(),
			ariaLabel: 'Table style preset',
			onChange: value => callbacks.onPreset(value)
		})));
	}

	return group;
}

function renderVar(doc, selection, callbacks) {
	const info = selection.varInfo;
	if (!info || typeof info !== 'object') {
		fail('selection.varInfo must be an object for kind "var"');
	}
	const group = makeGroup(doc, 'Variable');

	group.appendChild(makeField(doc, 'Name', makeInput(doc, {
		value: typeof info.name === 'string' ? info.name : '',
		placeholder: 'name',
		ariaLabel: 'Variable name',
		onCommit: value => callbacks.onVar({ name: value })
	})));

	group.appendChild(makeField(doc, 'Value', makeTextarea(doc, {
		value: typeof info.value === 'string' ? info.value : displayValue(info.value),
		placeholder: 'Value',
		ariaLabel: 'Variable value',
		onCommit: value => callbacks.onVar({ value })
	}), { stack: true }));

	return group;
}

function renderChrome(doc, selection, callbacks) {
	const kind = selection.kind;
	const group = makeGroup(doc, kind === 'chromeHeader' ? 'Repeating header' : 'Repeating footer');
	group.appendChild(makeNote(doc, 'Repeats across every printed page / slide'));

	const row = makeRow(doc);
	row.appendChild(makeButton(doc, {
		label: '+ Add Chrome Block',
		variant: 'outline',
		onClick: () => callbacks.onInsert(kind)
	}));
	group.appendChild(row);

	return group;
}

function renderLeaf(doc, selection, callbacks) {
	const group = makeGroup(doc, 'Text');

	if (selection.kind !== 'hr') {
		group.appendChild(makeField(doc, 'Type', makeSelect(doc, {
			value: selection.kind,
			options: LEAF_TYPES,
			ariaLabel: 'Block type',
			onChange: value => callbacks.onConvert(value)
		})));
		if (selection.canPromoteToBlock && typeof callbacks.onPreset === 'function') {
			const leafStyleOptions = selection.kind === 'ol'
				? olPresets()
				: blockPresets();
			group.appendChild(makeField(doc, 'Style', makeSelect(doc, {
				value: currentPreset(selection),
				options: leafStyleOptions,
				ariaLabel: 'Block style preset',
				onChange: value => callbacks.onPreset(value)
			})));
		}
	} else {
		group.appendChild(makeNote(doc, 'A divider has no type of its own.'));
	}

	appendAlignment(doc, group, selection, callbacks);

	return group;
}

function renderEmpty(doc) {
	const empty = doc.createElement('div');
	empty.className = 'nds-insp-empty';
	empty.textContent = 'Select any block on the canvas or in the outline to edit its properties.';
	return empty;
}

export function renderInspector(container, selection, callbacks) {
	requireElement(container, 'container');
	const doc = container.ownerDocument || document;

	if (selection !== null && selection !== undefined) {
		if (typeof selection !== 'object') {
			fail('selection must be null or a selection object');
		}
		if (typeof selection.kind !== 'string' || !KNOWN_KINDS.has(selection.kind)) {
			fail(`unknown selection kind "${selection.kind}"`);
		}
	}

	const fragment = doc.createDocumentFragment();

	if (selection === null || selection === undefined) {
		fragment.appendChild(renderEmpty(doc));
		container.textContent = '';
		container.appendChild(fragment);
		return container;
	}

	requireCallbacks(callbacks, selection.kind);

	switch (selection.kind) {
		case 'frontmatter':
			fragment.appendChild(renderFrontmatter(doc, selection, callbacks));
			break;
		case 'section':
			fragment.appendChild(renderSection(doc, selection, callbacks));
			break;
		case 'columns':
			fragment.appendChild(renderColumns(doc, selection, callbacks));
			break;
		case 'col':
			fragment.appendChild(renderCol(doc, selection, callbacks));
			break;
		case 'block':
			fragment.appendChild(renderBlock(doc, selection, callbacks));
			break;
		case 'media':
			fragment.appendChild(renderMedia(doc, selection, callbacks));
			break;
		case 'pre':
			fragment.appendChild(renderPre(doc, selection, callbacks));
			break;
		case 'table':
			fragment.appendChild(renderTable(doc, selection, callbacks));
			break;
		case 'var':
			fragment.appendChild(renderVar(doc, selection, callbacks));
			break;
		case 'chromeHeader':
		case 'chromeFooter':
			fragment.appendChild(renderChrome(doc, selection, callbacks));
			break;
		default:
			if (!LEAF_KINDS.has(selection.kind)) {
				fail(`unknown selection kind "${selection.kind}"`);
			}
			fragment.appendChild(renderLeaf(doc, selection, callbacks));
			break;
	}

	if (Array.isArray(selection.links) && selection.links.length > 0) {
		fragment.appendChild(renderLinks(doc, selection.links));
	}

	if (selection.kind !== 'frontmatter' && selection.kind !== 'chromeHeader' && selection.kind !== 'chromeFooter') {
		fragment.appendChild(makeActionBar(doc, selection, callbacks));
	}

	container.textContent = '';
	container.appendChild(fragment);
	return container;
}
