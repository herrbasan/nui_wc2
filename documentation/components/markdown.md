# nui-markdown

## Design Philosophy

This component transforms Markdown into semantic HTML using the platform's built-in capabilities without pulling in heavy external libraries. It provides a lightweight, web-focused parser that covers the most common documentation needs while maintaining excellent performance. Furthermore, it cleanly integrates with other NUI components, mapping Markdown code blocks directly onto `nui-code` and Markdown tables onto `nui-table`.

## Declarative Usage

The most robust way to provide static Markdown content to the component is utilizing a `<script type="text/markdown">` unexecuted block. This ensures that HTML parsing does not prematurely butcher code samples or HTML-looking tags before the Markdown converter catches them.

```html
<nui-markdown>
<script type="text/markdown">
# Heading 1

**Bold** and *italic* text.

```javascript
console.log('Hello World');
<\/script> <!-- Note: escape closing script tags! -->
</script>
</nui-markdown>
```

Alternatively, you can fetch Markdown from an external `.md` file using the `src` attribute:

```html
<nui-markdown src="../path/to/document.md"></nui-markdown>
```

> **Critical Note on Escaping:** Inside a `<script type="text/markdown">` block, any `</script>` sequence must literally be escaped as `<\/script>`. This physically prevents the browser's HTML parser from interpreting it as the end of the markdown script element.

### Supported Syntax

The built-in parser supports:
- Headers (H1-H6)
- Bold, italic, strikethrough
- Lists (ordered and unordered, tight or loose, nested by indentation)
- Links
- Code blocks (fenced and inline)
- Tables (an escaped `\|` inside a cell is a literal pipe, never a column boundary)
- Blockquotes
- Horizontal rules
- Images
- HTML comments (removed, as in every other Markdown renderer)

**Fenced code:** follows CommonMark's fence rule — a fence opened with N backticks is closed by a run of **at least** N, and the closing line carries no info string. So a code block can itself contain a fence, which is how a Markdown example is shown: `````md` wrapping a ```` ```js ```` block. Only the first word of the info string is treated as the language; the rest (a title, for instance) is preserved and ignored. A fence is always its own block and never nested in a paragraph, so a line after a closing fence renders as a paragraph whether or not a blank line separated them.

**Comments:** an HTML comment is dropped from the output, matching GitHub, VS Code and Obsidian, where comments are invisible. This also means structured-comment formats — MD-Blocks directives such as `<!-- mb:block -->` — never reach the page: a structure-aware renderer consumes them from the source before calling the converter. A comment inside fenced or inline code is content and stays literal. An unterminated `<!--` is left visible rather than swallowing the rest of the document.

**List notes:** Blank lines between items (loose lists) keep items in a single list. Indent a marker under an item to nest a sub-list. This holds for the streaming API too — chunks that split a list across `\n\n` boundaries are held in the live region until the list ends, so numbering never restarts mid-list.

**Line breaks:** a single newline inside a paragraph is a SOFT break, and CommonMark says the reader's width decides it — the text reflows instead of breaking where the author typed it. A HARD break is explicit: end the line with two or more spaces, or with a backslash, and the break is kept. (Markdown's two-space rule is invisible in an editor, so the backslash is the more reliable of the two.) Code blocks and inline code keep their newlines literally, whatever the width.

A document that was written with hard-wrapped prose and relies on the wrapping being preserved — a poem, an address, an ASCII table — needs `white-space: pre-line` on its container, or explicit hard breaks. That is author-supplied CSS, not a renderer mode: the renderer has one behaviour.

### YAML Frontmatter

A leading `---`-fenced YAML block (as used by Jekyll, Hugo, Astro, etc.) is detected and handled specially instead of being mangled into horizontal rules.

```yaml
---
title: "The Abyss Gazes Back"
slug: the-abyss-gazes-back
lang: en
created: 2026-07-25
modified: 2026-08-12
authors:
  - id: david-a-renelt
    role: human
  - id: kimi-k3
    role: editor
tags:
  - ai
  - nietzsche
  - purpose
series: null
summary: "A one-line summary rendered as a distinct field."
---

# The Abyss Gazes Back

Body text follows the metadata card.
```

**Rendering modes** (attribute `frontmatter`, default `collapsed`):

| Value | Behavior |
|-------|----------|
| `collapsed` | **Default.** Render the metadata card inside a closed, subtle `<details>` disclosure, so it does not intrude on the body. |
| `show` / `open` | Render the metadata card above the body, always visible. |
| `strip` | Remove the frontmatter entirely; only the body renders. |
| `false` | Disable handling; the block renders as-is (legacy horizontal-rule behavior). |

```html
<!-- Default: metadata card inside a closed disclosure -->
<nui-markdown src="post.md"></nui-markdown>

<!-- Always visible -->
<nui-markdown src="post.md" frontmatter="open"></nui-markdown>

<!-- Strips the frontmatter -->
<nui-markdown src="post.md" frontmatter="strip"></nui-markdown>
```

The parsed frontmatter is always exposed as a **data structure** on the element, regardless of render mode:

```javascript
const md = document.querySelector('nui-markdown');
console.log(md.metadata); // e.g. { title: '...', tags: ['ai', 'nietzsche'], authors: [{ id: '...', role: 'human' }] }
```

**Programmatic mode override:** the `frontmatterMode` property takes precedence over the `frontmatter` attribute when both are set (programmatic wins on duplication).

```javascript
md.frontmatterMode = 'open'; // overrides frontmatter="collapsed" attribute
```

**Streaming note:** frontmatter handling applies to static and `src`-based rendering. The streaming API (`beginStream`/`appendChunk`/`endStream`) does not parse frontmatter: streamed text has no beginning, so a leading `---` is treated as a horizontal rule rather than the start of a metadata block. A `frontmatter` mode cannot be set while streaming.

**Supported frontmatter YAML subset:** nested maps, sequences of scalars, sequences of maps, quoted scalars, numbers, booleans, `null`/`~`, inline flow sequences (`[a, b]`), and `#` comments. Non-string keys and complex YAML types (anchors, multi-document, block scalars) are not supported.

### MD-Blocks structure

The converter understands **MD-Blocks** ([spec](https://github.com/herrbasan/md-blocks), v1.3) out of the box, with nothing to enable. MD-Blocks is a superset of CommonMark: structure rides in HTML comments, the content stays plain Markdown, and a document that uses none of it renders exactly as before.

```md
---
title: A document
---

<!-- mb:block repeat=header -->
**Deck Title**
<!-- mb:/block -->

Plain Markdown is content.

<!-- mb:block preset=note -->
A note. The label word is authored here, never injected.
<!-- mb:/block -->

---

<!-- mb:columns weights=[2,1] -->
<!-- mb:col -->
Left.
<!-- mb:col preset=card -->
Right.
<!-- mb:/columns -->

<!-- mb:block repeat=footer -->
*Confidential — 2026*
<!-- mb:/block -->
```

| Construct | Renders as |
|-----------|------------|
| `<!-- mb:main id= preset= -->` | Starts a new **main** chrome scope (`<main class="nui-blocks-main">`). A document with no `mb:main` has one implicit main. `mb:main` is a **break**, not a container: it ends where the next one begins or at end-of-document (there is no closing `mb:/main`). An opening marker annotates the implicit main. |
| Root-level `---` | The next **section** (`<section class="nui-blocks-section">`). A break is internal structure, so it is **not drawn by default**; `show-breaks` on the element (or `markdownToHtml(md, { separators: true })`) draws a **labelled, numbered divider** at each boundary — `Slide 2 of 12` — because the point is an author looking for where the slides split, and a bare rule only says a break is somewhere. Pass a noun to name the unit on a document that is not a deck: `show-breaks="Section"` or `{ separators: 'Section' }`. The divider is a **sibling** of the sections, never a slide, so a surface renderer never meets it; its label rides in `data-label` + `::after` (with an `aria-label` for screen readers) so it never enters the document's own text. |
| `<!-- mb:section id= preset= -->` | Attributes for the section it appears in. |
| `<!-- mb:block -->` … `<!-- mb:/block -->` | `<div class="nui-blocks-block">`. |
| `<!-- mb:block repeat=header\|footer -->` | **Repeating chrome template.** Extracted from sections and emitted once per main scope into `<header class="nui-blocks-chrome nui-blocks-chrome-header">` or `<footer class="nui-blocks-chrome nui-blocks-chrome-footer">`. A section holding only chrome templates is not emitted as a blank surface. Profile renderers (like `nui-slides`) clone chrome onto each surface. |
| `<!-- mb:columns -->` / `mb:col` / `mb:/columns` | `<div class="nui-blocks-columns">` grid. Column count comes from the number of `col` markers; `weights` sets the ratio. Stacks in source order on narrow screens. |
| `<!-- mb:var name= value= -->` | **Surfaced as data.** Rendered as a `<dl class="nui-blocks-var">` data card at the position it was authored: the name in monospace, a `value=` scalar beside it, and a fenced `json`/`text` payload pretty-printed through `<nui-code>` (highlighted and copyable). A collection renderer reads `section.vars` and emits nothing here. |
| Media block | A block whose **first node** is an image (including empty alt text `![](...)`), image list, or media link becomes `<figure>` + `<figcaption>`. Everything after the media is the caption. `kind` is inferred from the extension. |
| `icon=` attribute | `preset=image:icon` with `icon=<path>` injects a decorative badge from the directive, so generic previews show clean prose with no stray image line. |
| `preset=narration` | **Delivery text — spoken, not shown** (spec §5.2). The block renders as `<aside class="nui-blocks-block nui-preset-narration">`. A **reading** renderer surfaces it — labelled (a `::before`, so the block's own words stay verbatim in `textContent`) and set apart; a **surface** renderer withholds it (`nui-slides` hides it by CSS, while the words stay in the DOM for a delivery function to read per slide). Any number may sit in one section, and source order is delivery order. The block carries a play/stop control by default, wired to the browser's own speech synthesis — see *Narration and the Delivery Channel* below. |
| `preset=link` / `preset=link:cta` | An **action row**: the block is a `<nav>` and the links are its direct children (`<nav><a>…</a><a>…</a></nav>`). The Markdown list — or the single paragraph a lone link produces — is dropped, because the family owns the output element and the authored shape is not the output shape. Row spacing comes from the container's flex gap, so an action row is never announced as "list, 2 items". A block mixing prose with links is left as authored. |
| `preset=gallery:slideshow` | A **rotating gallery**: the plates crossfade one at a time (default 5 s per plate, `slide-duration` attribute on `<nui-markdown>` overrides in ms). In a **cover section** this is the DEFAULT for a multi-plate gallery — `preset=gallery:row` is the explicit opt back into the static even row. Rotation is an enhanced-renderer layer, not spec law — without enhancement the list keeps its static even-row layout. Pause is built in (WCAG 2.2.2.2): a quiet toggle button, plus auto-pause on hover, focus-within, and offscreen; `prefers-reduced-motion` never auto-advances. A single plate is static, not a show. |
| Refused media destination | A destination the trust boundary (§8: executable schemes, protocol-relative URLs, drive paths — plus `null` from `setMarkdownImagePolicy`) refuses **never becomes a request**. It renders as `<span class="nui-md-media-rejected">` holding the alt text, with the destination and reason on `data-refused-destination` / `data-refused-reason` and a `title`, plus a console warning. This is §7's *"renderer warning, source reference retained"*: a refusal has to be distinguishable from a mistyped path, which renders as an ordinary `<img>` and fails as a broken image. |
| Failed media asset | A **permitted** destination that fails at fetch time (404, ORB block, dead host) is caught post-injection: the `<img>` is replaced by `<span class="nui-md-media-broken">` carrying the alt text, `data-broken-destination` and a `title`, plus a console warning (issue #36 — a missing asset used to be indistinguishable from a renderer bug). Wired by `util.enhanceBrokenMedia(root)`, which the component calls on every render and at stream end; self-injectors of `markdownToHtml` output call it after injection, same contract as `util.enhancePlayers`. |

`id` becomes an anchor target, `preset` a `nui-preset-*` class, and `label` is editor-only and never rendered. A preset is `family[:modifier[:variant]]` — the family sets the semantic element and class, each further segment adds a `nui-variant-*` / `nui-size-*` class, and a renderer that does not know a segment drops it rather than failing.

**The open `data:` namespace reaches the element.** Any `data:<key>` attribute a document authors is stamped onto the rendered element as `data-<key>` — `data:align=center` becomes `data-align="center"` — so a document can drive its own presentation through CSS. This is what makes alignment possible: text takes `left | center | right`, a container takes `top | middle | bottom` (the `nui-slides` spellings `start | center | end` are accepted too), and the theme applies them. The key is re-validated at render time because a renderer may be handed attributes that never went through the parser, and a document that authors none renders exactly as before.

**Chrome scopes and surfaces:** A document is one or more mains. Chrome (headers, footers) is authored once on the main and emitted on `<main>`. Surface renderers like `nui-slides` (in `NUI/lib/modules/nui-slides.js`) turn each section into a distinct slide surface and repeat the chrome onto every slide.

**Scope.** Only the rendering half of the spec is implemented. The editor contract — §6.1 chunking, §6.2 `kind` stamping, §7 validation, §8 round-trip — is deliberately out of scope; a validator or editor owns those.

**Consequences worth knowing:**

1. A root-level `---` can no longer be a horizontal rule, exactly as the spec's §9 records. Inside a `block` or `col`, `---` is an ordinary `<hr>`.
2. A directive inside fenced or inline code stays literal, since directives are recognised from the Markdown block structure and never by text replacement.
3. Blank and comment-only regions are filtered out, so file-header comments or pure chrome blocks do not produce blank leading surfaces.

## Raw HTML, and documents that need a real origin

`nui-markdown` renders **Markdown only**, and raw HTML inside a document is **escaped, not
executed** — `<b>`, `<script>`, `<iframe>` and `<a href="javascript:…">` all come out as
text. That is measured, not a policy statement: `markdownToHtml('<script>…')` returns
`<p>&lt;script&gt;…&lt;/script&gt;</p>`. A document handed to this element therefore cannot
run code in your page, and the element offers no path to display a stored `.html` file.

If a caller must display HTML — a local-first viewer whose job is "open whatever the user
picked" — the only safe pattern is an `<iframe sandbox="allow-scripts">` **without**
`allow-same-origin`. That gives the frame an opaque origin, and the price is real:

| Inside the sandbox | Effect |
|---|---|
| `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` | throw `SecurityError` |
| `fetch()` / `XMLHttpRequest` to relative or cross-origin URLs | CORS-restricted |
| `parent` / `top` access, `contentDocument` from the host | blocked in both directions |

The consequence to state to the user is that **a stored-origin document is not that
document any more**: a saved copy of a page that used to store state or call a local server
renders blank or half-working, and nothing in the frame can explain why. That limit belongs
in the caller's UI, not only in this file.

The honest fallback — and the one a desktop shell would take anyway — is to open the file
**externally**: `window.open(url)` on the web, `shell.openExternal(path)` under Electron.
NUI deliberately ships no "render this HTML here" mode, because doing it safely means
sandboxing it and doing it usefully means not sandboxing it; that decision belongs to the
host that knows what it is opening.

## Responsive Behaviour

For **structured MD-Blocks documents** the element is a **query container** named `doc`
(`container: doc / inline-size`), and the MD-Blocks responsive rules are written against
it rather than against the viewport. A full-bleed section, a floated media block
(`preset=image:left|right`), a mosaic or row gallery and a multi-column grid all collapse
according to **the width of the surface the document is rendered into**, not the width of
the window.

That matters anywhere a document lands in something narrower than the window: a CMS
column, a sidebar, an editor's resizable preview pane. Against the viewport those places
got the desktop layout at every width, since a viewport query cannot see a container.

- Nothing to configure when you use the element — a render that contains blocks structure
  (a `nui-blocks-main` / `nui-blocks-section`) gets the `.nui-md-document` class, which is
  what carries the container.
- **Plain Markdown never becomes a container.** `container-type: inline-size` implies
  inline-size containment: during shrink-to-fit sizing a contained element measures *as if
  empty*, collapsing the host to min-content — chat bubbles went narrow-tall slivers before
  this was gated (#52). Plain documents have no `.nui-blocks-*` descendants, so no
  `@container doc` rule can ever apply to them; they keep normal intrinsic sizing.

- **A structured document inside a shrink-to-fit host collapses too.** The list of such
  hosts is longer than absolutely-positioned, floated and inline-block: a **flex or grid
  item sized to content** (a chat bubble with `max-width` and no definite `width`, a card,
  a sidebar slot) and a `width: fit-content` wrapper all size the same way, and they are
  the *most likely* host for a document. Measured in a 400px flex row:

  | host | bubble width |
  |---|---|
  | plain Markdown | 288px |
  | structured document | **0px** |
  | structured document, `width: 100%` on the host | 340px |
  | structured document, `min-width: 100%` on the host | 400px |

  The remedy is a **definite inline size on the host**, not on the element:
  `.chat-message:has(nui-markdown.nui-md-document) { width: 100%; }`. `max-width` alone
  does not help — it caps a size that containment has already reduced to nothing.

- **If you render the output yourself** — calling `util.markdownToHtml` and injecting the
  HTML, the way `util.enhancePlayers` is documented for — you are outside the container and
  will get the widest layout. Put `container: doc / inline-size` on your own wrapper to
  opt in.

  ⚠️ **That wrapper is not a fix for a shrink-to-fit host.** Moving the container from the
  element to a wrapper moves the collapse with it: containment on *any* ancestor makes the
  shrink-to-fit host measure as if empty. Measured: 0px with the container on the element,
  **0px with it moved to a wrapper**. Only a definite inline size on the host resolves it.

## Document Column Geometry

A structured document renders as a **column**, and the host tunes it with three custom
properties. Each names one axis, and they are deliberately applied to *different*
elements so that none can overwrite another — `padding` holds a single value, so an inset
and a component's own padding cannot both live on the same element:

| Custom property | Axis | Default |
|---|---|---|
| `--nui-md-content-maxwidth` | the column width, **including** its gutters | `--space-page-maxwidth` |
| `--nui-md-content-gutter` | the inset between the container edge and the column | `0` |
| `--nui-md-content-margin` | alignment — `auto` centres the column, `0` makes it flush left | `auto` |

The inset and the measure reach the content through the document's own structure, never
through a block's padding, so a card's or a quote's own padding is never in competition
with them: the card's **box** lands on the column and its content sits inside it.

Set `--nui-md-content-gutter` when you place `<nui-markdown>` outside the element that
normally supplies the page's inset — a `breakout` child, for example, or any container
with no padding of its own. **Raise it, because at `0` the column's only inset is the
slack `margin-inline: auto` leaves around the measure, and that slack collapses to nothing
as soon as the container is as narrow as the measure.** Leave it at `0` when the container
already has padding, or the document will be inset twice.

Set `--nui-md-content-margin: 0` to align with a container that is flush left rather than
centred — otherwise the column floats to the middle of the container and stops matching
the page's own text.

Internally a section may contribute its own inset (a `band` does); the two resolve to the
larger of the pair, so a section can never pull its content off the column.

## Programmatic Usage

### Dynamic Assignment

You can pass content directly to the internal utility function to convert text without component attachment:

```javascript
const mdHtml = nui.util.markdownToHtml('# Hello\n\nParagraph');
document.getElementById('target').innerHTML = mdHtml;
```

The second argument controls frontmatter handling: `markdownToHtml(md, { frontmatter: 'show' | 'strip' | false })`. Structured editors can additionally opt into `markdownToHtml(md, { sourceMap: true })`: the real rendered main, sections, blocks, columns, vars and prose-run roots then carry deterministic `data-mb-path` attributes that resolve into `parseBlocks(md)` (`m0/s1/n2`, with `/col0/n1` inside a column). Chrome blocks keep their original source paths. Paths are opt-in—default output is unchanged—and a document with no MD-Blocks structure stays plain and unstamped. Lower-level utilities are also exposed:

```javascript
nui.util.parseFrontmatter(md);   // { raw, data, content } | null
nui.util.parseYaml(src);         // object
nui.util.renderFrontmatter(data);// HTML string | null
```

### Outside a Browser

The renderer does not need the DOM, so it is a separate module — `NUI/markdown.js` — that `nui.js` imports. A Node or SSR consumer can import it directly and get the same HTML:

```javascript
import { markdownToHtml } from './NUI/markdown.js';

const mdHtml = markdownToHtml('# Hello\n\nParagraph');
```

It exports `markdownToHtml`, `parseBlocks`, `serializeBlocks`, the YAML and frontmatter helpers, and the three media hooks (`setMarkdownImagePolicy`, `setMarkdownMediaTrust`, `setMarkdownImageRewrite`). The hooks have one state holder: setting one through the module and through `nui.util` is the same setting, so an app that configures a hook in the browser and a server that renders the same document share one rule.

The browser-side enhancement passes — the slideshow, the players, the narration controls, the broken-media markers — are not part of that module: they need elements to attach to, so they run after the HTML is injected (`nui.util.enhanceSlideshows`, `enhancePlayers`, `enhanceNarration`, `enhanceBrokenMedia`).

### Media Destinations and the App Boundary

An app embedding rendered Markdown usually owns two questions the renderer cannot answer alone: *which origins are trusted*, and *how a host alias maps to a same-origin proxy path*. Both are app-level hooks, so they are set once and forgotten:

```javascript
// Rewrite: canonicalize every spelling of a storage origin to one proxy path.
// Runs BEFORE the policy check, so the trusted URL is what gets requested.
nui.util.setMarkdownImageRewrite((url) => url.replace(/^https:\/\/storage\./, '/storage/'));

// Policy: fn(url) → boolean. False means "never request this".
// null (unset) allows everything the trust boundary already passed.
nui.util.setMarkdownImagePolicy((url) => url.startsWith('/storage/'));
```

The two hooks are independent, and their effects differ in kind: a **rewrite** changes where a permitted asset comes from, a **policy** refusal changes what the reader sees. A refused destination renders as `.nui-md-media-rejected` (see the table above) rather than silently degrading to alt text, so a document the app has gated can be audited from its own output instead of from the console.

### Narration and the Delivery Channel

A `preset=narration` block (spec §5.2) is **delivery text** — a TTS script, a read-aloud pass, a presenter's line. The format owns no playback; the component ships a standing implementation so nothing has to be wired before it works:

- **By default**, the play button speaks the block with the browser's **Web Speech API** (`speechSynthesis`). No endpoint, no configuration, no host wiring — where the API exists, a narration block is playable as soon as it renders. Only one block speaks at a time; starting another stops the first.
- **The voice is chosen, not inherited.** The platform's first entry is often a dated SAPI voice or a novelty voice, so the picker ranks: document language (`<html lang>`, else `navigator.language`), then the quality markers platforms publish (`Natural`/`Neural`, `Premium`/`Enhanced`, Google voices), then known narrator names, then local voices (they keep working offline). `nui.util.pickSpeechVoice(lang?)` returns the same choice — useful for logging, or for an app that wants to apply it to its own engine call.
- **Two voice families exist, and the host decides which you see.** `localService: true` is an on-device voice (Windows SAPI, macOS system voices); `false` is the browser's own cloud voice (Chrome's “Google …”, Edge's “… Online (Natural)”). An embedded Chromium — VS Code's built-in browser, WebView2 — exposes the on-device set only, so a list of nothing but “Microsoft …” is the host, not a missing feature. Full Edge adds hundreds of Natural voices; full Chrome adds Google voices when online.
- **An app with a TTS service replaces it** — registering a function is the whole contract:

```javascript
// fn(text, blockEl, buttonEl) -> { stop, done? } | stop function | null
// `text` is the block's own words, verbatim. `done` is a Promise resolved when
// playback ends; return it and the button resets to Play by itself.
nui.util.setMarkdownSpeech((text) => myTtsEndpoint(text));
```

```javascript
// Keep the platform voice as the fallback:
nui.util.setMarkdownSpeech((text) =>
  hasEndpoint() ? myTtsEndpoint(text) : nui.util.browserSpeech(text));
```

- **`setMarkdownSpeech(null)` removes the control** entirely (a print view, a transcript, an app that handles delivery elsewhere). **`nui.util.resetMarkdownSpeech()`** restores the built-in browser default — the way back after an app has replaced it.

**The Playground demonstrates the app path.** Its right-hand settings pane (gear icon) lists the voices the browser reports, previews them and applies voice + rate — through `nui.util.setMarkdownSpeech`, the same seam an application uses for its own TTS service. Nothing in that pane is private to the demo: `Preview` auditions without applying, `Use voice` installs, `Reset to default` calls `resetMarkdownSpeech()`, and the choice persists in `localStorage`.

With a speech function available, each narration block gets a play/stop button, created by the enhancement pass (never in the markup). The control's label — `"Narration"`, drawn with `::before` — is CSS content and never enters `textContent`, so the string handed to your function is exactly the authored words. Layout is words too: a soft line break in the source and a paragraph/list-item boundary arrive as a line break, so `slide,and` and `oneTwo` cannot happen; runs of spaces collapse and the result is trimmed. The same extractor is public as `nui.util.narrationText(el)` — `nui-slides` uses it for `narration()` and `nui-slide-change.detail.narration`, and an app should use it rather than reimplementing the walk. A caller that offers its OWN control speaks through `nui.util.speakMarkdown(text)` (invokes the registered hook, returns its `{ stop, done }`), and checks `nui.util.hasMarkdownSpeech()` before offering the control at all — that is exactly what `nui-slides`' speaker-notes strip does. Self-injectors of `markdownToHtml` output call `util.enhanceNarration(root)` after injection, the same contract as `util.enhancePlayers` and `util.enhanceBrokenMedia`; call it again after registering the function to attach controls to already-rendered documents.

### Streaming API for AI/LLM Applications

For AI applications, the component offers block-level incremental rendering to eliminate UI thrashing. It writes stable text out to a fixed DOM tree while updating only the currently active text block.

| Method | Parameters | Description |
|--------|------------|-------------|
| `beginStream()` | none | Initializes the internal text buffers and streaming containers. Clears current content. |
| `appendChunk(chunk)` | `chunk: string` | Pushes the incremental text chunk into the buffer. Parses the current tree boundary incrementally. |
| `endStream()` | none | Finalizes the stream, flushes the final buffers out to the stable DOM container, and seals the block. |

**Example:**

```javascript
const md = document.querySelector('nui-markdown');

md.beginStream();

// As chunks arrive via Server-Sent Events / EventSource / WebSocket
md.appendChunk(chunk);

// When connection completes
md.endStream();
```