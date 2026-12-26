# NUI Contributor Instructions

> **🤖 Ground Truth for AI Assistants:**
> 👉 **Read [`LLM-CHEATSHEET.md`](LLM-CHEATSHEET.md) FIRST.** Every component's exact HTML structure, all 17 built-in `data-action` handlers, addon imports, and the full public API — in one file. Then read:
> 👉 **[`documentation/DOCUMENTATION.md`](documentation/DOCUMENTATION.md)** for philosophy and architecture.

This document contains the **Engineering Manual** for developing and maintaining the NUI library itself.

---

## Agent Tool Usage Guidelines
- **Use native VS Code tools first:** Always use `read_file`, `replace_string_in_file`, `grep_search`, etc. for file inspection, search, and editing.
- **Do not use terminal scripts (Python, sed, awk) as a crutch for file edits or searches.**
- If a native file edit fails, adjust your parameters and retry the native tool properly rather than switching to a terminal script.

## Project Structure

```text
NUI/
├── nui.js              # Core library with all components
├── css/nui-theme.css   # Theme and component styles
└── assets/             # Icons, sprites, patterns

Playground/
├── index.html          # SPA entry point
├── pages/
│   ├── documentation/  # Getting started, philosophy
│   ├── components/     # Core component demos (nui-button, nui-tabs, etc.)
│   └── addons/         # Optional module demos
└── js/main.js          # Navigation configuration

parser/                 # MD-Blocks parser — contract entry points + tests
├── md-blocks.js        # forwarder to NUI/md-blocks.js
├── md-blocks.cjs       # CJS forwarder
├── md-blocks.mjs       # ESM forwarder
└── test/               # zero-dependency runner, §10 conformance, real-world fixtures

test/                   # renderer checks
├── markdown.test.mjs   # Node test — DOM-free renderer, plain node, no deps
├── md-blocks-render.html  # browser checks — open in a browser
├── nui-select.test.html   # browser checks — selection state of <nui-select>
├── nui-lightbox.test.html # browser checks — declarative open, keyboard, late images
├── nui-badge.test.html    # browser checks — status shell, dot-only form, neutral state
├── nui-button.test.html   # browser checks — anchor-backed navigation, styling, events
├── nui-column-flow.test.html # browser checks — attribute-driven custom properties, computed layout
├── nui-link-list.test.html # browser checks — fold-mode depth indentation
├── router.test.html       # browser checks — init once, show() on a param-only change
├── nui-syntax-highlight.test.html # browser checks — language boundary: ask, register, warn once
├── nui-list-search.test.html # browser checks — setSearch() / nui-input.setValue()
├── nui-app-ready.test.html  # browser checks — nui-ready without any animation frame
├── auto-load.test.html    # browser checks — no false auto-load notice for explicit imports
└── util-surface.test.html # browser checks — the public nui.util surface is REACHABLE
```

> **The MD-Blocks parser lives in `NUI/`, beside the library it serves.** The format's contract is the
> md-blocks repo (spec v1.11, §7 validation, §8 tree, §10 conformance); this repo holds the
> implementation, in `NUI/md-blocks.js`. It must stay DOM-free or Node and non-browser consumers cannot
> use it — a browser-bound parser is how the format ended up with three that disagreed. It lives in
> `NUI/` because that is the folder the library ships as: a consumer who copies `NUI/` gets the
> parser with it, and the Playground deploy publishes exactly that folder. `parser/` keeps the
> contract's entry points (the forwarders) and the test suite. Contract:
> [`documentation/guides/md-blocks-parser.md`](documentation/guides/md-blocks-parser.md).

> **The renderer is DOM-free and lives in `NUI/markdown.js`.** It used to sit inside `nui.js`,
> which extends `HTMLElement` and cannot be imported outside a browser — so a Node or SSR
> consumer had no way to render MD-Blocks, and the renderer had no test that could run in CI.
> Now: `node test/markdown.test.mjs` runs it with plain Node (no deps, no framework), with
> throwing getters on `document`, `window` and friends so any DOM access fails loudly.
> The browser-side enhancement passes — slideshow, players, narration, broken media — stay in
> `nui.js`, because they need elements to attach to; their checks live in
> `test/md-blocks-render.html`, opened through the dev server
> (`http://127.0.0.1:5500/test/md-blocks-render.html`).
> `nui.js` keeps every `util.*` name it had, as delegations — the public API did not move.

> **A `util.*` delegation is not proven by `typeof`.** `nui.js` forwards many names to
> `markdown.js`; if the forwarded identifier is not in the `import` list the wrapper is still
> a function — it only throws `ReferenceError` when **called**, so a presence check passes and
> the host app dies at init (that is #87: `setMarkdownImageRewrite is not defined` in LLM
> Gateway Chat). `test/util-surface.test.html` therefore declares the whole public surface and
> **calls** the delegations. Any new `util.* → ./markdown.js` forwarder belongs in that file's
> `UTIL_FUNCTIONS` list, or the extraction can break it silently again.

> **There is no `nui.d.ts`, and there must not be one again.** It was retired on 2026-09-26. Hand-maintained type declarations cannot stay true for a zero-build vanilla-JS library: the file reached 928 lines while knowing nothing about `nui-popover`, `nui-sortable`, `nui-form-row`, `nui-graph`, the file addons, `select-all`/`clearable` or markdown frontmatter — and it declared both `registerFeature` and `registerType` with wrong handler signatures. Nothing consumed it (no `package.json`, no `tsconfig.json`, no `.ts` file, no `@ts-check` in the repo), so it was a fourth, contradictory copy of the API — and this project has no TypeScript anywhere. The machine-readable contract is `documentation/components.json`; the prose contract is `documentation/**/*.md`. If a TypeScript consumer ever needs declarations, **generate** them from `nui.js` — never reintroduce a hand-maintained file.

### Documentation Folders

- **`/docs`**: Internal **development documentation**. Contains notes, migration guides, component upgrade plans, and archived discussion/planning docs. Not meant for end-users.
- **`/documentation`**: Official **front-facing documentation** and Ground Truth. Contains the main `DOCUMENTATION.md` orientation guide and the generated `components.json` registry. This is the source of truth for understanding how to use the library.
- **`documentation/NUI/` — a second copy, in the storage box, NOT in this repo.** ~50 files at MCP-storage path `documentation/NUI/`, alongside the `LLM APIs/`, `The Project/` and `Workshop/` domains. The chat app reads this set. It is a **hand-authored, condensed quick reference — deliberately not a copy of this repo's docs, and nothing generates it** (`scripts/update-docs.mjs` writes only `documentation/components.json`; `scripts/sync-markdown.mjs` only copies demo snippets into this repo's own docs). Nothing detects when it goes stale, so it drifts silently: as of September 2026 `component_sortable.md` still documented `nui-sortable-start` / `nui-sortable-end` and `{ fromIndex, toIndex }` — **none of which exist** — three months after they were replaced by `nui-sortable-change`.

  **So: when you change a component, an addon or a guide here, update the matching file in `documentation/NUI/` in the same session.** Naming is `component_<name>.md`, `addon_<name>.md`, `guide_<name>.md`, `concept_<name>.md`, `reference_<name>.md`; the domain's own `Agents.md` §3 *Source Mapping* lists which repo files each class derives from. Keep it condensed — that is the point of the domain — and bump the frontmatter `date:`.

## Adding Icons to the Sprite (NEVER hand-edit the sprite)

The icon sprite `NUI/assets/material-icons-sprite.svg` is a **closed set** — icons are `<symbol>` blocks; missing icons fail silently (empty render, no console error). **Twice the sprite was overwritten by hand-edits from stale bases, silently dropping 8 icons** (fixed 2026-09-24, 6674de9).

**The sprite is GENERATED. It is an output, never an input.**

```
assets/Material_Icons/*.svg   --[ generate_icon_sprite.py ]-->   NUI/assets/material-icons-sprite.svg
        the source of truth                                          the build artefact
```

Anything hand-written into the sprite is erased by the next generator run. Adding an icon *is* adding a source file and rebuilding.

### The procedure

1. **Find the icon.** Google Material has thousands of names, and guessing wastes rounds. Use the `icons_get` forge tool (`mcp_workshop_tools` → `forge.call` → `icons_get`, `args: { query: "..." }`):
   - exact name match → returns a ready `<symbol>` block, no file touched
   - no match → returns the top candidates **with a screenshot of Google's search results**, so the icon can be chosen by looking rather than by guessing
2. **Write the source file** to `assets/Material_Icons/<icon_name>.svg`, in the house style the other 124 use — 24px square, black fill, a transparent background path, then the geometry:
   ```xml
   <svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 0 24 24" width="24px" fill="#000000"><path d="M0 0h24v24H0z" fill="none"/><path d="..."/></svg>
   ```
   The generator sets `fill="currentColor"` and normalises the viewBox itself, and it filters `fill="none"` background paths out — so the source is a plain Google icon, not a pre-sprited one.
3. **Rebuild:** `python assets/generate_icon_sprite.py` — it prints the new icon count and size.
4. **Verify, in this order:**
   - the count went up by exactly one
   - every previously existing `id` is still present (`node scripts/sprite-drift.mjs` reports any drift; zero in both directions is the goal)
   - the icon appears on the Playground **cheatsheet** page (`#page=documentation/cheatsheet`) — the grid renders every symbol, so a broken icon is visible rather than inferred
   - `git diff` on the sprite shows symbol changes and **no icon disappeared**

### House rules

- **Never hand-edit the sprite.** It is regenerated; the edit does not survive. This is not a style preference — it is the failure that twice dropped 8 icons.
- **Check the name is free first.** A duplicate source file or a duplicate `id` fails silently: the first wins, the second is ignored, and the icon simply never appears.
- **One icon at a time.** Several icons in one commit make a lost symbol impossible to spot in the diff.
- `scripts/sprite-drift.mjs` exists for step 4 — it diffs sprite ids against source files and reports symbols with no source (which a rebuild would delete) and sources with no symbol (which never made it in). Run it after any icon change.

## Component Registry

> **📋 Component Registry:** `documentation/components.json` is the **source of truth** for all components, their events, imports, and documentation paths. When adding or modifying components, run `node scripts/update-docs.mjs` to update the registry. This file contains `docPath` fields pointing to pure Markdown files that provide crucial instructions for how to use each component. Read those markdown files instead of guessing. A demo page may declare several related components with one JSON-LD block per component. Run `node test/components-registry.test.mjs` to verify every registered core tag appears exactly once with its required metadata.

---

## Engineering Patterns

### Component Pattern
```javascript
// Thin class - lifecycle hooks only
class NuiButton extends HTMLElement {
    connectedCallback() { setupButtonBehavior(this); }
    disconnectedCallback() { cleanupButton(this); }
}

// Pure functions - logic takes element as parameter
function setupButtonBehavior(element) {
    const button = element.querySelector('button');
    button.addEventListener('click', (e) => {
        element.dispatchEvent(new CustomEvent('nui-click', { bubbles: true }));
    });
}
```

### LLM Guide Documentation (Critical)

NUI components should have a strict Markdown API contract placed in the `/documentation/components/` directory (or `addons/`, etc.). 

**🤖 LLM Reader Instruction:** If you are analyzing an HTML demo page in the Playground and see `<nui-markdown src="...">`, you MUST read the referenced `.md` file to understand the component's API and usage rules.

```html
<nui-markdown src="../documentation/components/my-component.md"></nui-markdown>
```

---

## Router + Page Script Contract (Critical)

The Playground uses a fragment-based SPA pattern.

**Execution flow (primary — `nui.registerPage()` pattern):**
```
1. User navigates to: #page=components/button
2. Router checks for registered page handler (registeredFeatures.get('page:components/button'))
3. Router fetches: pages/components/button.html
4. Router creates wrapper: <nui-page class="content-page ...">
5. Router injects HTML into wrapper
6. Router calls: customElements.upgrade(wrapper)
   → All <nui-*> elements inside are now upgraded
7. Router calls: registered.init(wrapper, params, nui)
```

**Page logic (primary):**
```javascript
// In js/page-init.js:
nui.registerPage('components/button', {
    html: 'components/button.html',
    init(element, params, nui) {
        element.querySelector('nui-button').addEventListener('click', handler);
    }
});
```

**Page logic (legacy — `<script type="nui/page">`, still supported):**
```html
<script type="nui/page">
function init(element, params, nui) {
    // Runs via new Function() — requires 'unsafe-eval' in CSP
}
</script>
```

---

## `data-action` Contract

NUI provides minimal event delegation for click actions.
**Syntax:** `data-action="name[:param][@selector]"`

Examples:
- `data-action="demo:hello"`
- `data-action="dialog-open@#my-dialog"`

---

## Development Preferences

- **Indentation:** Tabs
- **Shell:** PowerShell (Windows)
- **CSS Variables:** Use existing variables from `NUI/css/nui-theme.css`. Never invent new variables.
- **Testing:** VS Code Live Server at `http://127.0.0.1:5500/Playground/index.html`. If the server is not started and the endpoint is unreachable, ask the user to start it.
- **Always verify in the Playground, and check for errors.** A change is not done until it has been exercised in the browser — a component that renders but throws on a later interaction is still broken. Two levels, both required:
  1. **The affected page** — exercise the component the change touches (open it, use it, dismiss it), not just load it.
  2. **A full sweep** — visit every page in the nav and assert **zero `console.error` and zero `pageerror`**. A change to `NUI/nui.js` or the theme CSS touches every page, so the sweep is the only check that catches collateral damage. Third-party media requests failing (`ERR_BLOCKED_BY_ORB`, `ERR_ABORTED` on external hosts) are not our errors — but a `console.error` from our own code always is.
     - The sweep is 65 pages: `[...new Set([...document.querySelectorAll('a[href^="#page="]')].map(a => a.getAttribute('href')))]`. Attach the `console`/`pageerror`/`requestfailed` listeners **before** navigating, then set `location.hash` per page and give the async page init a moment.
- **Check the visible state, not only the DOM values.** When a component renders something (a label, a tag, a badge), confirm it with a screenshot. A DOM-only check can pass while the screen disagrees — reading `select.value` says nothing about the rendered label.
- **Look at it, then judge it.** A screenshot proves a change renders, not that it is good. After the DOM check passes, read the result the way a designer would and name what is wrong with it: is the spacing even, does the hierarchy hold, does one thing dominate that should not, does the eye land where the work is. Fix what the eye finds before reporting. If something looks off and you cannot say why, say that rather than declaring it fine — an unnamed unease is a finding, not noise.

## Accessibility

Follow [W3C ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/patterns/). Use roving tabindex for composite components (menus, tabs, toolbars). Use `a11y.announce(message)` for focus-driven state changes (like drag and drop).

## What to Avoid

- Framework abstractions (React, Vue, Angular)
- Virtual DOM implementations
- State management libraries
- CSS-in-JS
- Custom pub/sub systems
- Narration comments (restating what the adjacent code obviously does) — the code is the source; a mirroring comment is a stale second copy

## What to Prefer

- Custom elements for structure
- Native event system (`addEventListener`, `CustomEvent`)
- Direct DOM manipulation
- CSS Variables for dynamic styling
- Browser-native APIs
- Comments only for what code cannot express: rejected-approach history, non-obvious browser/API behavior, constraints

## CSS & Theming Guidelines
- **NEVER invent CSS variables.**
- Always use the variables explicitly defined in the `:root` of `NUI/css/nui-theme.css`.
- **Spacing:** Use `--nui-space`, `--nui-space-half`, `--nui-space-double`, etc. (No "md/lg/xl" suffixes).
- **Colors:** Use `--color-base` and `--color-shade1` through `--color-shade9` for surfaces. Do not use words like "surface" or "background".
- **Borders:** Use `--border-thickness`, `--border-shade1`, `--border-radius1`, etc.
- **Avoid inline styles** unless they are needed for dynamic updates driven by JavaScript. Prefer CSS classes for all static styling. Inline styles may be prohibited by CSP policies and are harder to maintain.

## Workflow: Adding Components

1. **Create component** in `NUI/nui.js` following existing patterns
2. **Add styles** in `NUI/css/nui-theme.css`
3. **Create demo page** in `Playground/pages/components/[name].html` (see below)
4. **Update navigation** in `Playground/js/main.js`
5. **Update the storage-box copy** in `documentation/NUI/component_[name].md` (or `addon_[name].md`). See *Documentation Folders* above: it is hand-written, nothing generates it, and nothing warns you when it goes stale. Changing an existing component counts too, not just adding one.

## Creating Demo Pages

This section describes the "Fragment-Based" SPA pattern used for the NUI Playground demo pages. These guidelines ensure LLMs (and humans) can make changes without guessing.

### What the Playground is

- A small SPA that loads HTML **fragments** from `Playground/pages/**` into the main content area
- Navigation uses hash routes like `#page=components/button` or `#feature=dashboard`
- Pages are cached by the router: a page fragment is fetched and initialized **once**, then shown/hidden on navigation

### Page Logic Contract

**⚠️ THIS IS THE MOST IMPORTANT SECTION FOR LLMs.**

**Primary pattern — `nui.registerPage()`:**
Page logic lives in a JS module, not in the HTML fragment. This is the standard pattern LLMs know from every framework.

```javascript
// In js/page-init.js (imported by main.js):
import { nui } from '../../NUI/nui.js';

nui.registerPage('components/my-page', {
    html: 'components/my-page.html',  // path relative to basePath
    init(element, params, nui) {
        // element = page wrapper — scope ALL queries to it
        const button = element.querySelector('nui-button');
        button.addEventListener('click', handler);
        element.show = (params) => { /* runs when page becomes active */ };
        element.hide = () => { /* cleanup */ };
    }
});
```

```html
<!-- pages/components/my-page.html — pure markup, direct children, no wrapper div -->
<header>
    <h1>My Page</h1>
</header>
<section>
    <nui-button><button type="button">Click Me</button></nui-button>
</section>
```

**Legacy pattern — `<script type="nui/page">` (still supported, not recommended):**
Inline scripts inside HTML fragments. Requires `'unsafe-eval'` in CSP.
</script>
```

**Important implications:**

- `init(element, params, nui)` runs **ONCE** when the page is first loaded
- Pages are **CACHED** - the wrapper element is reused on navigation
- On navigation, the router calls `element.show(params)` when a page becomes active, and `element.hide()` when it becomes inactive
- `init()` will **NOT** be called again when returning to a cached page

**Page code should:**
- Attach event listeners once (in `init`)
- Start timers/polling in `show` and stop in `hide`
- Scope DOM queries to the page wrapper (`element.querySelector(...)`), not `document.querySelector(...)`

**Caching behavior diagram:**

```
First visit to #page=components/button:
  1. Fetch HTML
  2. Create wrapper element
  3. Execute init(element, params, nui)
  4. Show page

Second visit to #page=components/button:
  1. Find cached wrapper element
  2. Call element.show(params) ← init() is NOT called again
  3. Show page

When leaving the page:
  1. Call element.hide()
  2. Hide page (display: none)
```

**Common mistakes (DO NOT DO THESE):**

```javascript
// ❌ WRONG: Using document.querySelector
function init(element, params, nui) {
    const button = document.querySelector('nui-button');
    // May find buttons from other pages or miss the target
}

// ✅ CORRECT: Using element.querySelector
function init(element, params, nui) {
    const button = element.querySelector('nui-button');
    // Scoped to this page's wrapper
}
```

```javascript
// ❌ WRONG: Attaching global listeners without cleanup
function init(element, params, nui) {
    document.addEventListener('resize', handleResize);
    // Listener persists after page is hidden
}

// ✅ CORRECT: Cleanup in hide()
function init(element, params, nui) {
    function handleResize() { /* ... */ }
    document.addEventListener('resize', handleResize);
    element.hide = () => {
        document.removeEventListener('resize', handleResize);
    };
}
```

```javascript
// ❌ WRONG: Assuming script re-runs on navigation
function init(element, params, nui) {
    let counter = 0;
    // This won't reset when user navigates away and back
}

// ✅ CORRECT: Reset state in show()
function init(element, params, nui) {
    let counter = 0;
    element.show = (params) => {
        counter = 0; // Reset when page becomes visible
    };
}
```

### Page logic template

```javascript
// Primary (recommended) — in js/page-init.js:
nui.registerPage('components/my-page', {
    html: 'components/my-page.html',
    init(element, params, nui) {
        // One-time setup
        const output = element.querySelector('[data-demo-output]');
        element.show = (params) => { /* Start timers */ };
        element.hide = () => { /* Cleanup */ };
    }
});
```

### DOM helper shortcuts: `el` / `els`

NUI extends `Element`, `Document`, and `DocumentFragment` prototypes with two lightweight helpers:

- `element.el(selector)` — equivalent to `element.querySelector(selector)`
- `element.els(selector)` — equivalent to `[...element.querySelectorAll(selector)]`

These are used internally by all NUI components and are safe to use in page scripts. They do **not** pierce Shadow DOM (NUI components do not use shadow DOM).

```javascript
// Inside a page init script
const button = element.el('nui-button');           // same as querySelector
const inputs = element.els('input');               // same as querySelectorAll, returned as array
const select = element.el('#my-select select');    // scoped to the page wrapper
```

### `data-action` contract (how demos do interactions)

NUI provides minimal event delegation for click actions. Any element with a `data-action` attribute will trigger the action system on click.

**Syntax:** `data-action="name[:param][@selector]"`

- `name`: action name (string)
- `param`: optional string payload (after `:`)
- `selector`: optional target selector (after `@`)

Examples:
```html
<button data-action="demo:hello">Run</button>
<button data-action="dialog-open@#my-dialog">Open Dialog</button>
<button data-action="copy-icon:settings">Copy</button>
```

**Events:** If the action is not handled by a built-in or registered function, NUI dispatches:
- `nui-action` (generic)
- `nui-action-${name}` (specific)

Both bubble. The `detail` object contains:
- `detail.name`: action name
- `detail.param`: param string (or undefined)
- `detail.target`: resolved target element (selector target or the clicked element)
- `detail.originalEvent`: the original click event

**`nui-button` and `nui-click`:** `nui-button` wraps a native `<button>` and dispatches a `nui-click` custom event when clicked. For simple actions, add `data-action` directly to the `<nui-button>` or its inner `<button>`. For complex logic inside a page script, listen for `nui-click` on the `<nui-button>` host:

```javascript
// ✅ Preferred for custom page logic
element.el('nui-button').addEventListener('nui-click', () => {
    // run custom task
});
```

### Standard demo primitives

Use these classes from `Playground/css/main.css` before inventing new ones:

| Class | Use For |
|-------|---------|
| `.demo-container` | Minimal grouping (no chrome), spacing between blocks |
| `.demo-area` | Bordered, padded interactive region - "click here" examples |
| `.demo-chrome` | Bordered + shaded "component showcase" container |
| `.demo-callout` | Shaded callout with left accent - tips, warnings |
| `.demo-actions` | Responsive button grid for demo actions |
| `.demo-result` | Lightweight result separator |

### Page structure: preferred markup

Most demo pages should read like documentation, with direct `<header>` and `<section>` children (the router automatically wraps the fragment in `<nui-page class="content-page ... page-<slug>">`):

```html
<header>
    <h1>My Component</h1>
    <p class="lead">One-sentence value proposition.</p>
</header>

<section>
    <h2>Basic Usage</h2>
    <p>What it is, when to use it.</p>

    <nui-code>
        <script type="example" data-lang="html"><!-- Example --></script>
    </nui-code>

    <div class="demo-area">
        <!-- Live example -->
    </div>
</section>
```

### CSS rules

**Shared vs page-scoped:**
- Shared patterns: add a global class in `Playground/css/main.css`
- One-off needs: scope under `.page-<slug> ...` in `Playground/css/main.css` (the router adds `page-<slug>` directly to the `<nui-page>` element)

**Theme variables:**
- Use existing CSS variables from `NUI/css/nui-theme.css`
- Do not hard-code new colors/fonts/shadows

**Inline styles policy:**
- Allowed: Dynamic styles from JavaScript, transitions for JS-driven animations
- Avoid for new content: Inline layout, colors/backgrounds, sizing, `<style>` blocks in fragments

### Adding a new demo page (checklist)

1. Create `Playground/pages/<group>/<name>.html`
2. Add navigation entry in `Playground/js/main.js`:
   - `href: '#page=<group>/<name>'`
3. Author top-level sections as direct children (`<header>`, `<section>`, `<footer>`) — do NOT add an outer `<div>` wrapper
4. If page needs JavaScript:
   - Add `nui.registerPage()` to `Playground/js/page-init.js`
   - Use `init(element, params, nui)` and attach `element.show/element.hide` if needed

### Common pitfalls (LLM guardrails)

- Do not assume a page script reruns on navigation; it runs once because pages are cached
- Do not attach global listeners on `document` from a page unless you also remove them in `element.hide`
- Use `element.querySelector(...)` for all DOM access inside page scripts
- When importing NUI modules from a page fragment, use paths relative to `Playground/index.html`

## Background

This library builds upon the original NUI library (see `reference/` directory), incorporating proven patterns and examples:

- `reference/nui` - Original Library source code
- `reference/000b_ui_playground` - Examples and Usage Patterns
- `reference/ui_screenshots` - Visual reference for component design

## Reference

- `NUI/docs/` - Architecture decisions and design docs
- `README.md` - Project overview
