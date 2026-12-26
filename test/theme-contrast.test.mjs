import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const themePath = path.join(root, 'NUI', 'css', 'nui-theme.css');
const themeCss = fs.readFileSync(themePath, 'utf8');
const toolbarCss = fs.readFileSync(path.join(root, 'NUI', 'css', 'modules', 'nui-context-toolbar.css'), 'utf8');
const dropdownCss = fs.readFileSync(path.join(root, 'NUI', 'css', 'modules', 'nui-dropdown.css'), 'utf8');

// Extract all custom properties declared in :root blocks
const rawVars = new Map();
const rootBlockRe = /:root\s*\{([^}]*)\}/g;
let m;
while ((m = rootBlockRe.exec(themeCss))) {
	const body = m[1].replace(/\/\*[\s\S]*?\*\//g, '');
	for (const line of body.split(';')) {
		const idx = line.indexOf(':');
		if (idx === -1) continue;
		const name = line.slice(0, idx).trim();
		const val = line.slice(idx + 1).trim();
		if (name.startsWith('--')) rawVars.set(name, val);
	}
}

function splitTopLevelArgs(str) {
	const parts = [];
	let depth = 0, start = 0;
	for (let i = 0; i < str.length; i++) {
		const c = str[i];
		if (c === '(') depth++;
		else if (c === ')') depth--;
		else if (c === ',' && depth === 0) {
			parts.push(str.slice(start, i).trim());
			start = i + 1;
		}
	}
	parts.push(str.slice(start).trim());
	return parts;
}

function resolveColor(expr, mode, depth = 0) {
	if (depth > 12) throw new Error(`Cyclic CSS var: ${expr}`);
	expr = expr.trim();
	const varMatch = expr.match(/^var\((--[a-z0-9-]+)\)$/);
	if (varMatch) {
		const target = rawVars.get(varMatch[1]);
		if (!target) throw new Error(`Unknown CSS var: ${varMatch[1]}`);
		return resolveColor(target, mode, depth + 1);
	}
	if (expr.startsWith('light-dark(') && expr.endsWith(')')) {
		const [lightExpr, darkExpr] = splitTopLevelArgs(expr.slice(11, -1));
		return resolveColor(mode === 'light' ? lightExpr : darkExpr, mode, depth + 1);
	}
	const rgbMatch = expr.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
	if (rgbMatch) return rgbMatch.slice(1).map(Number);
	throw new Error(`Unsupported color expression: ${expr}`);
}

function luminance([r, g, b]) {
	const f = v => {
		v /= 255;
		return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
	};
	return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(a, b) {
	const l1 = luminance(a), l2 = luminance(b);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function sameRgb(a, b) {
	return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

let passed = 0;
function test(name, fn) {
	fn();
	passed++;
}

const REQUIRED_TOKENS = [
	'--surface-well',
	'--surface-canvas',
	'--surface-raised',
	'--surface-chrome',
	'--text-on-chrome',
	'--surface-float',
	'--surface-pop',
	'--text-on-pop',
	'--text-on-pop-dim',
	'--color-highlight-text',
];

test('the main theme is valid UTF-8', () => {
	const bytes = fs.readFileSync(themePath);
	assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes));
});

test('all semantic surface and accent-text tokens exist in :root', () => {
	for (const tok of REQUIRED_TOKENS) {
		assert.ok(rawVars.has(tok), `Missing token ${tok} in NUI/css/nui-theme.css`);
	}
});

for (const mode of ['light', 'dark']) {
	const rgb = name => resolveColor(`var(${name})`, mode);

	test(`[${mode}] every container surface separates from --surface-canvas`, () => {
		const canvas = rgb('--surface-canvas');
		for (const tier of ['--surface-well', '--surface-raised', '--surface-chrome', '--surface-float', '--surface-pop']) {
			assert.ok(!sameRgb(rgb(tier), canvas), `${mode}: ${tier} (${rgb(tier)}) equals --surface-canvas (${canvas})`);
		}
	});

	test(`[${mode}] --surface-float is strictly brighter than --surface-canvas and --surface-raised`, () => {
		const floatLum = luminance(rgb('--surface-float'));
		assert.ok(floatLum > luminance(rgb('--surface-canvas')), `${mode}: --surface-float must be brighter than --surface-canvas`);
		assert.ok(floatLum > luminance(rgb('--surface-raised')), `${mode}: --surface-float must be brighter than --surface-raised`);
	});

	test(`[${mode}] --surface-pop separates strongly from --surface-canvas, --surface-well, and --surface-raised`, () => {
		const pop = rgb('--surface-pop');
		for (const under of ['--surface-canvas', '--surface-well', '--surface-raised']) {
			assert.ok(!sameRgb(pop, rgb(under)), `${mode}: --surface-pop collides with ${under}`);
		}
		if (mode === 'light') {
			assert.ok(contrastRatio(pop, rgb('--surface-canvas')) >= 3.0, 'light: --surface-pop must clear 3:1 against canvas');
		} else {
			assert.ok(luminance(pop) > luminance(rgb('--surface-raised')), 'dark: --surface-pop must be brighter than --surface-raised');
		}
	});

	test(`[${mode}] --text-color and --text-color-dim clear WCAG AA (4.5:1) on all standard surfaces`, () => {
		for (const surf of ['--surface-well', '--surface-canvas', '--surface-raised', '--surface-float']) {
			for (const fg of ['--text-color', '--text-color-dim']) {
				const cr = contrastRatio(rgb(fg), rgb(surf));
				assert.ok(cr >= 4.5, `${mode}: ${fg} on ${surf} is ${cr.toFixed(2)}:1 (< 4.5)`);
			}
		}
	});

	test(`[${mode}] --text-on-chrome clears WCAG AA (4.5:1) on --surface-chrome and separates from canvas and well`, () => {
		const chrome = rgb('--surface-chrome');
		assert.ok(!sameRgb(chrome, rgb('--surface-canvas')), `${mode}: --surface-chrome equals --surface-canvas`);
		assert.ok(!sameRgb(chrome, rgb('--surface-well')), `${mode}: --surface-chrome equals --surface-well`);
		const cr = contrastRatio(rgb('--text-on-chrome'), chrome);
		assert.ok(cr >= 4.5, `${mode}: --text-on-chrome on --surface-chrome is ${cr.toFixed(2)}:1 (< 4.5)`);
	});

	test(`[${mode}] --text-on-pop and --text-on-pop-dim clear WCAG AA (4.5:1) on --surface-pop`, () => {
		const pop = rgb('--surface-pop');
		for (const fg of ['--text-on-pop', '--text-on-pop-dim']) {
			const cr = contrastRatio(rgb(fg), pop);
			assert.ok(cr >= 4.5, `${mode}: ${fg} on --surface-pop is ${cr.toFixed(2)}:1 (< 4.5)`);
		}
	});

	test(`[${mode}] --color-highlight-text clears WCAG AA (4.5:1) on canvas, well, raised, and active shade3`, () => {
		const hi = rgb('--color-highlight-text');
		for (const surf of ['--surface-well', '--surface-canvas', '--surface-raised', '--color-shade3']) {
			const cr = contrastRatio(hi, rgb(surf));
			assert.ok(cr >= 4.5, `${mode}: --color-highlight-text on ${surf} is ${cr.toFixed(2)}:1 (< 4.5)`);
		}
	});

	test(`[${mode}] white on --color-highlight-dim clears WCAG AA (4.5:1)`, () => {
		const cr = contrastRatio(rgb('--color-white'), rgb('--color-highlight-dim'));
		assert.ok(cr >= 4.5, `${mode}: --color-white on --color-highlight-dim is ${cr.toFixed(2)}:1 (< 4.5)`);
	});
}

test('core shell, dialog chrome, and floating chrome bind to semantic surface tokens', () => {
	assert.match(themeCss, /body\s*\{[^}]*background:\s*var\(--surface-canvas\)/);
	assert.match(themeCss, /nui-app-header[^}]*background:\s*var\(--surface-chrome\)/);
	assert.match(themeCss, /nui-dialog\[mode="page"\] dialog > header\s*\{[^}]*background-color:\s*var\(--surface-canvas\)/);
	assert.match(themeCss, /nui-dialog\[mode="page"\] dialog > footer\s*\{[^}]*background-color:\s*var\(--surface-canvas\)/);
	assert.match(themeCss, /nui-accordion\s+\.accordion-content\s*\{[^}]*background:\s*var\(--surface-well\)/);
	assert.match(themeCss, /nui-popover\s*\{[^}]*background-color:\s*var\(--surface-float\)/);
	assert.match(toolbarCss, /nui-context-toolbar\s*\{[^}]*background-color:\s*var\(--surface-pop\)/);
	assert.match(dropdownCss, /\.nui-menu-dropdown\s*\{[^}]*background:\s*var\(--surface-float\)/);
});

console.log(`theme-contrast.test.mjs: ${passed} checks passed (light + dark).`);
