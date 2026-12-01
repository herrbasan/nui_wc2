// Inline run engine — Node test.
//
// The run model is pure data, so it can be exercised here with plain Node: no DOM, no
// dependencies, no test framework.
//
//   node test/doc-inline.test.mjs
//
// The DOM-bound half of the module (blocks, selection mapping, fragment rebuilding) is
// not exercised here; it needs a browser and belongs in a Playground check.

const FORBIDDEN = ['document', 'window', 'navigator', 'HTMLElement', 'customElements'];
for (const name of FORBIDDEN) {
	Object.defineProperty(globalThis, name, {
		configurable: true,
		get() { throw new Error(`the run engine touched \`${name}\` — it must stay DOM-free`); }
	});
}

const { normalizeRuns, getActiveMarksInRange, toggleMarkInRange, clearMarksInRange, runsToMarkdown, getEditableBlocks, domToMarkdown, sanitizePastedHtmlToMarkdown } =
	await import('../NUI/lib/modules/nui-doc-inline.js');
const {
	DOC_COMMANDS, filterDocCommands, parseSlashTrigger, indentListItem, outdentListItem, outdentWholeList, deleteBlock, executeDocCommand,
	topLevelBlockOf, getTopLevelBlocks, detectSelectionExtent, moveTopBlock, setCodeLanguage, transformMultipleBlocks
} = await import('../NUI/lib/modules/nui-doc-commands.js');
const { markdownToHtml } = await import('../NUI/markdown.js');

const results = [];
function check(name, fn) {
	try {
		const problem = fn();
		if (problem) results.push({ name, ok: false, detail: problem });
		else results.push({ name, ok: true, detail: '' });
	} catch (err) {
		results.push({ name, ok: false, detail: err && err.message ? err.message : String(err) });
	}
}

const marks = over => ({ strong: false, em: false, del: false, code: false, href: null, ...over });
const text = (value, over) => ({ text: value, marks: marks(over) });
const plain = value => [text(value)];

function inlineHtml(md) {
	const html = markdownToHtml(md).trim();
	const match = /^<p>([\s\S]*)<\/p>$/.exec(html);
	return match ? match[1] : html;
}

// The shared renderer emits ***x*** as <strong><em>x</strong></em> — mismatched, but the
// marks are all there. Combined-mark cases are therefore compared by the set of tags
// around the text rather than by nesting order.
function markSignature(html) {
	const tags = [...html.matchAll(/<\/?([a-z0-9]+)/g)]
		.map(m => (m[1] === 's' ? 'del' : m[1]))
		.filter(tag => tag !== 'p' && tag !== 'a');
	const textContent = html.replace(/<[^>]*>/g, '');
	return JSON.stringify({ tags: [...new Set(tags)].sort(), text: textContent });
}

// ── normalizeRuns ────────────────────────────────────────────────────────────

check('normalizeRuns merges adjacent runs with identical marks', () => {
	const runs = normalizeRuns([text('a'), text('b'), text('c', { strong: true }), text('d', { strong: true })]);
	if (runs.length !== 2) return 'expected 2 runs, got ' + runs.length;
	if (runs[0].text !== 'ab') return 'the plain runs did not merge: ' + runs[0].text;
	if (runs[1].text !== 'cd') return 'the marked runs did not merge: ' + runs[1].text;
	return null;
});

check('normalizeRuns drops empty runs and strips zero-width spaces', () => {
	const runs = normalizeRuns([text(''), text('\u200B'), text('a\u200Bb')]);
	if (runs.length !== 1) return 'expected 1 run, got ' + runs.length;
	if (runs[0].text !== 'ab') return 'the zero-width space survived: ' + JSON.stringify(runs[0].text);
	return null;
});

check('normalizeRuns does not merge across a line break', () => {
	const runs = normalizeRuns([text('a'), { br: true }, text('b')]);
	if (runs.length !== 3) return 'expected 3 runs, got ' + runs.length;
	if (!runs[1].br) return 'the line break was lost';
	return null;
});

// ── toggleMarkInRange ───────────────────────────────────────────────────────

check('toggleMarkInRange applies a mark to a sub-range', () => {
	const result = toggleMarkInRange(plain('abcdef'), 1, 4, 'strong');
	if (!result.applied) return 'applied should be true';
	const md = runsToMarkdown(result.runs);
	if (md !== 'a**bcd**ef') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('toggleMarkInRange removes a mark when the whole range already has it', () => {
	const bolded = [text('abcd', { strong: true })];
	const result = toggleMarkInRange(bolded, 0, 4, 'strong');
	if (result.applied) return 'applied should be false';
	const md = runsToMarkdown(result.runs);
	if (md !== 'abcd') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('toggleMarkInRange applies to a partially marked range', () => {
	const runs = [text('ab', { em: true }), text('cd')];
	const result = toggleMarkInRange(runs, 0, 4, 'em');
	const md = runsToMarkdown(result.runs);
	if (md !== '*abcd*') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('a second toggle over the now-full range removes the mark', () => {
	const first = toggleMarkInRange(plain('abcdef'), 0, 2, 'em');
	const second = toggleMarkInRange(first.runs, 1, 5, 'em');
	if (runsToMarkdown(second.runs) !== '*abcde*f') return 'partial->full was ' + runsToMarkdown(second.runs);
	const third = toggleMarkInRange(second.runs, 0, 6, 'em');
	if (runsToMarkdown(third.runs) !== '*abcdef*') return 'full apply was ' + runsToMarkdown(third.runs);
	const fourth = toggleMarkInRange(third.runs, 0, 6, 'em');
	if (runsToMarkdown(fourth.runs) !== 'abcdef') return 'removal was ' + runsToMarkdown(fourth.runs);
	return null;
});

check('a collapsed range toggles nothing', () => {
	const runs = plain('abc');
	const result = toggleMarkInRange(runs, 2, 2, 'strong');
	if (result.applied) return 'a caret should not report an application';
	if (runsToMarkdown(result.runs) !== 'abc') return 'the collapsed range changed the text';
	return null;
});

check('nested marks: bold + italic', () => {
	const md = runsToMarkdown([text('x', { strong: true, em: true })]);
	if (md !== '***x***') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('nested marks: bold + code', () => {
	const md = runsToMarkdown([text('x', { strong: true, code: true })]);
	if (md !== '**`x`**') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('nested marks: link + bold', () => {
	const md = runsToMarkdown([text('x', { strong: true, href: '/a/b' })]);
	if (md !== '[**x**](/a/b)') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('href is set and cleared over a range', () => {
	const linked = toggleMarkInRange(plain('abcdef'), 1, 4, 'href', '../doc.md?x=1');
	if (runsToMarkdown(linked.runs) !== 'a[bcd](../doc.md?x=1)ef') {
		return 'markdown was ' + runsToMarkdown(linked.runs);
	}
	const unlinked = toggleMarkInRange(linked.runs, 1, 4, 'href', null);
	if (runsToMarkdown(unlinked.runs) !== 'abcdef') return 'unlink left ' + runsToMarkdown(unlinked.runs);
	return null;
});

// ── flanking whitespace ─────────────────────────────────────────────────────

check('leading and trailing whitespace stays outside the delimiters', () => {
	const result = toggleMarkInRange(plain(' hello '), 0, 7, 'strong');
	const md = runsToMarkdown(result.runs);
	if (md !== ' **hello** ') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('a whitespace-only selection gets no markers', () => {
	const result = toggleMarkInRange(plain('a   b'), 1, 4, 'strong');
	const md = runsToMarkdown(result.runs);
	if (md !== 'a   b') return 'markdown was ' + JSON.stringify(md);
	return null;
});

// ── inline code fences ──────────────────────────────────────────────────────

check('an internal backtick widens the code fence', () => {
	const md = runsToMarkdown([text('a`b', { code: true })]);
	if (md !== '``a`b``') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('a code span starting and ending with backticks is space padded', () => {
	const md = runsToMarkdown([text('`x`', { code: true })]);
	if (md !== '`` `x` ``') return 'markdown was ' + JSON.stringify(md);
	return null;
});

check('code span content is not escaped', () => {
	const md = runsToMarkdown([text('a*b_c', { code: true })]);
	if (md !== '`a*b_c`') return 'markdown was ' + JSON.stringify(md);
	return null;
});

// ── clearMarksInRange ───────────────────────────────────────────────────────

check('clearMarksInRange strips every mark in the range', () => {
	const runs = [text('ab', { strong: true, em: true }), text('cd', { del: true, href: 'u' }), text('ef', { code: true })];
	const cleared = clearMarksInRange(runs, 1, 4);
	const md = runsToMarkdown(cleared);
	if (md !== '***a***bcd`ef`') return 'markdown was ' + JSON.stringify(md);
	const active = getActiveMarksInRange(cleared, 1, 4);
	if (active.strong || active.em || active.del || active.code || active.hasLink) {
		return 'marks survived: ' + JSON.stringify(active);
	}
	const outside = getActiveMarksInRange(cleared, 5, 7);
	if (!outside.code) return 'the code span outside the range was cleared too';
	return null;
});

// ── getActiveMarksInRange ───────────────────────────────────────────────────

check('a mark is active only when every character in the range carries it', () => {
	const runs = [text('ab', { strong: true }), text('cd')];
	const partial = getActiveMarksInRange(runs, 0, 4);
	if (partial.strong) return 'a partially bold range reported bold';
	const inside = getActiveMarksInRange(runs, 0, 2);
	if (!inside.strong) return 'a fully bold range did not report bold';
	return null;
});

check('a partial link reports hasLink but no shared href', () => {
	const runs = [text('ab', { href: 'u' }), text('cd')];
	const state = getActiveMarksInRange(runs, 0, 4);
	if (!state.hasLink) return 'hasLink was false';
	if (state.href !== null) return 'href should be null when only part of the range is linked';
	const all = getActiveMarksInRange(runs, 0, 2);
	if (all.href !== 'u') return 'a fully linked range lost its href';
	return null;
});

// ── runs → Markdown → HTML round trips ─────────────────────────────────────

check('a lone placeholder line break serializes to nothing', () => {
	if (runsToMarkdown([{ br: true }]) !== '') return 'an empty block emitted a break';
	if (runsToMarkdown([]) !== '') return 'an empty run list emitted text';
	return null;
});

const roundTrips = [
	['bold', [text('bold', { strong: true })], '<strong>bold</strong>'],
	['italic', [text('it', { em: true })], '<em>it</em>'],
	['strike', [text('gone', { del: true })], '<s>gone</s>'],
	['inline code', [text('c', { code: true })], '<code>c</code>'],
	['relative link', [text('doc', { href: './notes/a-b.md?x=1#frag' })],
		'<a href="./notes/a-b.md?x=1#frag">doc</a>'],
	['bold + code', [text('bc', { strong: true, code: true })], '<strong><code>bc</code></strong>'],
	['link + bold', [text('lb', { strong: true, href: 'u' })], '<a href="u"><strong>lb</strong></a>'],
	['edge punctuation and non-ASCII', [text('Grüße — (β) ¿qué? 漢字', { em: true })],
		'<em>Grüße — (β) ¿qué? 漢字</em>'],
	['plain punctuation is not escaped', [text('2 × 3 = 6, a_b (50%)')], '2 × 3 = 6, a_b (50%)'],
	['hard break', [text('a'), { br: true }, text('b')], 'a<br>b'],
	['two marked words', [text('a', { strong: true }), text(' b '), text('c', { del: true })],
		'<strong>a</strong> b <s>c</s>']
];

for (const [label, runs, expectedHtml] of roundTrips) {
	check('round trip: ' + label, () => {
		const md = runsToMarkdown(runs);
		const html = inlineHtml(md);
		if (html !== expectedHtml) return `markdown ${JSON.stringify(md)} gave ${JSON.stringify(html)}`;
		return null;
	});
}

const combinedRoundTrips = [
	['bold + italic', [text('bi', { strong: true, em: true })], '<strong><em>bi</em></strong>'],
	['all four marks', [text('all', { strong: true, em: true, del: true, code: true })],
		'<strong><em><del><code>all</code></del></em></strong>']
];

for (const [label, runs, expectedHtml] of combinedRoundTrips) {
	check('round trip: ' + label, () => {
		const md = runsToMarkdown(runs);
		const actual = markSignature(inlineHtml(md));
		const expected = markSignature(expectedHtml);
		if (actual !== expected) return `markdown ${JSON.stringify(md)} gave ${actual}, wanted ${expected}`;
		return null;
	});
}

// ── document commands: filtering ────────────────────────────────────────────

check('an empty query returns every command in declaration order', () => {
	const all = filterDocCommands('');
	if (all.length !== DOC_COMMANDS.length) return `expected ${DOC_COMMANDS.length}, got ${all.length}`;
	const reordered = all.findIndex((command, index) => command !== DOC_COMMANDS[index]);
	if (reordered !== -1) return 'order changed at index ' + reordered;
	return null;
});

check('a whitespace-only query is treated as empty', () => {
	if (filterDocCommands('   ').length !== DOC_COMMANDS.length) return 'whitespace did not clear the query';
	return null;
});

const firstMatch = query => (filterDocCommands(query)[0] || {}).id;

const filterCases = [
	['h2', 'h2'],
	['code', 'code'],
	['quote', 'blockquote'],
	['---', 'hr'],
	['subtitle', 'h2'],
	['text', 'p'],
	['pre', 'code']
];

for (const [query, expected] of filterCases) {
	check(`filterDocCommands(${JSON.stringify(query)}) ranks ${expected} first`, () => {
		const actual = firstMatch(query);
		if (actual !== expected) return `first match was ${actual}`;
		return null;
	});
}

check('an exact alias outranks a label that merely contains the query', () => {
	const ids = filterDocCommands('list').map(command => command.id);
	if (ids[0] !== 'ul') return 'expected ul first, got ' + ids.join(',');
	if (!ids.includes('ol')) return 'the ordered list stopped matching a label search';
	return null;
});

check('a query with no match returns an empty array', () => {
	const found = filterDocCommands('nomatch');
	if (!Array.isArray(found) || found.length !== 0) return 'expected [], got ' + JSON.stringify(found);
	return null;
});

// ── document commands: slash trigger ────────────────────────────────────────

const slashEqual = (actual, expected) =>
	JSON.stringify(actual) === JSON.stringify(expected)
		? null
		: `got ${JSON.stringify(actual)}, wanted ${JSON.stringify(expected)}`;

check('parseSlashTrigger reads a slash at the start of the block', () => {
	return slashEqual(parseSlashTrigger('/h2'), { start: 0, end: 3, query: 'h2' });
});

check('parseSlashTrigger reads a slash after whitespace', () => {
	return slashEqual(parseSlashTrigger('hello /code'), { start: 6, end: 11, query: 'code' });
});

check('parseSlashTrigger returns the offsets of the slash itself', () => {
	return slashEqual(parseSlashTrigger('hello /co'), { start: 6, end: 9, query: 'co' });
});

check('parseSlashTrigger accepts a slash at the start of a line', () => {
	return slashEqual(parseSlashTrigger('line one\n/ol'), { start: 9, end: 12, query: 'ol' });
});

check('parseSlashTrigger ignores a slash inside a URL', () => {
	if (parseSlashTrigger('https://example.com') !== null) return 'a URL path opened the palette';
	if (parseSlashTrigger('a/b') !== null) return 'a slash between letters opened the palette';
	return null;
});

check('parseSlashTrigger rejects a query with a space, and one over 24 characters', () => {
	if (parseSlashTrigger('/two words') !== null) return 'a space was accepted in the query';
	if (parseSlashTrigger('/' + 'a'.repeat(25)) !== null) return 'a 25-character query was accepted';
	return null;
});

// ── block markdown round trip ───────────────────────────────────────────────
//
// The commands produce <pre> and <hr> blocks; the same document must survive the
// Markdown write/read cycle. A fenced payload has to come back verbatim, and a
// divider must be consumed as structure instead of arriving as literal text.

const stripTags = html => html.replace(/<[^>]*>/g, '');

check('round trip: a fenced code block keeps its payload and language', () => {
	const source = 'const a = 1;\n\tif (a) console.log(a * 2);';
	const html = markdownToHtml('```js\n' + source + '\n```');
	if (!/data-lang="js"/.test(html)) return 'the language annotation was lost: ' + html;
	if (!html.startsWith('<nui-code>') && !/<pre><code/.test(html)) return 'no code container: ' + html;
	const body = stripTags(html);
	if (!body.includes(source)) return 'the payload changed: ' + JSON.stringify(body);
	return null;
});

check('round trip: a --- divider is structure, never literal text', () => {
	const html = markdownToHtml('before\n\n---\n\nafter');
	if (/<p>\s*---\s*<\/p>/.test(html)) return 'the divider leaked into a paragraph';
	const sections = (html.match(/<section/g) || []).length;
	if (sections !== 2) return `expected 2 sections around the divider, got ${sections}`;
	if (!html.includes('before') || !html.includes('after')) return 'a side of the divider was dropped';
	return null;
});

// ── list structure ──────────────────────────────────────────────────────────
//
// Tab/Shift+Tab and block deletion are element surgery, not text formatting, so
// they are checked here against a minimal element tree: no browser needed, and
// the ordering guarantees (tree order, <ol start>, nested sublists) stay under
// test instead of being taken on trust.

class FakeElement {
	constructor(tagName) {
		this.nodeType = 1;
		this.tagName = tagName.toUpperCase();
		this.childNodes = [];
		this.parentNode = null;
		this.attributes = new Map();
	}
	get children() { return this.childNodes.filter(node => node.nodeType === 1); }
	get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }	get firstChild() { return this.childNodes[0] || null; }
	get firstElementChild() { return this.children[0] || null; }
	get lastElementChild() { const kids = this.children; return kids[kids.length - 1] || null; }
	// Style promotion builds tags the clipboard payload does not carry, so the
	// walker asks the parsed tree for a document to create them in.
	get ownerDocument() { return fakeDoc; }
	get nextSibling() {
		const siblings = this.parentNode ? this.parentNode.childNodes : [];
		const index = siblings.indexOf(this);
		return index === -1 ? null : siblings[index + 1] || null;
	}
	get nextElementSibling() {
		const siblings = this.parentNode ? this.parentNode.children : [];
		const index = siblings.indexOf(this);
		return index === -1 ? null : siblings[index + 1] || null;
	}
	get previousElementSibling() {
		const siblings = this.parentNode ? this.parentNode.children : [];
		const index = siblings.indexOf(this);
		return index <= 0 ? null : siblings[index - 1] || null;
	}
	get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
	appendChild(node) {
		if (node.parentNode) node.parentNode.removeChild(node);
		node.parentNode = this;
		this.childNodes.push(node);
		return node;
	}
	insertBefore(node, reference) {
		if (node.parentNode) node.parentNode.removeChild(node);
		const index = reference ? this.childNodes.indexOf(reference) : -1;
		node.parentNode = this;
		if (index === -1) this.childNodes.push(node);
		else this.childNodes.splice(index, 0, node);
		return node;
	}
	removeChild(node) {
		const index = this.childNodes.indexOf(node);
		if (index === -1) throw new Error('removeChild: not a child');
		this.childNodes.splice(index, 1);
		node.parentNode = null;
		return node;
	}
	replaceChild(next, previous) {
		this.insertBefore(next, previous);
		this.removeChild(previous);
		return previous;
	}
	remove() { if (this.parentNode) this.parentNode.removeChild(this); }
	cloneNode() { return new FakeElement(this.tagName); }
	setAttribute(name, value) { this.attributes.set(name, String(value)); }
	getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
	hasAttribute(name) { return this.attributes.has(name); }
	removeAttribute(name) { this.attributes.delete(name); }
	contains(node) {
		for (let current = node; current; current = current.parentNode) if (current === this) return true;
		return false;
	}
	closest(selector) {
		const tag = String(selector).toUpperCase();
		for (let node = this; node; node = node.parentElement) if (node.tagName === tag) return node;
		return null;
	}
	querySelector(selector) {
		const names = String(selector).split(',').map(name => name.trim().toUpperCase());
		const walk = node => {
			for (const child of node.children) {
				if (names.includes(child.tagName)) return child;
				const found = walk(child);
				if (found) return found;
			}
			return null;
		};
		return walk(this);
	}
}

class FakeText {
	constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
	get textContent() { return this.data; }
}

const fakeDoc = {
	createElement: tagName => new FakeElement(tagName),
	createTextNode: data => new FakeText(data),
	defaultView: { prompt: () => 'pic.png' }
};

function el(tagName, ...children) {
	const node = new FakeElement(tagName);
	for (const child of children) node.appendChild(typeof child === 'string' ? new FakeText(child) : child);
	return node;
}

// ── GFM tables ──────────────────────────────────────────────────────────────

check('GFM table: inline marks, escaped pipes, empty cells and alignment survive', () => {
	const name = el('th', 'Name'); name.setAttribute('data-align', 'left');
	const value = el('th', 'Value'); value.setAttribute('data-align', 'center');
	const note = el('th', 'Note'); note.setAttribute('data-align', 'right');
	const table = el('table',
		el('thead', el('tr', name, value, note)),
		el('tbody', el('tr', el('td', el('strong', 'Bold')), el('td', 'left | right ', el('code', 'x|y')), el('td')))
	);
	const expected = [
		'| Name | Value | Note |',
		'| :--- | :---: | ---: |',
		'| **Bold** | left \\| right `x\\|y` |  |'
	].join('\n');
	const actual = domToMarkdown(table);
	if (actual !== expected) return `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
	const html = markdownToHtml(actual);
	if (!html.includes('<th data-align="center">Value</th>')) return 'center alignment did not render: ' + html;
	if (!html.includes('<td data-align="right"></td>')) return 'right alignment or empty cell did not render: ' + html;
	if (!html.includes('<strong>Bold</strong>')) return 'inline formatting was lost: ' + html;
	if (!html.includes('left | right')) return 'the escaped pipe was not restored: ' + html;
	if (!html.includes('<code>x|y</code>')) return 'a code-span pipe kept its escape or split the row: ' + html;
	return null;
});

check('GFM table: missing alignment stays plain and ragged rows are padded', () => {
	const table = el('table',
		el('thead', el('tr', el('th', 'A'), el('th', 'B'))),
		el('tbody', el('tr', el('td', 'one')))
	);
	const actual = domToMarkdown(table);
	const expected = '| A | B |\n| --- | --- |\n| one |  |';
	if (actual !== expected) return `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
	return null;
});

check('GFM table: a headerless grid emits a valid empty header', () => {
	const first = el('td', 'one'); first.setAttribute('data-align', 'right');
	const table = el('table', el('tbody', el('tr', first, el('td', 'two'))));
	const actual = domToMarkdown(table);
	const expected = '|  |  |\n| ---: | --- |\n| one | two |';
	if (actual !== expected) return `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
	return null;
});

check('/table replaces an empty block and inserts below a non-empty block', () => {
	const empty = el('p', el('br'));
	const emptySurface = el('div', empty);
	const inserted = executeDocCommand(emptySurface, 'table', { blockEl: empty, doc: fakeDoc });
	if (!inserted.changed || emptySurface.children[0].tagName !== 'TABLE') return 'the empty paragraph was not replaced';
	if (inserted.focusEl.tagName !== 'TH') return 'the first header cell is not the focus target';
	if (emptySurface.querySelector('table') !== inserted.focusEl.closest('table')) return 'the inserted table is disconnected';
	const paragraph = el('p', 'keep');
	const surface = el('div', paragraph);
	const res = executeDocCommand(surface, 'table', { blockEl: paragraph, doc: fakeDoc });
	if (!res.changed || surface.children.length !== 2) return 'the table did not land below the paragraph';
	if (surface.children[0] !== paragraph || surface.children[1].tagName !== 'TABLE') return 'the paragraph changed or the order is wrong';
	if (firstMatch('tab') !== 'table') return 'the slash filter cannot find Table';
	return null;
});

check('/columns wraps plain prose into a real main/section and inserts two slots', () => {
	if (firstMatch('columns') !== 'columns') return 'the table alias shadows the columns command';
	const paragraph = el('p', 'keep');
	const surface = el('div', paragraph);
	const res = executeDocCommand(surface, 'columns', { blockEl: paragraph, doc: fakeDoc });
	if (!res.changed) return 'the columns command was refused';
	const main = surface.children[0];
	if (main.tagName !== 'MAIN' || main.getAttribute('data-mb-path') !== 'm0') return 'plain prose was not wrapped in main';
	const section = main.children[0];
	if (section.tagName !== 'SECTION' || section.getAttribute('data-mb-path') !== 'm0/s0') return 'plain prose was not wrapped in a section';
	const columns = section.children[1];
	if (!columns || columns.getAttribute('data-nde-kind') !== 'columns') return 'columns did not land after the original prose';
	if (columns.children.length !== 2 || columns.children.some(col => col.getAttribute('data-nde-kind') !== 'col')) return 'two column slots were not created';
	if (res.focusEl !== columns.children[0].children[0]) return 'the first column did not receive focus';
	return null;
});

check('/card inserts a preset block without discarding the current paragraph', () => {
	const paragraph = el('p', 'keep');
	const surface = el('div', paragraph);
	const res = executeDocCommand(surface, 'card', { blockEl: paragraph, doc: fakeDoc });
	if (!res.changed) return 'the card command was refused';
	const section = surface.children[0].children[0];
	const card = section.children[1];
	if (!card || card.getAttribute('data-nde-preset') !== 'card:note') return 'the note-card preset is missing';
	if (section.children[0] !== paragraph) return 'the current paragraph was discarded';
	if (res.focusEl.parentElement !== card) return 'the card did not receive the caret';
	return null;
});

check('/section creates a sibling section and moves the caret into it', () => {
	const paragraph = el('p', 'keep');
	const surface = el('div', paragraph);
	const res = executeDocCommand(surface, 'section', { blockEl: paragraph, doc: fakeDoc });
	if (!res.changed) return 'the section command was refused';
	const main = surface.children[0];
	if (main.children.length !== 2) return 'a sibling section was not created';
	const section = main.children[1];
	if (section.getAttribute('data-nde-kind') !== 'section') return 'the new section metadata is missing';
	if (res.focusEl.parentElement !== section) return 'the new section did not receive the caret';
	return null;
});

check('/image inserts a real media figure and refuses table layout inside quotes', () => {
	const paragraph = el('p', 'keep');
	const surface = el('div', paragraph);
	const res = executeDocCommand(surface, 'image', { blockEl: paragraph, doc: fakeDoc });
	if (!res.changed) return 'the image command was refused';
	const section = surface.children[0].children[0];
	const figure = section.children[1];
	if (!figure || figure.getAttribute('data-nde-preset') !== 'image') return 'the image block is missing';
	const img = figure.querySelector('img');
	if (!img || img.getAttribute('src') !== 'pic.png') return 'the prompted destination was not used';
	const quote = el('blockquote', el('p', 'quoted'));
	const quoted = executeDocCommand(el('div', quote), 'table', { blockEl: quote.children[0], doc: fakeDoc });
	if (quoted.changed || !quoted.disallowed) return 'a table was allowed inside a blockquote';
	return null;
});

check('unsafe image input is rejected without throwing or changing the document', () => {
	const paragraph = el('p', 'keep');
	const surface = el('div', paragraph);
	const previous = fakeDoc.defaultView.prompt;
	fakeDoc.defaultView.prompt = () => 'javascript:alert(1)';
	const res = executeDocCommand(surface, 'image', { blockEl: paragraph, doc: fakeDoc });
	fakeDoc.defaultView.prompt = previous;
	if (res.changed || !res.message) return 'unsafe input was not rejected with a visible reason';
	if (surface.children[0] !== paragraph || surface.children.length !== 1) return 'the document changed';
	return null;
});

check('a whole-table selection is an object, and prose transforms refuse it', () => {
	const table = el('table',
		el('thead', el('tr', el('th', 'Head'))),
		el('tbody', el('tr', el('td', 'Body')))
	);
	const surface = el('div', table);
	const blocks = getEditableBlocks(surface);
	if (blocks.length !== 2 || blocks[0].tagName !== 'TH' || blocks[1].tagName !== 'TD') return 'cells are not editable blocks in order';
	const extent = detectSelectionExtent(surface, {
		anchor: { block: 0, offset: 0 }, focus: { block: 1, offset: 4 }, collapsed: false
	});
	if (extent.kind !== 'whole-block' || extent.blockKind !== 'table' || extent.topBlock !== table) return 'whole table was not detected: ' + JSON.stringify(extent);
	const paragraph = el('p', 'after');
	surface.appendChild(paragraph);
	const transformed = transformMultipleBlocks(surface, [table, paragraph], 'ul', fakeDoc);
	if (transformed.changed || surface.children[0] !== table || surface.children[1] !== paragraph) return 'a prose transform dissolved the table';
	return null;
});

check('selecting all text in one cell never selects the whole table', () => {
	const table = el('table',
		el('thead', el('tr', el('th', 'Head'))),
		el('tbody', el('tr', el('td', 'Body')))
	);
	const surface = el('div', table);
	const extent = detectSelectionExtent(surface, {
		anchor: { block: 0, offset: 0 }, focus: { block: 0, offset: 4 }, collapsed: false
	});
	if (extent.kind !== 'inline-partial') return 'cell text became an object selection: ' + JSON.stringify(extent);
	if (extent.topBlock !== table) return 'the cell lost its table parent';
	return null;
});

check('indentListItem nests the item under its previous sibling', () => {
	const list = el('ul', el('li', 'one'), el('li', 'two'));
	const surface = el('div', list);
	const second = list.children[1];
	const res = indentListItem(second, fakeDoc);
	if (!res.changed || res.focusEl !== second) return 'expected changed with the same focus';
	if (!surface.contains(second)) return 'the item left the tree';
	if (second.parentElement.tagName !== 'UL') return 'the item did not land in a sublist';
	if (second.parentElement.parentElement !== list.children[0]) return 'the sublist is not inside the previous item';
	if (list.children.length !== 1) return 'the list still has ' + list.children.length + ' items';
	return null;
});

check('indentListItem reuses an existing sublist of the previous item', () => {
	const sub = el('ul', el('li', 'kid'));
	const first = el('li', 'one');
	first.appendChild(sub);
	const list = el('ul', first, el('li', 'two'));
	const res = indentListItem(list.children[1], fakeDoc);
	if (!res.changed) return 'expected changed';
	if (first.lastElementChild !== sub) return 'a second sublist was created';
	if (sub.children.length !== 2) return 'the item was not added to the existing sublist';
	return null;
});

check('indentListItem refuses the first item and non-items', () => {
	const list = el('ul', el('li', 'one'));
	const res = indentListItem(list.children[0], fakeDoc);
	if (res.changed) return 'the first item was indented';
	const p = el('p', 'text');
	if (indentListItem(p, fakeDoc).changed) return 'a paragraph was indented';
	return null;
});

check('outdentListItem lifts a nested item and keeps the tree order', () => {
	const first = el('li', 'a');
	const nested = el('ul', el('li', 'b'), el('li', 'c'), el('li', 'd'));
	first.appendChild(nested);
	const list = el('ul', first);
	const surface = el('div', list);
	const c = nested.children[1];
	const res = outdentListItem(c, fakeDoc);
	if (!res.changed || res.focusEl !== c) return 'expected changed with the same focus';
	if (list.children.length !== 2 || list.children[1] !== c) return 'the item is not a sibling of its old parent';
	if (nested.children.length !== 1 || nested.children[0].textContent !== 'b') return 'the earlier sibling did not stay put';
	const moved = c.lastElementChild;
	if (!moved || moved.tagName !== 'UL') return 'the following sibling has no new sublist';
	if (moved.children.length !== 1 || moved.children[0].textContent !== 'd') return 'the following sibling was lost';
	if (!surface.contains(c)) return 'the item left the tree';
	return null;
});

check('outdentListItem appends the following siblings to an existing sublist', () => {
	const first = el('li', 'a');
	const sub = el('ul', el('li', 'kid'));
	const c = el('li', 'c');
	c.appendChild(sub);
	const nested = el('ul', el('li', 'b'), c, el('li', 'd'));
	first.appendChild(nested);
	el('div', el('ul', first));
	const res = outdentListItem(c, fakeDoc);
	if (!res.changed) return 'expected changed';
	if (c.lastElementChild !== sub) return 'a second sublist was created';
	if (sub.children.length !== 2 || sub.children[1].textContent !== 'd') return 'the following sibling did not land in the sublist';
	return null;
});

check('outdentListItem clamps a top-level item instead of unwrapping it to a paragraph', () => {
	const list = el('ol', el('li', 'a'), el('li', 'b'), el('li', 'c'));
	const surface = el('div', list);
	const res = outdentListItem(list.children[1], fakeDoc);
	if (res.changed) return 'a top-level item claimed to outdent';
	if (res.focusEl !== list.children[1]) return 'focus left the item';
	if (surface.children.length !== 1 || surface.children[0] !== list) return 'the document changed';
	if (list.children.length !== 3) return 'the list lost items';
	if (surface.querySelector('p')) return 'the item was converted to a paragraph';
	return null;
});

check('outdentListItem clamps a lone top-level item and keeps its sublist', () => {
	const item = el('li', 'text');
	const sub = el('ul', el('li', 'kid'));
	item.appendChild(sub);
	const list = el('ul', item);
	const surface = el('div', list);
	const res = outdentListItem(item, fakeDoc);
	if (res.changed) return 'a top-level item claimed to outdent';
	if (surface.children.length !== 1 || surface.children[0] !== list) return 'the document changed';
	if (item.lastElementChild !== sub) return 'the sublist was dropped';
	if (item.textContent !== 'textkid') return 'the inline text was lost';
	return null;
});

check('outdentWholeList flattens one depth level per pass and clamps when flat', () => {
	const deeper = el('li', 'Deeper');
	const nested = el('li', 'Nested', el('ul', deeper));
	const first = el('li', 'First', el('ul', nested));
	const list = el('ul', first, el('li', 'Second'));
	const surface = el('div', list);

	// "Text@depth" in document order, so a level move is visible without relying
	// on parent pointers that a rebuild rewires.
	const shape = () => {
		const out = [];
		const walk = (node, depth) => {
			for (const child of node.children) {
				if (child.tagName !== 'LI') continue;
				out.push(child.childNodes[0].textContent + '@' + depth);
				for (const sub of child.children) if (sub.tagName === 'UL' || sub.tagName === 'OL') walk(sub, depth + 1);
			}
		};
		walk(list, 0);
		return out.join(',');
	};

	const res1 = outdentWholeList(list, fakeDoc);
	if (!res1.changed) return 'pass 1 reported no change';
	if (res1.selectEl !== list || res1.focusEl !== list) return 'pass 1 did not name the list';
	if (shape() !== 'First@0,Nested@0,Deeper@1,Second@0') return 'pass 1 shape was ' + shape();
	if (nested.parentElement !== list) return 'Nested did not become a root item';
	if (deeper.parentElement.parentElement !== nested) return 'Deeper did not stay under Nested';
	if (surface.children.length !== 1 || surface.children[0] !== list) return 'the document gained blocks';

	const res2 = outdentWholeList(list, fakeDoc);
	if (!res2.changed) return 'pass 2 reported no change';
	if (shape() !== 'First@0,Nested@0,Deeper@0,Second@0') return 'pass 2 shape was ' + shape();
	if (list.querySelector('ul, ol')) return 'a nested list survived the second pass';

	const res3 = outdentWholeList(list, fakeDoc);
	if (res3.changed) return 'pass 3 claimed to change a flat list';
	if (shape() !== 'First@0,Nested@0,Deeper@0,Second@0') return 'pass 3 changed the tree';

	const extent = detectSelectionExtent(surface, span(0, 0, 3, 6));
	if (extent.kind !== 'whole-block' || !extent.isWholeList) return 'the flat list did not read as a whole list';
	if (extent.canOutdent) return 'a flat list still offered Outdent';
	if (extent.canIndent) return 'a whole list offered Indent';
	return null;
});

check('outdentWholeList refuses a flat list, non-lists and nothing', () => {
	const flat = el('ul', el('li', 'a'), el('li', 'b'));
	if (outdentWholeList(flat, fakeDoc).changed) return 'a flat list outdented';
	if (outdentWholeList(el('p', 'text'), fakeDoc).changed) return 'a paragraph outdented';
	if (outdentWholeList(null).changed) return 'null outdented';
	const nested = el('ul', el('li', 'a', el('ul', el('li', 'b'))));
	if (!outdentWholeList(nested, fakeDoc).changed) return 'a nested list did not outdent';
	return null;
});

check('detectSelectionExtent: whole nested list offers Outdent, flat list does not', () => {
	const nested = el('ul', el('li', 'one', el('ul', el('li', 'two'))), el('li', 'three'));
	const nestedSurface = el('div', nested);
	const withNested = detectSelectionExtent(nestedSurface, span(0, 0, 2, 5));
	if (!withNested.isWholeList) return 'the whole list was not recognised';
	if (!withNested.canOutdent) return 'a nested list could not outdent';
	if (withNested.canIndent) return 'a whole list could indent';

	const flat = el('ul', el('li', 'one'), el('li', 'two'));
	const flatExtent = detectSelectionExtent(el('div', flat), span(0, 0, 1, 3));
	if (flatExtent.isWholeList !== true) return 'the flat whole list was not recognised';
	if (flatExtent.canOutdent) return 'a flat whole list could outdent';
	return null;
});

check('deleteBlock removes an item, its emptied list, and hands focus to the next block', () => {
	const list = el('ul', el('li', 'only'));
	const after = el('p', 'after');
	const surface = el('div', list, after);
	const res = deleteBlock(surface, list.children[0], fakeDoc);
	if (!res.changed) return 'expected changed';
	if (surface.children.length !== 1 || surface.children[0] !== after) return 'the empty list survived';
	if (res.focusEl !== after) return 'focus did not land on the following block';
	return null;
});

check('deleteBlock falls back to the previous block and keeps a surviving list', () => {
	const list = el('ul', el('li', 'a'), el('li', 'b'));
	const surface = el('div', list);
	const res = deleteBlock(surface, list.children[1], fakeDoc);
	if (!res.changed) return 'expected changed';
	if (list.children.length !== 1) return 'the list lost more than the deleted item';
	if (res.focusEl !== list.children[0]) return 'focus did not land on the previous block';
	return null;
});

check('deleteBlock removes a blockquote it empties', () => {
	const bq = el('blockquote', el('p', 'quote'));
	const after = el('p', 'after');
	const surface = el('div', bq, after);
	const res = deleteBlock(surface, bq.children[0], fakeDoc);
	if (!res.changed) return 'expected changed';
	if (surface.children.length !== 1 || surface.children[0] !== after) return 'the empty blockquote survived';
	if (res.focusEl !== after) return 'focus did not land on the following block';
	return null;
});

check('toList converts the whole list, keeping every item and nested sublist', () => {
	const sub = el('ul', el('li', 'kid'));
	const first = el('li', 'a');
	first.appendChild(sub);
	const list = el('ul', first, el('li', 'b'));
	const surface = el('div', list);
	const second = list.children[1];
	const res = executeDocCommand(surface, 'ol', { blockEl: second, doc: fakeDoc });
	if (!res.changed) return 'expected changed';
	const converted = surface.children[0];
	if (converted.tagName !== 'OL') return 'the list type did not change';
	if (converted.children.length !== 2) return 'the list lost items: ' + converted.children.length;
	if (converted.children[0] !== first) return 'the items were rebuilt instead of moved';
	if (first.lastElementChild !== sub) return 'the nested sublist was dropped';
	if (res.focusEl !== second) return 'focus did not stay on the item';
	return null;
});

function descendants(node) {
	const out = [];
	for (const child of node.children) {
		out.push(child);
		out.push(...descendants(child));
	}
	return out;
}

check('whole nested list -> ol converts every level and selects the root', () => {
	const deepest = el('ul', el('li', 'deep'));
	const middle = el('ul', el('li', 'mid', deepest));
	const first = el('li', 'top', middle);
	const list = el('ul', first, el('li', 'second'));
	const surface = el('div', list);
	const res = executeDocCommand(surface, 'ol', { blockEl: first, wholeContainer: list, doc: fakeDoc });
	if (!res.changed) return 'expected changed';
	if (surface.children.length !== 1) return 'expected one root list, got ' + surface.children.length;
	const root = surface.children[0];
	if (root.tagName !== 'OL') return 'the root is ' + root.tagName;
	if (res.selectEl !== root) return 'selectEl is not the converted root';
	if (res.focusEl !== root) return 'focusEl is not the converted root';
	const lists = [root, ...descendants(root)].filter(node => node.tagName === 'UL' || node.tagName === 'OL');
	if (lists.length !== 3) return 'expected three lists, found ' + lists.length;
	if (lists.some(node => node.tagName !== 'OL')) return 'a nested level stayed unordered';
	if (root.children.length !== 2) return 'the root lost items: ' + root.children.length;
	return null;
});

check('whole nested list -> p unwraps every item, nested levels included', () => {
	const deepest = el('ul', el('li', 'deep'));
	const middle = el('ul', el('li', 'mid', deepest));
	const first = el('li', 'top', middle);
	const list = el('ul', first, el('li', 'second'));
	const surface = el('div', list);
	const res = executeDocCommand(surface, 'p', { blockEl: first, wholeContainer: list, doc: fakeDoc });
	if (!res.changed) return 'expected changed';
	if (surface.children.length !== 4) return 'expected four paragraphs, got ' + surface.children.length;
	if (surface.children.some(node => node.tagName !== 'P')) return 'a non-paragraph block survived';
	const texts = surface.children.map(node => node.textContent).join(',');
	if (texts !== 'top,mid,deep,second') return 'document order was ' + texts;
	if (descendants(surface).some(node => node.tagName === 'UL' || node.tagName === 'OL')) return 'a list survived';
	if (res.selectRange.firstEl !== surface.children[0]) return 'the selection does not start at the first paragraph';
	if (res.selectRange.lastEl !== surface.children[3]) return 'the selection does not end at the last paragraph';
	return null;
});

check('whole blockquote -> p unwraps every paragraph, not just the first', () => {
	const bq = el('blockquote', el('p', 'one'), el('p', 'two'), el('p', 'three'));
	const surface = el('div', bq);
	const res = executeDocCommand(surface, 'p', { blockEl: bq.children[0], wholeContainer: bq, doc: fakeDoc });
	if (!res.changed) return 'expected changed';
	if (surface.children.length !== 3) return 'expected three paragraphs, got ' + surface.children.length;
	if (surface.children.some(node => node.tagName !== 'P')) return 'a non-paragraph block survived';
	const texts = surface.children.map(node => node.textContent).join(',');
	if (texts !== 'one,two,three') return 'document order was ' + texts;
	if (res.focusEl !== surface.children[0]) return 'focus is not on the first paragraph';
	if (res.selectRange.firstEl !== surface.children[0] || res.selectRange.lastEl !== surface.children[2]) {
		return 'the selection does not cover every unwrapped paragraph';
	}
	return null;
});

// ── selection extent ────────────────────────────────────────────────────────
//
// Classification is pure: it reads a surface tree plus a saved range and names what
// the selection covers. Keeping it out of the browser is what lets the band targets
// (whole list vs one item vs the trailing landing paragraph) stay pinned here.

function caret(block, offset = 0) {
	return { anchor: { block, offset }, focus: { block, offset }, collapsed: true };
}

function span(startBlock, startOffset, endBlock, endOffset) {
	return {
		anchor: { block: startBlock, offset: startOffset },
		focus: { block: endBlock, offset: endOffset },
		collapsed: false
	};
}

function trailing() {
	const p = el('p', el('br'));
	p.setAttribute('data-nde-trailing', '');
	return p;
}

check('topLevelBlockOf walks up to the direct child and refuses outsiders', () => {
	const li = el('li', 'x');
	const list = el('ul', li);
	const surface = el('div', list);
	if (topLevelBlockOf(surface, li) !== list) return 'a nested item did not resolve to its list';
	if (topLevelBlockOf(surface, list) !== list) return 'a direct child did not resolve to itself';
	if (topLevelBlockOf(surface, el('p', 'stray')) !== null) return 'a detached element resolved';
	if (topLevelBlockOf(surface, surface) !== null) return 'the surface resolved to itself';
	return null;
});

check('getTopLevelBlocks drops only the trailing landing paragraph', () => {
	const a = el('p', 'a');
	const b = el('p', 'b');
	const last = trailing();
	const surface = el('div', a, b, last);
	const blocks = getTopLevelBlocks(surface);
	if (blocks.length !== 2) return 'expected 2 blocks, got ' + blocks.length;
	if (blocks[0] !== a || blocks[1] !== b) return 'the wrong children survived';
	const mid = el('p', el('br'));
	mid.setAttribute('data-nde-trailing', '');
	const mixed = el('div', mid, el('p', 'after'));
	if (getTopLevelBlocks(mixed).length !== 2) return 'a non-trailing marker paragraph was dropped';
	return null;
});

check('detectSelectionExtent: no saved selection is none', () => {
	if (detectSelectionExtent(el('div'), null).kind !== 'none') return 'null was not none';
	return null;
});

check('detectSelectionExtent: empty caret sits on an empty paragraph', () => {
	const p = el('p', el('br'));
	const surface = el('div', p, trailing());
	const extent = detectSelectionExtent(surface, caret(0));
	if (extent.kind !== 'empty-caret') return 'kind was ' + extent.kind;
	if (extent.blockEl !== p || extent.topBlock !== p) return 'wrong block identity';
	if (extent.blockKind !== 'p') return 'blockKind was ' + extent.blockKind;
	const typed = el('p', 'text');
	const typedSurface = el('div', typed);
	if (detectSelectionExtent(typedSurface, caret(0)).kind !== 'block-caret') return 'a typed paragraph read as empty';
	return null;
});

check('detectSelectionExtent: non-empty paragraph caret', () => {
	const p = el('p', 'hello');
	const surface = el('div', p);
	const extent = detectSelectionExtent(surface, caret(0, 3));
	if (extent.kind !== 'block-caret') return 'kind was ' + extent.kind;
	if (extent.blockKind !== 'p') return 'blockKind was ' + extent.blockKind;
	if (extent.canIndent || extent.canOutdent) return 'a paragraph reported list flags';
	return null;
});

check('detectSelectionExtent: heading caret reports its level', () => {
	const surface = el('div', el('h2', 'Title'), el('h5', 'Deep'));
	const h2 = detectSelectionExtent(surface, caret(0));
	if (h2.kind !== 'block-caret' || h2.blockKind !== 'h2') return 'h2 read as ' + h2.kind + '/' + h2.blockKind;
	const h5 = detectSelectionExtent(surface, caret(1));
	if (h5.blockKind !== 'h5') return 'h5 read as ' + h5.blockKind;
	return null;
});

check('detectSelectionExtent: list item caret carries indent flags', () => {
	const list = el('ul', el('li', 'one'), el('li', 'two'));
	const ordered = el('ol', el('li', 'first'));
	const surface = el('div', list, ordered);
	const first = detectSelectionExtent(surface, caret(0));
	if (first.kind !== 'block-caret' || first.blockKind !== 'ul') return 'read as ' + first.kind + '/' + first.blockKind;
	if (first.canIndent) return 'the first item claimed it could indent';
	if (first.canOutdent) return 'a top-level item claimed it could outdent';
	if (first.topBlock !== list) return 'topBlock is not the list';
	const second = detectSelectionExtent(surface, caret(1));
	if (!second.canIndent) return 'the second item should be indented under the first';
	if (second.canOutdent) return 'a top-level item claimed it could outdent';
	const nested = el('ul', el('li', 'outer', el('ul', el('li', 'inner'))));
	const childItem = detectSelectionExtent(el('div', nested), caret(1));
	if (!childItem.canOutdent) return 'a nested item claimed it could not outdent';
	const olItem = detectSelectionExtent(surface, caret(2));
	if (olItem.blockKind !== 'ol') return 'an ordered item read as ' + olItem.blockKind;
	return null;
});

check('detectSelectionExtent: partial inline selection stays inside the block', () => {
	const p = el('p', 'hello world');
	const surface = el('div', p);
	const extent = detectSelectionExtent(surface, span(0, 1, 0, 5));
	if (extent.kind !== 'inline-partial') return 'kind was ' + extent.kind;
	if (extent.blockEl !== p || extent.topBlock !== p) return 'wrong block identity';
	if (extent.blockKind !== 'p') return 'blockKind was ' + extent.blockKind;
	return null;
});

check('detectSelectionExtent: whole paragraph and whole heading are whole-block', () => {
	const p = el('p', 'hello');
	const h1 = el('h1', 'Title');
	const surface = el('div', p, h1);
	const wholeP = detectSelectionExtent(surface, span(0, 0, 0, 5));
	if (wholeP.kind !== 'whole-block') return 'paragraph kind was ' + wholeP.kind;
	if (wholeP.bandTarget !== p || wholeP.isWholeList) return 'the paragraph banded on the wrong target';
	const wholeH = detectSelectionExtent(surface, span(1, 0, 1, 5));
	if (wholeH.kind !== 'whole-block' || wholeH.blockKind !== 'h1') return 'heading read as ' + wholeH.kind + '/' + wholeH.blockKind;
	if (wholeH.bandTarget !== h1) return 'the heading banded on the wrong target';
	const tooShort = detectSelectionExtent(surface, span(0, 0, 0, 4));
	if (tooShort.kind !== 'inline-partial') return 'a short selection read as ' + tooShort.kind;
	return null;
});

check('detectSelectionExtent: whole multi-item list bands on the list', () => {
	const list = el('ul', el('li', 'one'), el('li', 'two'));
	const surface = el('div', list);
	const extent = detectSelectionExtent(surface, span(0, 0, 1, 3));
	if (extent.kind !== 'whole-block') return 'kind was ' + extent.kind;
	if (extent.topBlock !== list) return 'topBlock is not the list';
	if (extent.bandTarget !== list) return 'the band did not cover the whole list';
	if (!extent.isWholeList) return 'isWholeList was false';
	return null;
});

check('detectSelectionExtent: a and whole single-item list bands on its list', () => {
	const only = el('li', 'solo');
	const list = el('ul', only);
	const surface = el('div', list);
	const extent = detectSelectionExtent(surface, span(0, 0, 0, 4));
	if (extent.kind !== 'whole-block') return 'kind was ' + extent.kind;
	if (extent.bandTarget !== list) return 'a single-item list should band on the list, not the item';
	if (!extent.isWholeList) return 'isWholeList was false';
	return null;
});

check('detectSelectionExtent: whole blockquote bands on the quote', () => {
	const quote = el('blockquote', el('p', 'one'), el('p', 'two'));
	const surface = el('div', quote);
	const extent = detectSelectionExtent(surface, span(0, 0, 1, 3));
	if (extent.kind !== 'whole-block') return 'kind was ' + extent.kind;
	if (extent.topBlock !== quote || extent.bandTarget !== quote) return 'the band did not cover the quote';
	if (extent.blockKind !== 'blockquote') return 'blockKind was ' + extent.blockKind;
	return null;
});

check('detectSelectionExtent: partial multi-item list is multi-block', () => {
	const list = el('ul', el('li', 'one'), el('li', 'two'));
	const surface = el('div', list);
	const extent = detectSelectionExtent(surface, span(0, 1, 1, 2));
	if (extent.kind !== 'multi-block') return 'kind was ' + extent.kind;
	if (extent.blockEl !== list.children[0]) return 'the start block is wrong';
	if (extent.topBlock !== list) return 'topBlock is not the list';
	return null;
});

check('detectSelectionExtent: a cross-block selection is multi-block', () => {
	const a = el('p', 'alpha');
	const b = el('p', 'beta');
	const surface = el('div', a, b);
	const extent = detectSelectionExtent(surface, span(0, 0, 1, 1));
	if (extent.kind !== 'multi-block') return 'kind was ' + extent.kind;
	if (extent.blockEl !== a || extent.topBlock !== a) return 'the start block is wrong';
	return null;
});

// ── block reorder ───────────────────────────────────────────────────────────

function order(surface) {
	return getTopLevelBlocks(surface).map(block => block.textContent).join(',');
}

check('moveTopBlock moves down and leaves the trailing paragraph last', () => {
	const a = el('p', 'a');
	const b = el('p', 'b');
	const c = el('p', 'c');
	const last = trailing();
	const surface = el('div', a, b, c, last);
	const res = moveTopBlock(surface, a, 2);
	if (!res.changed) return 'expected changed';
	if (order(surface) !== 'b,a,c') return 'order was ' + order(surface);
	const toEnd = moveTopBlock(surface, a, 3);
	if (!toEnd.changed) return 'move to the end reported no change';
	if (order(surface) !== 'b,c,a') return 'order was ' + order(surface);
	if (surface.children[surface.children.length - 1] !== last) return 'the trailing paragraph is no longer last';
	return null;
});

check('moveTopBlock moves up to index 0', () => {
	const a = el('p', 'a');
	const b = el('p', 'b');
	const c = el('p', 'c');
	const surface = el('div', a, b, c);
	const res = moveTopBlock(surface, c, 0);
	if (!res.changed) return 'expected changed';
	if (order(surface) !== 'c,a,b') return 'order was ' + order(surface);
	if (surface.children[0] !== c) return 'the moved block is not first';
	return null;
});

check('moveTopBlock treats both edges of its own slot as a no-op', () => {
	const a = el('p', 'a');
	const b = el('p', 'b');
	const c = el('p', 'c');
	const surface = el('div', a, b, c);
	if (moveTopBlock(surface, b, 1).changed) return 'the leading edge moved the block';
	if (moveTopBlock(surface, b, 2).changed) return 'the trailing edge moved the block';
	if (order(surface) !== 'a,b,c') return 'the order changed: ' + order(surface);
	if (moveTopBlock(surface, el('p', 'stray'), 0).changed) return 'a detached block moved';
	return null;
});

// ── code language ───────────────────────────────────────────────────────────

check('setCodeLanguage sets data-lang on the inner code element', () => {
	const code = el('code');
	const pre = el('pre', code);
	const res = setCodeLanguage(pre, 'python');
	if (!res.changed || res.lang !== 'python') return 'returned ' + JSON.stringify(res);
	if (code.getAttribute('data-lang') !== 'python') return 'data-lang was ' + code.getAttribute('data-lang');
	if (pre.getAttribute('data-lang') !== null) return 'the pre was tagged instead of the code';
	if (setCodeLanguage(pre, 'python').changed) return 'setting the same language reported a change';
	return null;
});

check('setCodeLanguage falls back to the pre and strips unsafe characters', () => {
	const pre = el('pre');
	const res = setCodeLanguage(pre, ' C++<script>"');
	if (res.lang !== 'C++script') return 'sanitized to ' + JSON.stringify(res.lang);
	if (pre.getAttribute('data-lang') !== 'C++script') return 'the sanitized value did not land';
	const spaced = el('pre', el('code'));
	if (setCodeLanguage(spaced, ' js ').lang !== 'js') return 'whitespace survived';
	return null;
});

check('domToMarkdown reads a fence language from the inner code element', () => {
	const code = el('code', 'const answer = 42;');
	code.setAttribute('data-lang', 'js');
	const pre = el('pre', code);
	const out = domToMarkdown(el('div', pre));
	if (!out.startsWith('```js\n')) return 'the inner code language was lost: ' + JSON.stringify(out);
	return null;
});

check('setCodeLanguage clears data-lang and language-* classes', () => {
	const code = el('code');
	code.setAttribute('data-lang', 'js');
	code.setAttribute('class', 'language-js extra');
	const pre = el('pre', code);
	const res = setCodeLanguage(pre, '');
	if (!res.changed || res.lang !== '') return 'returned ' + JSON.stringify(res);
	if (code.hasAttribute('data-lang')) return 'data-lang survived';
	if (code.getAttribute('class') !== 'extra') return 'class was ' + code.getAttribute('class');
	const bare = el('pre', el('code'));
	bare.children[0].setAttribute('class', 'language-md');
	setCodeLanguage(bare, '');
	if (bare.children[0].hasAttribute('class')) return 'an emptied class attribute survived';
	if (setCodeLanguage(bare, '').changed) return 'a second clear reported a change';
	return null;
});

// ── multi-block transforms ──────────────────────────────────────────────────

check('detectSelectionExtent: a cross-block selection names its top-level blocks', () => {
	const h = el('h2', 'Title');
	const a = el('p', 'alpha');
	const surface = el('div', h, a);
	const extent = detectSelectionExtent(surface, span(0, 0, 1, 2));
	if (extent.kind !== 'multi-block') return 'kind was ' + extent.kind;
	if (!extent.topBlocks || extent.topBlocks.length !== 2) return 'topBlocks was ' + JSON.stringify(extent.topBlocks && extent.topBlocks.length);
	if (extent.topBlocks[0] !== h || extent.topBlocks[1] !== a) return 'topBlocks is out of document order';
	if (extent.blocks.length !== 2 || extent.blocks[1] !== a) return 'blocks did not cover the span';
	const list = el('ul', el('li', 'one'), el('li', 'two'));
	const listExtent = detectSelectionExtent(el('div', list), span(0, 1, 1, 2));
	if (listExtent.topBlocks.length !== 1 || listExtent.topBlocks[0] !== list) return 'two items of one list named the list twice';
	return null;
});

check('transformMultipleBlocks: paragraphs become one list with inline marks intact', () => {
	const a = el('p', 'one ', el('strong', 'bold'));
	const b = el('p', el('em', 'two'));
	const c = el('p', 'three');
	const d = el('p', 'four');
	const last = trailing();
	const surface = el('div', a, b, c, d, last);
	const res = transformMultipleBlocks(surface, [a, b, c, d], 'ul', fakeDoc);
	if (!res.changed) return 'reported no change';
	const list = res.selectEl;
	if (!list || list.tagName !== 'UL') return 'selectEl is not a UL';
	if (list.parentNode !== surface) return 'the list was not inserted into the surface';
	if (surface.children.length !== 2) return 'expected the list plus the landing paragraph, got ' + surface.children.length;
	if (surface.children[0] !== list) return 'the list did not take the first block\'s place';
	if (list.children.length !== 4) return 'expected 4 items, got ' + list.children.length;
	const first = list.children[0];
	if (first.tagName !== 'LI') return 'an item was ' + first.tagName;
	if (first.children[0].tagName !== 'STRONG' || first.children[0].textContent !== 'bold') return 'the bold inline element was lost';
	if (first.textContent !== 'one bold') return 'item 1 text was ' + JSON.stringify(first.textContent);
	if (list.children[1].children[0].tagName !== 'EM') return 'the italic inline element was lost';
	for (const dead of [a, b, c, d]) if (dead.parentNode) return 'a source paragraph survived';
	return null;
});

check('transformMultipleBlocks: numbered list and blockquote keep one child per leaf', () => {
	const ps = ['one', 'two', 'three', 'four'].map(text => el('p', text));
	const last = trailing();
	const surface = el('div', ...ps, last);
	const olRes = transformMultipleBlocks(surface, ps, 'ol', fakeDoc);
	if (!olRes.changed || olRes.selectEl.tagName !== 'OL') return 'the ordered list was not built';
	if (olRes.selectEl.children.length !== 4) return 'expected 4 ordered items, got ' + olRes.selectEl.children.length;

	const quotePs = ['x', 'y', 'z', 'w'].map(text => el('p', text));
	const quoteSurface = el('div', ...quotePs, trailing());
	const bqRes = transformMultipleBlocks(quoteSurface, quotePs, 'blockquote', fakeDoc);
	if (!bqRes.changed) return 'the blockquote reported no change';
	const bq = bqRes.selectEl;
	if (!bq || bq.tagName !== 'BLOCKQUOTE') return 'selectEl is not a blockquote';
	if (bq.children.length !== 4) return 'expected 4 paragraphs in the quote, got ' + bq.children.length;
	for (const child of bq.children) if (child.tagName !== 'P') return 'a quote child was ' + child.tagName;
	if (bq.textContent !== 'xyzw') return 'quote text was ' + JSON.stringify(bq.textContent);
	return null;
});

check('transformMultipleBlocks: heading, list and quote unwrap into paragraphs', () => {
	const h = el('h2', 'Title');
	const list = el('ul', el('li', 'one'), el('li', 'two'));
	const quote = el('blockquote', el('p', 'quoted'));
	const last = trailing();
	const surface = el('div', h, list, quote, last);
	const res = transformMultipleBlocks(surface, [h, list, quote], 'p', fakeDoc);
	if (!res.changed) return 'reported no change';
	const made = surface.children.filter(child => child.tagName === 'P' && !child.hasAttribute('data-nde-trailing'));
	if (made.length !== 4) return 'expected 4 paragraphs, got ' + made.length;
	const texts = made.map(p => p.textContent).join('|');
	if (texts !== 'Title|one|two|quoted') return 'paragraph order was ' + texts;
	if (res.selectRange.firstEl !== made[0] || res.selectRange.lastEl !== made[3]) return 'selectRange does not cover the new paragraphs';
	for (const dead of [h, list, quote]) if (dead.parentNode) return 'a source block survived';
	if (surface.children[surface.children.length - 1] !== last) return 'the landing paragraph was displaced';
	return null;
});

check('transformMultipleBlocks: non-prose blocks are dropped, an empty span changes nothing', () => {
	const hr = el('hr');
	const pre = el('pre', el('code', 'x = 1'));
	const p = el('p', 'kept');
	const surface = el('div', hr, pre, p);
	const res = transformMultipleBlocks(surface, [hr, pre, p], 'ul', fakeDoc);
	if (!res.changed) return 'reported no change';
	if (res.selectEl.children.length !== 1) return 'expected one item for the one prose leaf, got ' + res.selectEl.children.length;
	if (res.selectEl.textContent !== 'kept') return 'item text was ' + JSON.stringify(res.selectEl.textContent);
	const untouched = el('div');
	if (transformMultipleBlocks(untouched, [], 'ul', fakeDoc).changed) return 'an empty span reported a change';
	return null;
});

// ── pasted HTML sanitising ──────────────────────────────────────────────────
//
// The web clipboard is a different dialect: emphasis rides in `style` attributes
// and the whole payload can sit inside a document wrapper that *claims* bold. What
// comes out has to be the same semantic HTML the editor stores, because that is the
// only thing domToRuns can read.

function styled(tagName, style, ...children) {
	const node = el(tagName, ...children);
	if (style) node.setAttribute('style', style);
	return node;
}

function link(href, ...children) {
	const node = el('a', ...children);
	node.setAttribute('href', href);
	return node;
}

check('sanitize: semantic inline marks survive as Markdown', () => {
	const body = el('body', el('p',
		el('strong', 'bold'), ', ',
		el('em', 'it'), ', ',
		el('del', 'gone'), ', ',
		el('code', 'x = 1'), ', ',
		link('docs/a.md', 'doc')
	));
	const md = sanitizePastedHtmlToMarkdown(body);
	const want = '**bold**, *it*, ~~gone~~, `x = 1`, [doc](docs/a.md)';
	if (md !== want) return `expected ${JSON.stringify(want)}, got ${JSON.stringify(md)}`;
	return null;
});

check('sanitize: headings, nested lists, blockquotes and fenced code survive', () => {
	const body = el('body',
		el('h2', 'Title'),
		el('ul', el('li', 'one'), el('li', 'two', el('ul', el('li', 'nested')))),
		el('blockquote', el('p', 'quoted')),
		el('pre', el('code', 'const a = 1;'))
	);
	const md = sanitizePastedHtmlToMarkdown(body);
	const want = '## Title\n\n- one\n- two\n  - nested\n\n> quoted\n\n```\nconst a = 1;\n```';
	if (md !== want) return `expected ${JSON.stringify(want)}, got ${JSON.stringify(md)}`;
	return null;
});

check('sanitize: script, style and javascript: links are removed', () => {
	const body = el('body',
		el('p', 'keep'),
		el('script', 'evil()'),
		el('style', 'p { color: red }'),
		el('p', link('javascript:alert(1)', 'click'), ' ', link('vbscript:run', 'vb'))
	);
	const md = sanitizePastedHtmlToMarkdown(body);
	const want = 'keep\n\nclick vb';
	if (md !== want) return `expected ${JSON.stringify(want)}, got ${JSON.stringify(md)}`;
	if (body.querySelector('script') || body.querySelector('style')) return 'a dropped element survived';
	return null;
});

check('sanitize: the Google Docs document wrapper does not bold the document', () => {
	const wrapper = el('b', el('p', styled('span', 'font-weight: 400', 'plain')));
	wrapper.setAttribute('id', 'docs-internal-guid-1234');
	wrapper.setAttribute('style', 'font-weight:normal');
	const md = sanitizePastedHtmlToMarkdown(el('body', wrapper));
	if (md !== 'plain') return `wrapper leaked weight into the text: ${JSON.stringify(md)}`;
	return null;
});

check('sanitize: inline style emphasis is promoted to real marks', () => {
	const body = el('body', el('p',
		styled('span', 'font-weight:700', 'bold'), ' ',
		styled('span', 'font-weight: 600', 'semi'), ' ',
		styled('span', 'font-style: italic', 'it'), ' ',
		styled('span', 'text-decoration: line-through', 'gone'), ' ',
		styled('span', 'font-weight:400', 'plain')
	));
	const md = sanitizePastedHtmlToMarkdown(body);
	const want = '**bold** **semi** *it* ~~gone~~ plain';
	if (md !== want) return `expected ${JSON.stringify(want)}, got ${JSON.stringify(md)}`;
	return null;
});

check('sanitize: a promoted span keeps its nested structure', () => {
	const body = el('body', el('p',
		styled('span', 'font-weight:bold', styled('span', 'font-style:italic', 'both'))
	));
	const md = sanitizePastedHtmlToMarkdown(body);
	if (md !== '***both***') return `combined marks collapsed to ${JSON.stringify(md)}`;
	return null;
});

// ── report ─────────────────────────────────────────────────────────────────

let failed = 0;
for (const result of results) {
	if (!result.ok) {
		failed += 1;
		console.error('FAIL  ' + result.name + '\n      ' + result.detail);
	}
}
console.log(`${results.length - failed}/${results.length} checks passed`);
if (failed) process.exitCode = 1;
