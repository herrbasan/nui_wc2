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
	isKnownPresetFamily,
	registerPreset,
	unregisterPreset
} from '../NUI/md-blocks-registry.js';
import { parseBlocks, markdownToHtml } from '../NUI/markdown.js';
import { diagnoseDocument } from '../NUI/md-blocks-diagnostics.js';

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

const NATIVE_TARGETS = Object.freeze({ web: 'native', print: 'native', slides: 'native' });
const customEntry = (value = 'cms:callout') => ({
	value,
	label: 'CMS Callout',
	tier: TIERS.STYLE,
	appliesTo: ['block', 'section'],
	targets: NATIVE_TARGETS
});

check('runtime registration updates menus, renderer families, and diagnostics immediately', () => {
	const md = '<!-- mb:block preset=cms:callout -->\nCustom content.\n<!-- mb:/block -->\n';
	const warnings = [];
	const originalWarn = console.warn;
	console.warn = (...args) => warnings.push(args.join(' '));
	try {
		const stored = registerPreset({
			...customEntry(),
			fields: [{
				attribute: 'data:tone',
				label: 'Tone',
				control: 'select',
				options: [{ value: 'calm', label: 'Calm' }]
			}]
		});
		assert.equal(describePreset('CMS:CALLOUT'), stored);
		assert.equal(isKnownPresetFamily('cms'), true);
		assert.ok(presetsFor('block').some((entry) => entry === stored));
		assert.ok(presetsFor('section').some((entry) => entry === stored));
		assert.ok(!presetsFor('media').some((entry) => entry.value === 'cms:callout'));
		assert.ok(Object.isFrozen(stored.fields) && Object.isFrozen(stored.fields[0].options));
		assert.equal(stored.fields[0].attribute, 'data:tone');

		markdownToHtml(md);
		assert.ok(!warnings.some((line) => line.includes('cms:callout')), warnings.join('\n'));
		const report = diagnoseDocument(md);
		assert.ok(!report.items.some((item) => item.code === 'unknown-preset'), JSON.stringify(report.items));
	} finally {
		console.warn = originalWarn;
		if (describePreset('cms:callout')) unregisterPreset('cms:callout');
	}
	assert.equal(isKnownPresetFamily('cms'), false);
});

check('registration rejects invalid descriptors without mutating the registry', () => {
	const base = customEntry('cms:invalid');
	const invalid = [
		null,
		{ ...base, value: 'Not Canonical' },
		{ ...base, label: '' },
		{ ...base, tier: 'theme' },
		{ ...base, appliesTo: ['unknown'] },
		{ ...base, targets: { web: 'native', print: 'native' } },
		{ ...base, fields: [{ attribute: 'tone', label: 'Tone', control: 'text' }] },
		{ ...base, extra: true }
	];
	for (const entry of invalid) assert.throws(() => registerPreset(entry));
	assert.equal(describePreset('cms:invalid'), null);
	assert.equal(isKnownPresetFamily('cms'), false);
});

check('duplicate registration requires override and unregister restores one layer', () => {
	registerPreset(customEntry());
	try {
		assert.throws(() => registerPreset(customEntry()), /already registered/);
		const replacement = registerPreset({ ...customEntry(), label: 'Replacement', override: true });
		assert.equal(describePreset('cms:callout'), replacement);
		assert.equal(unregisterPreset('cms:callout'), replacement);
		assert.equal(describePreset('cms:callout').label, 'CMS Callout');
	} finally {
		if (describePreset('cms:callout')) unregisterPreset('cms:callout');
	}
	assert.equal(describePreset('cms:callout'), null);
	assert.equal(isKnownPresetFamily('cms'), false);
	assert.throws(() => unregisterPreset('cms:callout'), /not registered/);
});

check('overrides restore shipped descriptors and unregister can restrict a built-in', () => {
	const original = describePreset('card');
	const override = registerPreset({ ...original, label: 'CMS Card', override: true });
	assert.equal(describePreset('card'), override);
	assert.equal(unregisterPreset('card'), override);
	assert.equal(describePreset('card'), original);

	const removed = unregisterPreset('card');
	assert.equal(removed, original);
	try {
		assert.equal(describePreset('card'), null);
		assert.ok(!presetsFor('block').some((entry) => entry.value === 'card'));
		assert.equal(describePreset('card:note').value, 'card:note');
	} finally {
		registerPreset(original);
	}
	assert.equal(describePreset('card').label, original.label);
});

check('unregistering a modified preset prevents family fallback until re-registered', () => {
	const original = describePreset('card:note');
	unregisterPreset('card:note');
	try {
		assert.equal(describePreset('card:note'), null);
		assert.equal(describePreset('card:warning').value, 'card:warning');
		const md = '<!-- mb:block preset=card:note -->\nText.\n<!-- mb:/block -->\n';
		assert.ok(diagnoseDocument(md).items.some((item) => item.code === 'unknown-preset'));
	} finally {
		registerPreset(original);
	}
	assert.equal(describePreset('card:note').label, original.label);
	assert.equal(describePreset('narration:david').value, 'narration');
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
