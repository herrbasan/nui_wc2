// <nui-doc-studio> block picker — one catalogue surface, two hosts.
//
// The rail's Blocks tab and the modal behind `+` / `/` are the same control: the
// rail docks it (tiles drag into the canvas), the dialog wraps it.
//
// A tile is the block's icon plus its label, nothing else. Rendered thumbnails
// were rejected because a theme is meant to restyle the document — a thumbnail
// would show a block the consumer does not have — and hand-drawn schematics
// were rejected as too wide and too fussy for what is a one-line affordance.

export const STUDIO_LIBRARY = [
	{
		command: 'section', group: 'Structure', label: 'Section', icon: 'layers',
		keywords: ['slide', 'page', 'break', 'band']
	},
	{
		command: 'chromeHeader', group: 'Structure', label: 'Header chrome', icon: 'article',
		keywords: ['repeat', 'running head', 'top']
	},
	{
		command: 'chromeFooter', group: 'Structure', label: 'Footer chrome', icon: 'article',
		keywords: ['repeat', 'running foot', 'bottom', 'page number']
	},
	{
		command: 'p', group: 'Text', label: 'Text', icon: 'article',
		keywords: ['paragraph', 'body', 'prose']
	},
	{
		command: 'h1', group: 'Text', label: 'Heading 1', icon: 'format_size',
		keywords: ['title', 'headline']
	},
	{
		command: 'h2', group: 'Text', label: 'Heading 2', icon: 'format_size',
		keywords: ['subtitle', 'headline']
	},
	{
		command: 'h3', group: 'Text', label: 'Heading 3', icon: 'format_size',
		keywords: ['subhead']
	},
	{
		command: 'blockquote', group: 'Text', label: 'Quote', icon: 'format_quote',
		keywords: ['citation', 'pull quote']
	},
	{
		command: 'ul', group: 'Text', label: 'Bulleted list', icon: 'format_list_bulleted',
		keywords: ['bullet', 'unordered']
	},
	{
		command: 'ol', group: 'Text', label: 'Numbered list', icon: 'format_list_numbered',
		keywords: ['ordered', 'steps', 'number']
	},
	{
		command: 'hr', group: 'Text', label: 'Divider', icon: 'drag_handle',
		keywords: ['rule', 'line', 'separator']
	},
	{
		command: 'columns', group: 'Layout', label: 'Columns', icon: 'view_column',
		keywords: ['split', 'grid', 'two']
	},
	{
		command: 'col', group: 'Layout', label: 'Column', icon: 'view_column',
		keywords: ['slot', 'cell']
	},
	{
		command: 'card', group: 'Layout', label: 'Card', icon: 'sticky_note',
		keywords: ['note', 'callout', 'aside']
	},
	{
		command: 'block', group: 'Layout', label: 'Block', icon: 'extension',
		keywords: ['container', 'wrapper', 'preset']
	},
	{
		command: 'table', group: 'Data', label: 'Table', icon: 'table_view',
		keywords: ['grid', 'rows', 'columns']
	},
	{
		command: 'code', group: 'Data', label: 'Code', icon: 'code',
		keywords: ['snippet', 'fence', 'pre']
	},
	{
		command: 'image', group: 'Data', label: 'Media', icon: 'image',
		keywords: ['picture', 'figure', 'hero', 'video', 'audio']
	},
	{
		command: 'var', group: 'Data', label: 'Var', icon: 'label',
		keywords: ['data', 'json', 'config', 'named']
	}
];

function matches(entry, query) {
	if (!query) return true;
	const haystack = [entry.label, entry.command, ...(entry.keywords || [])].join(' ').toLowerCase();
	return haystack.includes(query);
}

export function createBlockPicker(options = {}) {
	const doc = options.doc;
	if (!doc) throw new TypeError('createBlockPicker needs a document');
	const listeners = [];

	function on(target, type, handler, opts) {
		target.addEventListener(type, handler, opts);
		listeners.push([target, type, handler, opts]);
	}

	let items = Array.isArray(options.items) ? options.items.slice() : [];
	let query = '';
	let activeIndex = 0;
	let tiles = [];

	const root = doc.createElement('div');
	root.className = 'nds-picker';

	const search = doc.createElement('div');
	search.className = 'nds-picker-search';
	const searchIcon = doc.createElement('nui-icon');
	searchIcon.setAttribute('name', 'search');
	const input = doc.createElement('input');
	input.type = 'search';
	input.className = 'nds-picker-input';
	input.placeholder = options.placeholder || 'Search blocks';
	input.setAttribute('aria-label', options.searchLabel || 'Search blocks');
	input.setAttribute('autocomplete', 'off');
	input.spellcheck = false;
	search.append(searchIcon, input);

	const body = doc.createElement('div');
	body.className = 'nds-picker-body';
	body.setAttribute('role', 'listbox');
	body.setAttribute('aria-label', options.label || 'Blocks');

	const empty = doc.createElement('p');
	empty.className = 'nds-picker-empty';
	empty.textContent = options.emptyText || 'No blocks match this search.';
	empty.hidden = true;

	root.append(search, body, empty);

	function makeTile(entry) {
		const tile = doc.createElement('button');
		tile.type = 'button';
		tile.className = 'nds-tile';
		tile.setAttribute('role', 'option');
		tile.dataset.command = entry.command;
		tile.setAttribute('aria-label', `Insert ${entry.label}`);

		const glyph = doc.createElement('nui-icon');
		glyph.className = 'nds-tile-icon';
		glyph.setAttribute('name', entry.icon || 'extension');
		glyph.setAttribute('aria-hidden', 'true');

		const label = doc.createElement('span');
		label.className = 'nds-tile-label';
		label.textContent = entry.label;

		tile.append(glyph, label);
		if (options.draggable) tile.draggable = true;
		return tile;
	}

	function paintActive() {
		tiles.forEach((tile, index) => {
			const active = index === activeIndex;
			tile.classList.toggle('is-active', active);
			tile.setAttribute('aria-selected', active ? 'true' : 'false');
			if (active && typeof tile.scrollIntoView === 'function') tile.scrollIntoView({ block: 'nearest' });
		});
	}

	function setActive(index) {
		if (!tiles.length) return;
		activeIndex = (index + tiles.length) % tiles.length;
		paintActive();
	}

	function columnCount() {
		if (tiles.length < 2) return 1;
		const top = tiles[0].offsetTop;
		let count = 1;
		while (count < tiles.length && tiles[count].offsetTop === top) count += 1;
		return count;
	}

	function render() {
		body.textContent = '';
		tiles = [];
		const needle = query.trim().toLowerCase();
		const visible = items.filter(entry => matches(entry, needle));
		if (!visible.length) {
			empty.hidden = false;
			return;
		}
		empty.hidden = true;
		let lastGroup = null;
		let grid = null;
		for (const entry of visible) {
			if (entry.group !== lastGroup) {
				const group = doc.createElement('div');
				group.className = 'nds-picker-group';
				group.setAttribute('role', 'group');
				group.setAttribute('aria-label', entry.group || 'Blocks');
				const label = doc.createElement('div');
				label.className = 'nds-picker-group-label';
				label.textContent = entry.group || 'Blocks';
				grid = doc.createElement('div');
				grid.className = 'nds-picker-grid';
				group.append(label, grid);
				body.appendChild(group);
				lastGroup = entry.group;
			}
			const tile = makeTile(entry);
			grid.appendChild(tile);
			tiles.push(tile);
		}
		if (activeIndex >= tiles.length) activeIndex = 0;
		paintActive();
	}

	function pick(command) {
		if (!command) return;
		if (options.onPick) options.onPick(command);
	}

	on(input, 'input', () => {
		query = input.value;
		activeIndex = 0;
		render();
	});

	on(body, 'click', event => {
		const tile = event.target.closest && event.target.closest('.nds-tile');
		if (!tile) return;
		pick(tile.dataset.command);
	});

	on(body, 'mousemove', event => {
		const tile = event.target.closest && event.target.closest('.nds-tile');
		if (!tile) return;
		const index = tiles.indexOf(tile);
		if (index === -1 || index === activeIndex) return;
		activeIndex = index;
		paintActive();
	});

	on(root, 'keydown', event => {
		if (!tiles.length) return;
		const columns = columnCount();
		switch (event.key) {
			case 'ArrowRight': setActive(activeIndex + 1); break;
			case 'ArrowLeft': setActive(activeIndex - 1); break;
			case 'ArrowDown': setActive(activeIndex + columns); break;
			case 'ArrowUp': setActive(activeIndex - columns); break;
			case 'Home': setActive(0); break;
			case 'End': setActive(tiles.length - 1); break;
			case 'Enter':
				pick(tiles[activeIndex] && tiles[activeIndex].dataset.command);
				break;
			default: return;
		}
		event.preventDefault();
	});

	if (options.draggable) {
		on(body, 'dragstart', event => {
			const tile = event.target.closest && event.target.closest('.nds-tile');
			if (!tile) return;
			const entry = items.find(candidate => candidate.command === tile.dataset.command);
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = 'copy';
				event.dataTransfer.setData('text/plain', entry ? entry.label : tile.dataset.command);
			}
			tile.classList.add('is-dragging');
			if (options.onDragStart) options.onDragStart(tile.dataset.command, event);
		});
		on(body, 'dragend', event => {
			const tile = event.target.closest && event.target.closest('.nds-tile');
			if (tile) tile.classList.remove('is-dragging');
			if (options.onDragEnd) options.onDragEnd(event);
		});
	}

	render();

	return {
		element: root,
		setItems(next) {
			items = Array.isArray(next) ? next.slice() : [];
			activeIndex = 0;
			render();
		},
		setQuery(value) {
			query = String(value == null ? '' : value);
			input.value = query;
			activeIndex = 0;
			render();
		},
		getQuery: () => query,
		focusSearch() {
			input.focus({ preventScroll: true });
			if (typeof input.select === 'function') input.select();
		},
		pickActive() {
			const tile = tiles[activeIndex];
			if (tile) pick(tile.dataset.command);
		},
		getActiveCommand() {
			const tile = tiles[activeIndex];
			return tile ? tile.dataset.command : null;
		},
		destroy() {
			for (const [target, type, handler, opts] of listeners) target.removeEventListener(type, handler, opts);
			listeners.length = 0;
			root.remove();
		}
	};
}
