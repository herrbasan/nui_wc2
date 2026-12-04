// MD-Blocks projection & health diagnostics conformance suite — plain Node, zero deps.
// Verifies Web / Print / Slides projection diagnostics on clean core docs,
// the full-featured demo corpus, and pathological inputs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { diagnoseDocument } from '../NUI/md-blocks-diagnostics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
function check(name, fn) {
	fn();
	passed += 1;
	console.log(`  PASS  ${name}`);
}

check('clean core document has zero errors and zero warnings across all 3 profiles', () => {
	const coreDoc = [
		'---',
		'title: Quarterly Brief',
		'---',
		'',
		'<!-- mb:section id=intro -->',
		'# Executive Summary',
		'',
		'See [Details](#details) and [Website](https://example.com).',
		'',
		'<!-- mb:block id=c1 preset=card -->',
		'Key highlight in a framed card.',
		'<!-- mb:/block -->',
		'',
		'<!-- mb:block id=w1 role=warning -->',
		'Budget ceiling applies to Q4.',
		'<!-- mb:/block -->',
		'',
		'---',
		'',
		'<!-- mb:section id=details -->',
		'## Details',
		'',
		'<!-- mb:block id=m1 kind=media -->',
		'![Architecture overview](arch.svg)',
		'',
		'System architecture diagram.',
		'<!-- mb:/block -->',
		''
	].join('\n');

	for (const profile of ['web', 'print', 'slides']) {
		const report = diagnoseDocument(coreDoc, { profile });
		assert.equal(report.summary.errors, 0, `${profile} errors: ${JSON.stringify(report.items)}`);
		assert.equal(report.summary.warnings, 0, `${profile} warnings: ${JSON.stringify(report.items)}`);
	}
});

check('pathological document surfaces missing alt, broken anchor, workspace link on print, deprecated preset, and slide density', () => {
	const denseProse = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
	const badDoc = [
		'<!-- mb:section id=s1 preset=center -->',
		`![ ](missing-alt.png)`,
		'',
		'Check [Broken](#does-not-exist) and [Local](../notes.md).',
		'',
		denseProse,
		''
	].join('\n');

	const printReport = diagnoseDocument(badDoc, { profile: 'print' });
	const printCodes = new Set(printReport.items.map((i) => i.code));
	assert.ok(printCodes.has('deprecated-preset'), 'expected deprecated-preset');
	assert.ok(printCodes.has('missing-alt'), 'expected missing-alt');
	assert.ok(printCodes.has('broken-anchor'), 'expected broken-anchor');
	assert.ok(printCodes.has('workspace-link-export'), 'expected workspace-link-export on print');

	const slidesReport = diagnoseDocument(badDoc, { profile: 'slides' });
	assert.ok(slidesReport.items.some((i) => i.code === 'slide-density'), 'expected slide-density warning on dense section');
});

check('full-featured md-blocks-demo.md reports deterministic projection diagnostics for web, print, and slides', () => {
	const demoPath = path.join(root, 'Playground', 'pages', 'experiments', 'md-blocks-demo.md');
	const md = fs.readFileSync(demoPath, 'utf8');

	const web = diagnoseDocument(md, { profile: 'web' });
	assert.equal(web.summary.errors, 0, `unexpected parse errors in demo: ${JSON.stringify(web.items.filter(i => i.severity === 'error'))}`);

	const print = diagnoseDocument(md, { profile: 'print' });
	assert.ok(print.items.some((i) => i.code === 'projection-fallback' && i.message.includes('player') && i.message.includes('fallback:poster+link')),
		'expected print fallback:poster+link for player');
	assert.ok(print.items.some((i) => i.code === 'projection-fallback' && i.message.includes('narration') && i.message.includes('hidden')),
		'expected print hidden note for narration');

	const slides = diagnoseDocument(md, { profile: 'slides' });
	assert.ok(slides.items.some((i) => i.code === 'slide-density'), 'expected slide-density diagnostics on long demo sections');
});

check('canonical kind=narration uses registry projections without duplicating legacy presets', () => {
	const canonical = '<!-- mb:block kind=narration preset=card -->\nWords.\n<!-- mb:/block -->\n';
	const combined = '<!-- mb:block kind=narration preset=narration:david speaker=david -->\nWords.\n<!-- mb:/block -->\n';
	for (const [profile, behavior] of Object.entries({ web: 'callout', print: 'hidden', slides: 'audio-only' })) {
		for (const [source, token] of [[canonical, 'narration'], [combined, 'narration:david']]) {
			const report = diagnoseDocument(source, { profile });
			const projections = report.items.filter((item) => item.code === 'projection-fallback');
			assert.equal(projections.length, 1, `${profile} projection count: ${JSON.stringify(report.items)}`);
			assert.equal(projections[0].message, `Preset "${token}" on ${profile}: ${behavior}.`);
		}
	}
});

check('unknown profile throws RangeError', () => {
	assert.throws(() => diagnoseDocument('Hello', { profile: 'fax' }), RangeError);
});

console.log(`\nmd-blocks-projection.test.mjs: ${passed} passed`);
