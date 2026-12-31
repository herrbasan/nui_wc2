// The Playground's Canvas Studio samples â€” plain Node, zero deps.
//
// The "Degraded Deck" sample exists so the diagnostic notice is REACHABLE in the
// demo. A demo that silently stops demonstrating its own fix is a demo that rots
// unnoticed, so the sample's content is asserted here rather than trusted.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from '../parser/md-blocks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
function check(name, fn) {
	fn();
	passed += 1;
	console.log(`  PASS  ${name}`);
}

const pageInit = fs.readFileSync(path.join(root, 'Playground/js/page-init.js'), 'utf8');
const pageHtml = fs.readFileSync(path.join(root, 'Playground/pages/experiments/canvas-studio.html'), 'utf8');

// The samples live in the SAMPLES map. Most are template literals; `blank` is a plain
// string. The degraded sample contains no `${}` (unlike the deck samples, which
// interpolate data-URI art), so it can be lifted out verbatim.
function sampleSource(key) {
	const literal = pageInit.indexOf(`\t\t\t${key}: \``);
	if (literal !== -1) {
		const open = literal + `\t\t\t${key}: \``.length;
		// A sample ends at its closing backtick. None of them contain one inside.
		const end = pageInit.indexOf('`', open);
		assert.notEqual(end, -1, `the "${key}" sample is not terminated`);
		return pageInit.slice(open, end);
	}
	const quoted = pageInit.indexOf(`\t\t\t${key}: '`);
	if (quoted !== -1) {
		const open = quoted + `\t\t\t${key}: '`.length;
		const end = pageInit.indexOf("'", open);
		assert.notEqual(end, -1, `the "${key}" sample is not terminated`);
		return pageInit.slice(open, end);
	}
	assert.fail(`the "${key}" sample is missing from page-init.js`);
}

check('the sample dropdown offers the degraded deck', () => {
	assert.ok(
		pageHtml.includes('<option value="degraded">'),
		'the sample dropdown has no "degraded" option â€” the diagnostic is unreachable in the demo'
	);
});

check('the degraded sample loads without error and reports what it could not carry', () => {
	const source = sampleSource('degraded');
	const doc = parse(source);
	const errors = (doc.diagnostics || []).filter(d => d.severity === 'error');
	assert.ok(errors.length > 0, 'the degraded sample produced no parser diagnostics â€” it does not demonstrate the notice');
	assert.match(errors[0].message, /columns/i, 'the first diagnostic does not name the columns problem');
	assert.ok(errors[0].line > 0, 'the first diagnostic has no line number');
});

check('the degraded sample still yields boxes to render', () => {
	const source = sampleSource('degraded');
	const doc = parse(source);
	// The tree is doc -> mains[] -> sections[] -> children[].
	const children = doc.mains.flatMap(m => m.sections.flatMap(s => s.children || []));
	const blocks = children.filter(node => node.type === 'block');
	assert.ok(blocks.length >= 2, `the degraded sample produced ${blocks.length} blocks, expected at least 2`);
});

check('the clean samples stay clean â€” a demo must not cry wolf', () => {
	for (const key of ['deck', 'a4', 'blank']) {
		const source = sampleSource(key);
		const doc = parse(source);
		const errors = (doc.diagnostics || []).filter(d => d.severity === 'error');
		assert.equal(errors.length, 0, `the "${key}" sample reported ${errors.length} errors: ${errors.map(e => e.message).join('; ')}`);
	}
});

console.log(`\ncanvas-studio samples: ${passed} checks passed`);
