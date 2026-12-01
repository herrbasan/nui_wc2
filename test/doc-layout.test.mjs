// MD-Blocks layout policy + source context — Node test (slice 5).
//
// The DOM half of NUI/lib/modules/nui-doc-layout.js (baseline normalisation and the
// DOM-driven serializer) needs a real DOM and lives in test/nui-doc-layout.test.html.
// Everything here is DOM-free on purpose: the containment matrix, the path index, raw
// source slicing (CRLF included) and directive formatting are what the editor consults
// before it ever renders.
//
//   node test/doc-layout.test.mjs

import {
	SCOPE,
	BLOCKQUOTE_CHILDREN,
	allowsChild,
	canInsert,
	canTransform,
	commandAllowed,
	commandKind,
	isLayoutKind,
	isContentKind,
	isStructuredDocument,
	mainHasContent,
	createSourceContext,
	formatAttributes,
	serializeDocument,
	normalizeElementHtml,
	normalizeSurfaceHtml
} from '../NUI/lib/modules/nui-doc-layout.js';
import { parseBlocks } from '../NUI/markdown.js';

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
const equal = (a, b) => a === b;

// ── containment policy ──────────────────────────────────────────────────────
check('root, main and section accept content, sections and columns', () => {
	for (const scope of [SCOPE.ROOT, SCOPE.MAIN, SCOPE.SECTION]) {
		for (const kind of ['p', 'h1', 'ul', 'pre', 'table', 'block', 'var', 'columns']) {
			if (!allowsChild(scope, kind)) return `${scope} refused ${kind}`;
		}
	}
	if (!allowsChild(SCOPE.MAIN, 'section')) return 'main refused a section';
	if (!allowsChild(SCOPE.ROOT, 'main')) return 'root refused a main';
	if (!allowsChild(SCOPE.ROOT, 'section')) return 'root refused a section';
	return null;
});

check('columns accept cols only — no content, no nested columns, no sections', () => {
	if (!allowsChild(SCOPE.COLUMNS, 'col')) return 'columns refused a col';
	for (const kind of ['p', 'block', 'columns', 'section', 'main', 'var', 'table', 'col']) {
		if (kind === 'col') continue;
		if (allowsChild(SCOPE.COLUMNS, kind)) return `columns accepted ${kind}`;
	}
	return null;
});

check('a col accepts content blocks but no layout containers', () => {
	for (const kind of ['p', 'h1', 'ul', 'pre', 'table', 'block', 'media']) {
		if (!allowsChild(SCOPE.COL, kind)) return `col refused ${kind}`;
	}
	for (const kind of ['columns', 'section', 'main', 'var']) {
		if (allowsChild(SCOPE.COL, kind)) return `col accepted ${kind}`;
	}
	return null;
});

check('an ordinary block accepts Markdown content but no structural directives', () => {
	for (const kind of ['p', 'h1', 'ul', 'table', 'blockquote', 'pre', 'hr']) {
		if (!allowsChild(SCOPE.BLOCK, kind)) return `block refused Markdown content ${kind}`;
	}
	for (const kind of ['block', 'columns', 'section', 'main', 'var']) {
		if (allowsChild(SCOPE.BLOCK, kind)) return `block accepted structural ${kind}`;
	}
	return null;
});

check('a blockquote accepts paragraphs, lists and code only', () => {
	for (const kind of BLOCKQUOTE_CHILDREN) {
		if (!allowsChild(SCOPE.BLOCKQUOTE, kind)) return `blockquote refused ${kind}`;
	}
	for (const kind of ['h1', 'h2', 'table', 'hr', 'block', 'columns', 'section', 'main', 'var', 'media']) {
		if (allowsChild(SCOPE.BLOCKQUOTE, kind)) return `blockquote accepted ${kind}`;
	}
	return null;
});

check('unknown scopes and kinds are denied, never guessed', () => {
	if (allowsChild('nonsense', 'p')) return 'an unknown scope accepted a child';
	if (allowsChild(SCOPE.SECTION, 'nonsense')) return 'an unknown kind was accepted';
	if (canInsert('nonsense', 'p')) return 'insertion into an unknown scope was allowed';
	return null;
});

check('transforms follow containment, and blocks allow Markdown only', () => {
	if (!canTransform(SCOPE.BLOCKQUOTE, 'ul')) return 'blockquote refused a list transform';
	if (!canTransform(SCOPE.SECTION, 'table')) return 'section refused a table transform';
	if (canTransform(SCOPE.BLOCKQUOTE, 'table')) return 'blockquote accepted a table transform';
	if (canTransform(SCOPE.BLOCKQUOTE, 'h1')) return 'blockquote accepted a heading transform';
	if (!canTransform(SCOPE.BLOCK, 'h1')) return 'a block refused a Markdown heading transform';
	if (canTransform(SCOPE.BLOCK, 'columns')) return 'a block accepted nested columns';
	if (canInsert(SCOPE.COLUMNS, 'p')) return 'columns accepted content insertion outside a col';
	return null;
});

check('slash commands are judged by the scope they run in', () => {
	if (!commandAllowed(SCOPE.SECTION, 'table')) return 'table refused in a section';
	if (commandAllowed(SCOPE.BLOCKQUOTE, 'table')) return 'table allowed in a blockquote';
	if (commandAllowed(SCOPE.BLOCKQUOTE, 'h1')) return 'heading allowed in a blockquote';
	if (!commandAllowed(SCOPE.BLOCKQUOTE, 'code')) return 'code refused in a blockquote';
	if (!commandAllowed(SCOPE.BLOCKQUOTE, 'ul')) return 'list refused in a blockquote';
	if (!commandAllowed(SCOPE.BLOCK, 'p')) return 'paragraph command refused inside a Markdown block';
	if (commandAllowed(SCOPE.BLOCK, 'columns')) return 'nested columns allowed inside a Markdown block';
	if (!commandAllowed(SCOPE.SECTION, 'strong')) return 'an inline command was blocked by layout policy';
	if (commandKind('code') !== 'pre') return 'code should map to pre';
	if (commandKind('strong') !== null) return 'strong is not a layout command';
	return null;
});

// ── source context ──────────────────────────────────────────────────────────
const NL = '\r\n';
const SOURCE = [
	'---',
	'title: Demo',
	'---',
	'',
	'Intro',
	'',
	'<!-- mb:block id=b1 data:extra="a b" -->',
	'Body',
	'<!-- mb:/block -->',
	'',
	'---',
	'',
	'<!-- mb:section preset=band -->',
	'<!-- mb:columns weights=[2,1] -->',
	'<!-- mb:col -->',
	'Left',
	'<!-- mb:/col -->',
	'<!-- mb:col -->',
	'Right',
	'<!-- mb:/columns -->',
	'',
	'<!-- mb:var name=count value=2 -->',
	''
].join(NL);

const context = createSourceContext(SOURCE);

check('the context resolves every grammar path to its canonical node', () => {
	const expected = {
		'm0': 'main',
		'm0/s0': 'section',
		'm0/s0/n0': 'md',
		'm0/s0/n1': 'block',
		'm0/s1': 'section',
		'm0/s1/n0': 'columns',
		'm0/s1/n0/col0': 'col',
		'm0/s1/n0/col0/n0': 'md',
		'm0/s1/n0/col1': 'col',
		'm0/s1/n0/col1/n0': 'md',
		'm0/s1/n1': 'var'
	};
	for (const [path, type] of Object.entries(expected)) {
		const node = context.resolve(path);
		if (!node) return `${path} did not resolve`;
		if (node.type !== type) return `${path} resolved to ${node.type}, expected ${type}`;
	}
	if (context.resolve('m0/s9')) return 'an unknown path resolved';
	return null;
});

check('raw slices are exact and keep CRLF', () => {
	const block = context.sourceFor('m0/s0/n1');
	if (!block) return 'the block slice is missing';
	const expected = '<!-- mb:block id=b1 data:extra="a b" -->\r\nBody\r\n<!-- mb:/block -->';
	if (block.raw !== expected) return `raw mismatch: ${JSON.stringify(block.raw)}`;
	if (block.line !== 7 || block.endLine !== 9) return `extent mismatch: ${block.line}-${block.endLine}`;
	const prose = context.sourceFor('m0/s0/n0');
	if (prose.raw !== 'Intro') return `prose raw mismatch: ${JSON.stringify(prose.raw)}`;
	return null;
});

check('the frontmatter prefix is byte-exact with CRLF', () => {
	const expected = '---\r\ntitle: Demo\r\n---\r\n';
	if (context.frontmatterPrefix() !== expected) return `prefix mismatch: ${JSON.stringify(context.frontmatterPrefix())}`;
	if (context.bodyStartLine !== 4) return `body start ${context.bodyStartLine}, expected 4`;
	return null;
});

check('a section slice excludes frontmatter and the leading separator', () => {
	const first = context.sourceFor('m0/s0');
	if (first.raw.startsWith('---')) return 'the first section kept the frontmatter or its separator';
	if (!first.raw.startsWith('Intro')) return `the first section starts with ${JSON.stringify(first.raw.slice(0, 20))}`;
	if (first.raw.includes('title: Demo')) return 'frontmatter leaked into the section';
	const second = context.sourceFor('m0/s1');
	if (second.raw.startsWith('---')) return 'the second section kept the section separator';
	if (!second.raw.startsWith('<!-- mb:section preset=band -->')) return 'the second section lost its directive';
	return null;
});

check('a first section slice never duplicates its main marker', () => {
	const source = '<!-- mb:main id=demo -->\n<!-- mb:section preset=band -->\nBody\n';
	const scoped = createSourceContext(source);
	const section = scoped.sourceFor('m0/s0');
	if (section.raw.includes('mb:main')) return 'the section retained the main directive';
	if (!section.raw.startsWith('<!-- mb:section preset=band -->')) return 'the section directive was removed too';
	return null;
});

check('a column slice excludes the next marker and the /columns close', () => {
	const first = context.sourceFor('m0/s1/n0/col0');
	if (first.raw !== '<!-- mb:col -->\r\nLeft') return `col 0 mismatch: ${JSON.stringify(first.raw)}`;
	const second = context.sourceFor('m0/s1/n0/col1');
	if (second.raw !== '<!-- mb:col -->\r\nRight') return `col 1 mismatch: ${JSON.stringify(second.raw)}`;
	return null;
});

check('main source starts after frontmatter but keeps the body separators', () => {
	const main = context.sourceFor('m0');
	if (main.raw.startsWith('---')) return 'the main slice began with frontmatter or a separator';
	if (!main.raw.startsWith('Intro')) return 'the main slice did not begin at the body';
	if (!main.raw.includes('\r\n---\r\n')) return 'the section separator inside the main was lost';
	return null;
});

check('directive presence is detected from the source, not guessed', () => {
	if (!context.hasDirective('m0/s1', 'section')) return 'the mb:section marker was not found';
	if (context.hasDirective('m0/s0', 'section')) return 'a section without a marker reported one';
	return null;
});

check('the context is deterministic for identical input', () => {
	const again = createSourceContext(SOURCE);
	for (const path of context.paths.keys()) {
		const a = context.sourceFor(path);
		const b = again.sourceFor(path);
		if (JSON.stringify(a) !== JSON.stringify(b)) return `slice for ${path} is not deterministic`;
	}
	return null;
});

check('an LF document slices without inventing CRLF', () => {
	const lf = createSourceContext(['# Title', '', 'Body', ''].join('\n'));
	if (lf.eol !== '\n') return 'EOL detection failed';
	const prose = lf.sourceFor('m0/s0/n0');
	// Blank lines do not split an md run; the title and the body are one node.
	if (prose.raw !== '# Title\n\nBody') return `unexpected raw ${JSON.stringify(prose.raw)}`;
	if (prose.raw.includes('\r')) return 'CRLF leaked into an LF document';
	return null;
});

check('a column closed implicitly ends before the next marker', () => {
	const source = [
		'<!-- mb:columns weights=[1,1] -->',
		'<!-- mb:col -->',
		'A',
		'<!-- mb:col -->',
		'B',
		'<!-- mb:/columns -->',
		''
	].join('\n');
	const implicit = createSourceContext(source);
	const first = implicit.sourceFor('m0/s0/n0/col0');
	if (first.raw !== '<!-- mb:col -->\nA') return `implicit col 0 mismatch: ${JSON.stringify(first.raw)}`;
	const second = implicit.sourceFor('m0/s0/n0/col1');
	if (second.raw !== '<!-- mb:col -->\nB') return `implicit col 1 mismatch: ${JSON.stringify(second.raw)}`;
	return null;
});

check('kind classification distinguishes layout from content', () => {
	for (const kind of ['main', 'section', 'columns', 'col', 'block', 'var']) {
		if (!isLayoutKind(kind)) return `${kind} is not a layout kind`;
		if (isContentKind(kind)) return `${kind} was also classified as content`;
	}
	for (const kind of ['p', 'h1', 'ul', 'pre', 'table']) {
		if (!isContentKind(kind)) return `${kind} is not a content kind`;
	}
	return null;
});

check('a chrome-only main still counts as content', () => {
	const doc = parseBlocks('<!-- mb:main -->\n<!-- mb:block repeat=header -->\nH\n<!-- mb:/block -->\n');
	if (!mainHasContent(doc.mains[0])) return 'a main holding only chrome was called empty';
	return null;
});

// ── structure detection ─────────────────────────────────────────────────────
check('plain prose is unstructured; layout makes it structured', () => {
	if (isStructuredDocument(context.doc) !== true) return 'the fixture was not recognised as structured';
	return null;
});

check('a plain document stays unstructured', () => {
	if (isStructuredDocument(parseBlocks('Just prose.\n\nMore prose.\n'))) return 'plain prose was called structured';
	if (!isStructuredDocument(parseBlocks('<!-- mb:columns weights=[1,1] -->\n<!-- mb:col -->\nA\n<!-- mb:col -->\nB\n<!-- mb:/columns -->'))) return 'columns were not called structured';
	return null;
});

// ── directive formatting ────────────────────────────────────────────────────
check('attribute formatting keeps unknown keys and canonical quoting', () => {
	const text = formatAttributes({ id: 'b1', 'data:extra': 'a b', repeat: 'header', weights: [2, 1], focal: { x: 0.5, y: 0.5 } });
	const expected = ' id=b1 data:extra="a b" repeat=header weights=[2,1] focal={"x":0.5,"y":0.5}';
	if (text !== expected) return text;
	return null;
});

check('empty attributes format to nothing', () => {
	if (formatAttributes({}) !== '') return 'an empty object produced text';
	if (formatAttributes({ a: undefined, b: null }) !== '') return 'undefined/null were emitted';
	return null;
});

// ── DOM-free guards ─────────────────────────────────────────────────────────
check('normalisation guards absent nodes', () => {
	if (normalizeElementHtml(null) !== '') return 'null element did not normalise to empty';
	if (normalizeSurfaceHtml(null) !== '') return 'null surface did not normalise to empty';
	return null;
});

check('serializeDocument refuses to run without a surface', () => {
	let threw = false;
	try { serializeDocument(null, context); } catch (err) { threw = err instanceof TypeError; }
	if (!threw) return 'serializeDocument accepted a missing surface';
	return null;
});

// ── report ──────────────────────────────────────────────────────────────────
const failed = results.filter(r => !r.ok);
for (const r of results) {
	const line = (r.ok ? '  ok   ' : '  FAIL ') + r.name + (r.detail ? '  — ' + r.detail : '');
	console.log(line);
}
console.log('');
console.log(failed.length
	? `${failed.length} of ${results.length} checks FAILED`
	: `all ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
