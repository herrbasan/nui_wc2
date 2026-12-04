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

// Scopes an editor can style — the keys of DEFAULT_LABELS. A descriptor's
// `appliesTo` must name scopes from this set: a typo would otherwise register a
// preset no menu ever asks for, and nothing anywhere would say so.
const SCOPES = Object.freeze(Object.keys(DEFAULT_LABELS));

// NUI's own table. `PRESETS` is what ships; the live registry is seeded from it
// at load and then grows and shrinks through registerPreset()/unregisterPreset().
const BUILTINS = new Map(PRESETS.map((entry) => [entry.value, entry]));

// Live state, written only by registerPreset()/unregisterPreset():
//   ACTIVE      value → the descriptor every lookup resolves to
//   OVERRIDDEN  value → the descriptors an override is covering, oldest first
//   REMOVED     exact values that family fallback must not resurrect
const ACTIVE = new Map(BUILTINS);
const OVERRIDDEN = new Map();
const REMOVED = new Set();

// LIVE set: a family is known while one of its presets is registered, plus the
// bare legacy aliases, which the renderer accepts without a descriptor. Read
// through the binding (`KNOWN_PRESET_FAMILIES.has(family)`), never copied.
export const KNOWN_PRESET_FAMILIES = new Set([
	...PRESETS.map((entry) => entry.value.split(':')[0]),
	...LEGACY_PRESET_FAMILIES
]);

// Built-ins keep their shipped order whatever happens to them at runtime; a
// preset registered by an adopter follows, in registration order.
function activePresets() {
	const out = [];
	for (const builtin of PRESETS) {
		const active = ACTIVE.get(builtin.value);
		if (active) out.push(active);
	}
	for (const [value, entry] of ACTIVE) {
		if (!BUILTINS.has(value)) out.push(entry);
	}
	return out;
}

/**
 * Return select options for a given node scope (`section`, `columns`, `col`,
 * `block`, `media`, `table`, `list`, `link`, `player`), prefixed with the
 * scope's default empty option. Read on every call, so a preset registered at
 * runtime is in the next list a menu is built from.
 */
export function presetsFor(scope, options = {}) {
	const { includeDeprecated = false, defaultLabel } = options;
	const out = [{
		value: '',
		label: defaultLabel ?? DEFAULT_LABELS[scope] ?? 'Default',
		tier: TIERS.CORE,
		group: 'Core'
	}];
	for (const entry of activePresets()) {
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
	if (ACTIVE.has(clean)) return ACTIVE.get(clean);
	if (REMOVED.has(clean)) return null;
	const family = clean.split(':')[0];
	return ACTIVE.get(family) || null;
}

export function isKnownPresetFamily(family) {
	if (!family) return false;
	return KNOWN_PRESET_FAMILIES.has(String(family).trim().toLowerCase());
}

// ── Runtime registration ────────────────────────────────────────────────────
//
// registerPreset(entry) and unregisterPreset(value) are exact inverses: each
// call adds or removes ONE layer for a value and returns the descriptor of that
// layer, so `unregisterPreset(v)` after `registerPreset(e)` leaves the registry
// as it was. Layers per value, bottom to top:
//
//   built-in, or the first registration of a new value
//   then one layer per registration carrying `override: true`
//
// unregisterPreset removes the top layer and reveals the one beneath — removing
// an override restores what it replaced; removing a built-in (a CMS restricting
// the vocabulary) takes it away until it is registered again.

const DESCRIPTOR_KEYS = ['value', 'label', 'tier', 'group', 'appliesTo', 'targets', 'fields', 'override'];
const TARGETS = ['web', 'print', 'slides'];
const FIELD_KEYS = ['attribute', 'label', 'control', 'options', 'placeholder', 'help'];
const OPTION_KEYS = ['value', 'label'];
const TEXT_CONTROLS = ['text', 'textarea', 'number'];

// Lowercase `family[:modifier[:variant]]`, at most three segments: the form the
// renderer's own reader (mbParsePreset) reproduces byte for byte, so the family
// a registration declares is the family the renderer looks up.
const PRESET_TOKEN = /^[a-z0-9_-]+(?::[a-z0-9_-]+){0,2}$/;
// What NUI's diagnostics and inspector interpret: `native`, a named degradation,
// or an adopter's own `fallback:<strategy>` (strategies may be `+`-joined).
const TARGET_BEHAVIOR = /^(?:native|ignored|hidden|callout|audio-only|fallback:[a-z0-9-]+(?:\+[a-z0-9-]+)*)$/;
// `data:<key>` as the parser accepts it (its one open namespace), lowercase.
const DATA_ATTRIBUTE = /^data:[a-z][a-z0-9_-]*$/;

// Controls a `fields` entry may declare for a future `data:*` inspector.
export const FIELD_CONTROLS = Object.freeze(['text', 'textarea', 'number', 'checkbox', 'select', 'color']);

function rejectKeys(record, allowed, what) {
	const unknown = Object.keys(record).filter((key) => !allowed.includes(key));
	if (unknown.length) {
		throw new TypeError(`registerPreset: ${what} has unknown key "${unknown[0]}" — allowed keys: ${allowed.join(' | ')}`);
	}
}

function requireText(value, what) {
	if (typeof value !== 'string' || value.trim() === '') {
		throw new TypeError(`registerPreset: ${what} must be a non-empty string`);
	}
	return value;
}

// Reserved slot: describes the `data:*` attributes an inspector will offer when
// this preset is selected. Validated and stored here; no UI reads it yet.
//   { attribute: 'data:tone', label: 'Tone', control: 'select',
//     options: [{ value: 'calm', label: 'Calm' }], help: '…' }
// `options` is required by a select and meaningless on any other control;
// `placeholder` suits the text-like controls only.
function validateFields(fields) {
	if (!Array.isArray(fields) || fields.length === 0) {
		throw new TypeError('registerPreset: fields must be a non-empty array of { attribute: "data:<key>", label, control }');
	}
	const declared = new Set();
	return Object.freeze(fields.map((field, index) => {
		const at = `fields[${index}]`;
		if (!field || typeof field !== 'object' || Array.isArray(field)) {
			throw new TypeError(`registerPreset: ${at} must be an object`);
		}
		rejectKeys(field, FIELD_KEYS, at);

		const attribute = requireText(field.attribute, `${at}.attribute`);
		if (!DATA_ATTRIBUTE.test(attribute)) {
			throw new TypeError(`registerPreset: ${at}.attribute ${JSON.stringify(attribute)} must name a data:* attribute, e.g. "data:tone"`);
		}
		if (declared.has(attribute)) {
			throw new TypeError(`registerPreset: ${at}.attribute ${JSON.stringify(attribute)} is declared twice`);
		}
		declared.add(attribute);

		const control = requireText(field.control, `${at}.control`);
		if (!FIELD_CONTROLS.includes(control)) {
			throw new TypeError(`registerPreset: ${at}.control ${JSON.stringify(control)} is not one of ${FIELD_CONTROLS.join(' | ')}`);
		}

		const out = {
			attribute,
			label: requireText(field.label, `${at}.label`),
			control
		};

		if (control === 'select') {
			if (!Array.isArray(field.options) || field.options.length === 0) {
				throw new TypeError(`registerPreset: ${at}: a select control needs options — a non-empty array of { value, label }`);
			}
			const values = new Set();
			out.options = Object.freeze(field.options.map((option, optionIndex) => {
				const where = `${at}.options[${optionIndex}]`;
				if (!option || typeof option !== 'object' || Array.isArray(option)) {
					throw new TypeError(`registerPreset: ${where} must be an object`);
				}
				rejectKeys(option, OPTION_KEYS, where);
				const value = requireText(option.value, `${where}.value`);
				if (values.has(value)) {
					throw new TypeError(`registerPreset: ${where}.value ${JSON.stringify(value)} is offered twice`);
				}
				values.add(value);
				return Object.freeze({ value, label: requireText(option.label, `${where}.label`) });
			}));
		} else if (field.options !== undefined) {
			throw new TypeError(`registerPreset: ${at} declares options but its control is "${control}" — only a select has options`);
		}

		if (field.placeholder !== undefined) {
			requireText(field.placeholder, `${at}.placeholder`);
			if (!TEXT_CONTROLS.includes(control)) {
				throw new TypeError(`registerPreset: ${at}.placeholder suits a ${TEXT_CONTROLS.join(' | ')} control, not "${control}"`);
			}
			out.placeholder = field.placeholder;
		}
		if (field.help !== undefined) out.help = requireText(field.help, `${at}.help`);

		return Object.freeze(out);
	}));
}

// Returns the frozen descriptor the registry will store (without the `override`
// flag, which is a registration directive, not preset data) and that flag.
function validatePreset(entry) {
	if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
		throw new TypeError('registerPreset: entry must be a preset descriptor object');
	}
	rejectKeys(entry, DESCRIPTOR_KEYS, 'entry');
	if (entry.override !== undefined && typeof entry.override !== 'boolean') {
		throw new TypeError(`registerPreset: override must be a boolean — got ${JSON.stringify(entry.override)}`);
	}

	const { value } = entry;
	if (typeof value !== 'string' || !PRESET_TOKEN.test(value)) {
		// Naming the canonical form turns a case slip into a one-step fix instead
		// of a grammar lesson; anything the renderer could not reproduce has none.
		const canonical = typeof value === 'string'
			? value.trim().toLowerCase().split(':').map((part) => part.replace(/[^a-z0-9_-]/g, '')).filter(Boolean).join(':')
			: '';
		const hint = PRESET_TOKEN.test(canonical) && canonical !== value ? ` — did you mean ${JSON.stringify(canonical)}?` : '';
		throw new TypeError(`registerPreset: value must be a canonical preset token, lowercase family[:modifier[:variant]] with [a-z0-9_-] segments — got ${JSON.stringify(value)}${hint}`);
	}

	const label = requireText(entry.label, 'label');
	if (!Object.values(TIERS).includes(entry.tier)) {
		throw new TypeError(`registerPreset: tier must be one of ${Object.values(TIERS).join(' | ')} — got ${JSON.stringify(entry.tier)}`);
	}

	const { appliesTo } = entry;
	if (!Array.isArray(appliesTo) || appliesTo.length === 0) {
		throw new TypeError('registerPreset: appliesTo must be a non-empty array of scopes');
	}
	for (const scope of appliesTo) {
		if (!SCOPES.includes(scope)) {
			throw new TypeError(`registerPreset: appliesTo names unknown scope ${JSON.stringify(scope)} — known scopes: ${SCOPES.join(' | ')}`);
		}
	}
	if (new Set(appliesTo).size !== appliesTo.length) {
		throw new TypeError(`registerPreset: appliesTo repeats a scope (${JSON.stringify(appliesTo)})`);
	}

	const { targets } = entry;
	if (!targets || typeof targets !== 'object' || Array.isArray(targets)) {
		throw new TypeError(`registerPreset: targets must be an object with ${TARGETS.join(' / ')} behaviors`);
	}
	rejectKeys(targets, TARGETS, 'targets');
	for (const target of TARGETS) {
		if (typeof targets[target] !== 'string' || !TARGET_BEHAVIOR.test(targets[target])) {
			throw new TypeError(`registerPreset: targets.${target} must be native, ignored, hidden, callout, audio-only or fallback:<strategy> — got ${JSON.stringify(targets[target])}`);
		}
	}

	const descriptor = {
		value,
		label,
		tier: entry.tier
	};
	if (entry.group !== undefined) descriptor.group = requireText(entry.group, 'group');
	descriptor.appliesTo = Object.freeze([...appliesTo]);
	descriptor.targets = Object.freeze({ web: targets.web, print: targets.print, slides: targets.slides });
	if (entry.fields !== undefined) descriptor.fields = validateFields(entry.fields);
	return { descriptor: Object.freeze(descriptor), override: entry.override === true };
}

/**
 * Register a preset at runtime — an adopter (e.g. a CMS) extending or adjusting
 * the vocabulary without editing NUI. Validated in full before anything is
 * written, so a rejected descriptor leaves the registry untouched.
 *
 *   registerPreset({
 *     value: 'cms:callout',            // canonical token, unique unless override
 *     label: 'Callout',                // menu label
 *     tier: 'style',                   // TIERS value
 *     group: 'CMS',                    // optional menu grouping
 *     appliesTo: ['block'],            // scopes the editors offer it in
 *     targets: { web: 'native', print: 'native', slides: 'native' },
 *     fields: [ … ],                   // optional, reserved (see validateFields)
 *     override: true                   // only to replace a registered value
 *   })
 *
 * Throws on an invalid shape, and on a value that is already registered unless
 * `override: true` is set. Returns the frozen descriptor stored, the same
 * object `describePreset(value)` resolves to.
 */
export function registerPreset(entry) {
	const { descriptor, override } = validatePreset(entry);
	const { value } = descriptor;

	if (ACTIVE.has(value)) {
		if (!override) {
			throw new Error(`registerPreset: "${value}" is already registered — pass override: true to replace it`);
		}
		const beneath = OVERRIDDEN.get(value) || [];
		beneath.push(ACTIVE.get(value));
		OVERRIDDEN.set(value, beneath);
	}

	ACTIVE.set(value, descriptor);
	REMOVED.delete(value);
	KNOWN_PRESET_FAMILIES.add(value.split(':')[0]);
	return descriptor;
}

function familyInUse(family) {
	for (const value of ACTIVE.keys()) {
		if (value.split(':')[0] === family) return true;
	}
	return false;
}

/**
 * Remove the top registration layer of `value` and return its descriptor —
 * the inverse of registerPreset(), for cleanup, tests and CMS restriction.
 * An override is replaced by what it covered (a built-in comes back); a value
 * with nothing beneath is gone from every lookup and menu, and a family it
 * alone introduced is unknown to the renderer again. A legacy alias family
 * (`note`, `cta`, …) stays known: the renderer accepts those without a
 * descriptor. Throws when nothing is registered under `value`.
 */
export function unregisterPreset(value) {
	if (typeof value !== 'string' || value.trim() === '') {
		throw new TypeError('unregisterPreset: value must be a non-empty string');
	}
	const key = value.trim().toLowerCase();
	const removed = ACTIVE.get(key);
	if (!removed) {
		throw new Error(`unregisterPreset: ${JSON.stringify(value)} is not registered`);
	}

	const beneath = OVERRIDDEN.get(key);
	if (beneath && beneath.length > 0) {
		ACTIVE.set(key, beneath.pop());
	} else {
		ACTIVE.delete(key);
		REMOVED.add(key);
	}
	if (!beneath || beneath.length === 0) OVERRIDDEN.delete(key);

	const family = key.split(':')[0];
	if (!LEGACY_PRESET_FAMILIES.includes(family) && !familyInUse(family)) {
		KNOWN_PRESET_FAMILIES.delete(family);
	}
	return removed;
}
