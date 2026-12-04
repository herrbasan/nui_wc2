// MD-Blocks capability registry conformance test — plain Node, zero deps.
// Verifies registry invariants and proves every preset used in the full-featured
// demo corpus is declared in NUI/md-blocks-registry.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
	REGISTRY_VERSION,
	TIERS,
	PRESETS,
	KNOWN_PRESET_FAMILIES,
	presetsFor,
	describePreset,
	isKnownPresetFamily
} from '../NUI/md-blocks-registry.js';
import { parseBlocks, markdownToHtml } from '../NUI/markdown.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
function check(name, fn) {
	fn();
	passed += 1;
	console.log(`  PASS  ${name}`);
}

check('registry version and uniqueness', () => {
	assert.equal(typeof REGISTRY_VERSION, 'string');
	const seen = new Set();
	const validTiers = new Set(Object.values(TIERS));
	for (const entry of PRESETS) {
		assert.ok(entry.value && !seen.has(entry.value), `duplicate or empty preset "${entry.value}"`);
		seen.add(entry.value);
		assert.ok(validTiers.has(entry.tier), `invalid tier "${entry.tier}" on "${entry.value}"`);
		assert.ok(Array.isArray(entry.appliesTo) && entry.appliesTo.length > 0, `missing appliesTo on "${entry.value}"`);
		assert.ok(entry.targets && entry.targets.web && entry.targets.print && entry.targets.slides, `incomplete targets on "${entry.value}"`);
		assert.ok(KNOWN_PRESET_FAMILIES.has(entry.value.split(':')[0]), `family missing from KNOWN_PRESET_FAMILIES for "${entry.value}"`);
	}
});

check('presetsFor scopes start with Core default and hide deprecated', () => {
	for (const scope of ['section', 'columns', 'col', 'block', 'media']) {
		const list = presetsFor(scope);
		assert.equal(list[0].value, '', `${scope} must start with empty default`);
		assert.equal(list[0].tier, TIERS.CORE);
		assert.ok(list.every((p) => p.tier !== TIERS.DEPRECATED), `${scope} leaked deprecated preset`);
	}
	const withLegacy = presetsFor('section', { includeDeprecated: true });
	assert.ok(withLegacy.some((p) => p.value === 'center'));
});

check('describePreset resolves exact tokens and family fallbacks', () => {
	assert.equal(describePreset('card')?.tier, TIERS.CORE);
	assert.equal(describePreset('cover:banner')?.tier, TIERS.STYLE);
	assert.equal(describePreset('narration:david')?.value, 'narration');
	assert.equal(describePreset('unknown:thing'), null);
	assert.equal(isKnownPresetFamily('card'), true);
	assert.equal(isKnownPresetFamily('nonexistent'), false);
});

check('full-featured md-blocks-demo.md has zero unregistered presets', () => {
	const demoPath = path.join(root, 'Playground', 'pages', 'experiments', 'md-blocks-demo.md');
	const md = fs.readFileSync(demoPath, 'utf8');
	const parsed = parseBlocks(md);
	const found = [];

	function visitNodes(nodes) {
		for (const node of nodes || []) {
			if (node.attrs && node.attrs.preset) {
				found.push({ kind: node.type || 'block', preset: node.attrs.preset });
			}
			if (node.cols) {
				for (const col of node.cols) {
					if (col.attrs && col.attrs.preset) {
						found.push({ kind: 'col', preset: col.attrs.preset });
					}
					visitNodes(col.nodes);
				}
			}
		}
	}

	for (const main of parsed.mains || []) {
		for (const section of main.sections || []) {
			if (section.attrs && section.attrs.preset) {
				found.push({ kind: 'section', preset: section.attrs.preset });
			}
			visitNodes(section.nodes);
		}
	}

	assert.ok(found.length > 20, `expected >20 presets in demo, found ${found.length}`);
	const missing = [];
	for (const item of found) {
		const desc = describePreset(item.preset);
		if (!desc || desc.value !== item.preset.toLowerCase()) {
			missing.push(`${item.kind}: ${item.preset}`);
		}
	}
	assert.deepEqual(missing, [], `unregistered demo presets: ${missing.join(', ')}`);
});

check('additive semantics: role=note|warning and kind=narration speaker= parse and render cleanly', () => {
	const md = [
		'<!-- mb:block id=w1 role=warning -->',
		'Watch out.',
		'<!-- mb:/block -->',
		'',
		'<!-- mb:block id=n1 kind=narration speaker=david name="David" audio="line.mp3" -->',
		'Spoken line.',
		'<!-- mb:/block -->',
		'',
		'<!-- mb:block id=m1 kind=media -->',
		'![Shot](shot.png)',
		'<!-- mb:/block -->',
		''
	].join('\n');
	const res = globalThis.MDBlocks.parse(md);
	assert.deepEqual(res.diagnostics, [], `unexpected diagnostics: ${JSON.stringify(res.diagnostics)}`);
	const html = markdownToHtml(md);
	assert.ok(html.includes('<aside class="nui-blocks-block nui-role-warning" id="w1" data-role="warning" role="note">'));
	assert.ok(html.includes('nui-preset-narration') && html.includes('data-kind="narration"') && html.includes('data-speaker="david"') && html.includes('data-audio="line.mp3"'));
	assert.ok(html.includes('nui-blocks-media'));

	const badRole = globalThis.MDBlocks.parse('<!-- mb:block role=danger -->\nHi\n<!-- mb:/block -->\n');
	assert.ok(badRole.diagnostics.some((d) => d.code === 'role-invalid'));
	const badSpeaker = globalThis.MDBlocks.parse('<!-- mb:block speaker=david -->\nHi\n<!-- mb:/block -->\n');
	assert.ok(badSpeaker.diagnostics.some((d) => d.code === 'speaker-without-narration'));
});

console.log(`\nmd-blocks-registry.test.mjs: ${passed} passed`);
