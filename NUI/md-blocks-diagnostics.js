// ----------------------------------------------------------
// MD-Blocks Projection & Health Diagnostics — DOM-free
// ----------------------------------------------------------
//
// Measurable, deterministic diagnostics for any MD-Blocks document across
// the three projection targets (`web`, `print`, `slides`).
//
// Shared by:
//   - Doc Studio topbar diagnostics panel + `studio.diagnose(profile)`
//   - Automated export checks & AI repair loops (emit -> diagnose -> patch)
//   - test/md-blocks-projection.test.mjs

import './md-blocks.js';
import { describePreset, TIERS } from './md-blocks-registry.js';

const MDBlocks = globalThis.MDBlocks;
if (!MDBlocks || typeof MDBlocks.parse !== 'function') {
	throw new Error('NUI: MDBlocks parser (./md-blocks.js) is required by md-blocks-diagnostics.js');
}

const VALID_PROFILES = new Set(['web', 'print', 'slides']);
const SLIDE_MAX_WORDS = 180;
const SLIDE_MAX_BLOCKS = 6;

const HEADING_RE = /^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
const IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const LINK_RE = /(?<!!)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function slugifyHeading(text) {
	return String(text || '')
		.toLowerCase()
		.replace(/[`*_~]/g, '')
		.replace(/[^\w\s-]/g, '')
		.trim()
		.replace(/\s+/g, '-');
}

function stripFencedCode(markdown) {
	return String(markdown || '').replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '');
}

function countWords(markdown) {
	const text = stripFencedCode(markdown)
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[#>*_`~|-]+/g, ' ')
		.trim();
	return text ? text.split(/\s+/).length : 0;
}

function collectAnchors(doc) {
	const anchors = new Set();
	function walkNodes(nodes) {
		for (const node of nodes || []) {
			if (node.attrs && node.attrs.id) anchors.add(String(node.attrs.id));
			if (node.markdown) {
				const clean = stripFencedCode(node.markdown);
				for (const match of clean.matchAll(HEADING_RE)) {
					const slug = slugifyHeading(match[1]);
					if (slug) anchors.add(slug);
				}
			}
			if (node.cols) {
				for (const col of node.cols) {
					if (col.attrs && col.attrs.id) anchors.add(String(col.attrs.id));
					walkNodes(col.children);
				}
			}
		}
	}
	for (const main of doc.mains || []) {
		if (main.attrs && main.attrs.id) anchors.add(String(main.attrs.id));
		for (const section of main.sections || []) {
			if (section.attrs && section.attrs.id) anchors.add(String(section.attrs.id));
			walkNodes(section.children);
		}
	}
	return anchors;
}

/**
 * Diagnose an MD-Blocks document for a target projection profile (`web`,
 * `print`, or `slides`). Returns `{ profile, summary, items }`.
 */
export function diagnoseDocument(markdown, options = {}) {
	const profile = String(options.profile || 'web').toLowerCase();
	if (!VALID_PROFILES.has(profile)) {
		throw new RangeError(`diagnoseDocument: unknown profile "${profile}" (expected web, print, or slides)`);
	}

	const parsed = MDBlocks.parse(String(markdown || ''));
	const docTree = parsed;
	const items = [];
	const anchors = collectAnchors(docTree);

	for (const d of parsed.diagnostics || []) {
		items.push({
			severity: d.severity === 'error' ? 'error' : (d.severity === 'warning' ? 'warning' : 'info'),
			code: d.code || 'parse',
			path: null,
			id: null,
			line: d.line || null,
			message: d.message
		});
	}

	function checkPreset(preset, path, id, line) {
		if (!preset) return;
		const desc = describePreset(preset);
		if (!desc) {
			items.push({
				severity: 'warning',
				code: 'unknown-preset',
				path,
				id: id || null,
				line: line || null,
				message: `Unknown preset "${preset}" degrades to plain rendering.`
			});
			return;
		}
		if (desc.tier === TIERS.DEPRECATED) {
			items.push({
				severity: 'warning',
				code: 'deprecated-preset',
				path,
				id: id || null,
				line: line || null,
				message: `Preset "${preset}" is a deprecated alias; prefer a canonical core or extension preset.`
			});
		}
		const behavior = desc.targets && desc.targets[profile];
		if (behavior && behavior !== 'native') {
			items.push({
				severity: behavior === 'ignored' || behavior === 'hidden' ? 'info' : 'warning',
				code: 'projection-fallback',
				path,
				id: id || null,
				line: line || null,
				message: `Preset "${preset}" on ${profile}: ${behavior}.`
			});
		}
	}

	function checkMarkdownContent(text, path, id, line) {
		if (!text) return;
		const clean = stripFencedCode(text);

		for (const match of clean.matchAll(IMAGE_RE)) {
			const alt = String(match[1] || '').trim();
			const src = String(match[2] || '').trim();
			if (!alt) {
				items.push({
					severity: 'warning',
					code: 'missing-alt',
					path,
					id: id || null,
					line: line || null,
					message: `Image "${src}" is missing alt text (accessibility & TTS).`
				});
			}
		}

		for (const match of clean.matchAll(LINK_RE)) {
			const label = String(match[1] || '').trim() || match[2];
			const href = String(match[2] || '').trim();
			if (href.startsWith('#')) {
				const targetId = href.slice(1);
				if (targetId && !anchors.has(targetId)) {
					items.push({
						severity: 'warning',
						code: 'broken-anchor',
						path,
						id: id || null,
						line: line || null,
						message: `Internal link "${label}" points to missing anchor "${href}".`
					});
				}
			} else if (!/^https?:\/\//i.test(href) && !/^mailto:/i.test(href) && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
				if (profile === 'print' || profile === 'slides') {
					items.push({
						severity: 'warning',
						code: 'workspace-link-export',
						path,
						id: id || null,
						line: line || null,
						message: `Relative workspace link "${href}" may not resolve in exported ${profile}.`
					});
				}
			}
		}
	}

	(docTree.mains || []).forEach((main, mi) => {
		const mainPath = `m${mi}`;
		(main.sections || []).forEach((section, si) => {
			const secPath = `${mainPath}/s${si}`;
			const secId = section.attrs && section.attrs.id;
			checkPreset(section.attrs && section.attrs.preset, secPath, secId, section.line);

			let sectionWords = 0;
			let sectionBlocks = 0;

			function walk(nodes, parentPath) {
				(nodes || []).forEach((node, ni) => {
					const nodePath = `${parentPath}/n${ni}`;
					const nodeId = node.attrs && node.attrs.id;
					if (node.type === 'columns') {
						sectionBlocks += 1;
						checkPreset(node.attrs && node.attrs.preset, nodePath, nodeId, node.line);
						(node.cols || []).forEach((col, ci) => {
							const colPath = `${nodePath}/col${ci}`;
							checkPreset(col.attrs && col.attrs.preset, colPath, col.attrs && col.attrs.id, col.line);
							walk(col.children, colPath);
						});
					} else if (node.type === 'block') {
						const kindNarration = node.attrs && node.attrs.kind === 'narration';
						const presetToken = node.attrs && node.attrs.preset;
						const presetNarration = String(presetToken || '').toLowerCase().startsWith('narration');
						if (!kindNarration && !presetNarration) {
							sectionBlocks += 1;
							sectionWords += countWords(node.markdown);
						}
						checkPreset(presetToken, nodePath, nodeId, node.line);
						if (kindNarration && !presetNarration) {
							checkPreset('narration', nodePath, nodeId, node.line);
						}
						checkMarkdownContent(node.markdown, nodePath, nodeId, node.line);
					} else if (node.type === 'markdown' || node.type === 'md') {
						sectionBlocks += 1;
						sectionWords += countWords(node.markdown);
						checkMarkdownContent(node.markdown, nodePath, null, node.line);
					}
				});
			}

			walk(section.children, secPath);

			if (profile === 'slides' && (sectionWords > SLIDE_MAX_WORDS || sectionBlocks > SLIDE_MAX_BLOCKS)) {
				items.push({
					severity: 'warning',
					code: 'slide-density',
					path: secPath,
					id: secId || null,
					line: section.line || null,
					message: `Section ${si + 1} has ${sectionWords} words and ${sectionBlocks} blocks — likely too dense for one slide (consider deriving a shorter deck).`
				});
			}
		});
	});

	const summary = {
		errors: items.filter((i) => i.severity === 'error').length,
		warnings: items.filter((i) => i.severity === 'warning').length,
		info: items.filter((i) => i.severity === 'info').length
	};

	return { profile, summary, items };
}
