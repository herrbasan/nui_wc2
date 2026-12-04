// ----------------------------------------------------------
// MD-Blocks Canonical Capability Registry — DOM-free
// ----------------------------------------------------------
//
// Single source of truth for MD-Blocks kinds, semantic roles, presets,
// extensions, and target (web / print / slides) behavior.
//
// Imported by:
//   - NUI/markdown.js                         (known preset families)
//   - NUI/lib/modules/nui-doc-studio-inspector.js (inspector style menus)
//   - NUI/lib/modules/nui-blocks-editor.js    (blocks editor style menus)
//   - test/md-blocks-registry.test.mjs        (conformance against demo corpus)
//
// Vision anchor: docs/md-blocks-vision.md
// Invariant: presets are presentation-only; they never change node type,
// valid attributes, or body schema.

export const REGISTRY_VERSION = '1.0';

export const TIERS = Object.freeze({
	CORE: 'core',
	EXTENSION: 'extension',
	STYLE: 'style',
	DEPRECATED: 'deprecated'
});

export const CORE_KINDS = Object.freeze(['prose', 'media']);
export const SEMANTIC_ROLES = Object.freeze(['note', 'warning']);

const ALL_NATIVE = Object.freeze({ web: 'native', print: 'native', slides: 'native' });
const WEB_FIRST = Object.freeze({ web: 'native', print: 'fallback:plain', slides: 'fallback:plain' });
const MEDIA_LAYOUT = Object.freeze({ web: 'native', print: 'fallback:stack', slides: 'fallback:fit' });

// Each entry declares one canonical preset token, its tier, the scopes where
// editors should offer it, and its projection behavior across targets.
export const PRESETS = Object.freeze([
	// ── Core ────────────────────────────────────────────────────────────────
	Object.freeze({
		value: 'card',
		label: 'Card',
		tier: TIERS.CORE,
		group: 'Core',
		appliesTo: ['block', 'col', 'columns'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'card:note',
		label: 'Note',
		tier: TIERS.CORE,
		group: 'Core · Semantic',
		appliesTo: ['block', 'col'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'card:warning',
		label: 'Warning',
		tier: TIERS.CORE,
		group: 'Core · Semantic',
		appliesTo: ['block', 'col'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'image',
		label: 'Media Figure',
		tier: TIERS.CORE,
		group: 'Core',
		appliesTo: ['media'],
		targets: ALL_NATIVE
	}),

	// ── Workflow Extensions ─────────────────────────────────────────────────
	Object.freeze({
		value: 'narration',
		label: 'Narration (Delivery)',
		tier: TIERS.EXTENSION,
		group: 'Workflow Extensions',
		appliesTo: ['block'],
		targets: Object.freeze({ web: 'callout', print: 'hidden', slides: 'audio-only' })
	}),
	Object.freeze({
		value: 'player',
		label: 'Media Player',
		tier: TIERS.EXTENSION,
		group: 'Workflow Extensions',
		appliesTo: ['media', 'player'],
		targets: Object.freeze({ web: 'native', print: 'fallback:poster+link', slides: 'native' })
	}),
	Object.freeze({
		value: 'page-break',
		label: 'Page Break',
		tier: TIERS.EXTENSION,
		group: 'Workflow Extensions',
		appliesTo: ['block'],
		targets: Object.freeze({ web: 'ignored', print: 'native', slides: 'ignored' })
	}),

	// ── Style Extensions — Sections ─────────────────────────────────────────
	Object.freeze({
		value: 'band',
		label: 'Band',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section', 'columns'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'band:bleed',
		label: 'Band · Bleed',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'band:inverted',
		label: 'Band · Inverted',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'band:inverted:bleed',
		label: 'Band · Inverted Bleed',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'cover',
		label: 'Cover',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'cover:banner',
		label: 'Cover · Banner',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'cover:strip',
		label: 'Cover · Strip',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'cover:square',
		label: 'Cover · Square',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'lead',
		label: 'Lead',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['section', 'block'],
		targets: ALL_NATIVE
	}),

	// ── Style Extensions — Cards & Prose ────────────────────────────────────
	Object.freeze({
		value: 'card:accent',
		label: 'Card · Accent',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'col'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'card:good',
		label: 'Card · Good',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'col'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'card:danger',
		label: 'Card · Danger',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'col'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'card:stat',
		label: 'Card · Stat',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'col'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'card:quote',
		label: 'Card · Quote',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'card:teaser',
		label: 'Card · Teaser',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'card:scrim',
		label: 'Card · Scrim',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'card:scrim:bottom',
		label: 'Card · Scrim (Bottom)',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'card:scrim:bottom-left',
		label: 'Card · Scrim (Bottom-Left)',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'card:scrim:top-left',
		label: 'Card · Scrim (Top-Left)',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block'],
		targets: WEB_FIRST
	}),

	// ── Style Extensions — Tables, Lists & Links ────────────────────────────
	Object.freeze({
		value: 'table:clean',
		label: 'Table · Clean',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'table'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'table:clean:fit',
		label: 'Table · Clean + Data-fit',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'table'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'table:specs',
		label: 'Table · Spec Sheet',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'table'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'list:steps',
		label: 'List · Steps',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'list'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'list:features',
		label: 'List · Features',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'list'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'link:cta',
		label: 'Link · Call to Action',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'link'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'link:download',
		label: 'Link · Download',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['block', 'link'],
		targets: WEB_FIRST
	}),

	// ── Style Extensions — Media & Galleries ────────────────────────────────
	Object.freeze({
		value: 'image:hero',
		label: 'Hero',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'image:hero:bleed',
		label: 'Hero · Bleed',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'image:banner',
		label: 'Banner',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'image:square',
		label: 'Square',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'image:contain',
		label: 'Contain',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'image:left',
		label: 'Float Left',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'image:right',
		label: 'Float Right',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'image:left:small',
		label: 'Float Left · Small',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'image:right:small',
		label: 'Float Right · Small',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'image:icon',
		label: 'Icon Badge',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media', 'block'],
		targets: WEB_FIRST
	}),
	Object.freeze({
		value: 'gallery',
		label: 'Gallery · Grid',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'gallery:featured',
		label: 'Gallery · Featured',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'gallery:mosaic',
		label: 'Gallery · Mosaic',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'gallery:row',
		label: 'Gallery · Row',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'gallery:masonry',
		label: 'Gallery · Masonry',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: MEDIA_LAYOUT
	}),
	Object.freeze({
		value: 'gallery:slideshow',
		label: 'Gallery · Slideshow',
		tier: TIERS.STYLE,
		group: 'Style Extensions',
		appliesTo: ['media'],
		targets: Object.freeze({ web: 'native', print: 'fallback:grid', slides: 'native' })
	}),

	// ── Deprecated aliases (still recognized by renderer, hidden by default) ─
	Object.freeze({
		value: 'center',
		label: 'Centered (Legacy)',
		tier: TIERS.DEPRECATED,
		group: 'Legacy',
		appliesTo: ['section'],
		targets: ALL_NATIVE
	}),
	Object.freeze({
		value: 'cta',
		label: 'Call to Action (Legacy)',
		tier: TIERS.DEPRECATED,
		group: 'Legacy',
		appliesTo: ['block'],
		targets: WEB_FIRST
	})
]);

// Bare legacy families still accepted by the renderer without warning for
// backwards compatibility with pre-registry documents.
export const LEGACY_PRESET_FAMILIES = Object.freeze([
	'note', 'warning', 'cta', 'section', 'center', 'top', 'bottom'
]);

const DEFAULT_LABELS = Object.freeze({
	section: 'Default',
	columns: 'Default',
	col: 'Default',
	block: 'Plain Block',
	media: 'Default Figure',
	table: 'Default Grid',
	list: 'Default List',
	link: 'Plain Link',
	player: 'Auto'
});

const BY_VALUE = new Map(PRESETS.map((entry) => [entry.value, entry]));

export const KNOWN_PRESET_FAMILIES = Object.freeze(new Set([
	...PRESETS.map((entry) => entry.value.split(':')[0]),
	...LEGACY_PRESET_FAMILIES
]));

/**
 * Return select options for a given node scope (`section`, `columns`, `col`,
 * `block`, `media`, `table`, `list`, `link`, `player`), prefixed with the
 * scope's default empty option.
 */
export function presetsFor(scope, options = {}) {
	const { includeDeprecated = false, defaultLabel } = options;
	const out = [{
		value: '',
		label: defaultLabel ?? DEFAULT_LABELS[scope] ?? 'Default',
		tier: TIERS.CORE,
		group: 'Core'
	}];
	for (const entry of PRESETS) {
		if (!entry.appliesTo.includes(scope)) continue;
		if (entry.tier === TIERS.DEPRECATED && !includeDeprecated) continue;
		out.push(entry);
	}
	return out;
}

/**
 * Look up a preset descriptor by exact token, falling back to its family
 * (e.g. `narration:david` resolves to the `narration` descriptor).
 */
export function describePreset(token) {
	if (!token) return null;
	const clean = String(token).trim().toLowerCase();
	if (!clean) return null;
	if (BY_VALUE.has(clean)) return BY_VALUE.get(clean);
	const family = clean.split(':')[0];
	return BY_VALUE.get(family) || null;
}

export function isKnownPresetFamily(family) {
	if (!family) return false;
	return KNOWN_PRESET_FAMILIES.has(String(family).trim().toLowerCase());
}
