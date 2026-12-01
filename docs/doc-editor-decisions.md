# nui-doc-editor â€” Usage Patterns & Decision Log

Working record of what has been built and every UX pattern settled through hands-on
feel-checks. Goals live in [`docs/wysiwyg-editor-implementation-plan.md`](wysiwyg-editor-implementation-plan.md).
New entries append at the bottom.

---

## 2026-11-29 â€” Baseline built (Slices 1â€“3)

Live experiment route: `#page=experiments/doc-editor` (dark mode by default).

### Files

| Path | Role |
|---|---|
| `NUI/lib/modules/nui-doc-inline.js` | DOM-free run model (`normalizeRuns`, `toggleMarkInRange`, `clearMarksInRange`, `runsToMarkdown`), logical block+offset selection save/restore (direction-preserving), canonical CommonMark `domToMarkdown`, and `sanitizePastedHtmlToMarkdown`. |
| `NUI/lib/modules/nui-doc-commands.js` | Command catalogue (`DOC_COMMANDS`), ranked `/` filter, `parseSlashTrigger`, `detectSelectionExtent`, single-block / whole-container / multi-block transforms, list `indentListItem` / `outdentListItem` / `outdentWholeList`, `moveTopBlock`, `deleteBlock`, `setCodeLanguage`. |
| `NUI/lib/modules/nui-doc-layout.js` | Central bounded-containment policy, source-path/raw-line context, normalized baseline, layout-aware loss-reporting serializer, and new-node metadata contract. |
| `NUI/lib/modules/nui-doc-editor.js` | `<nui-doc-editor>` custom element (`load`, `serialize`, `undo`, `redo`, `destroy`), unified undo/redo stack restoring DOM + selection, floating toolbar, link bar, gutter `+`/pencil, `/` palette, band handles (`â‹®â‹®`/`Ã—`) with drag-reorder, semantic paste, and block-escape key handling. |
| `NUI/css/modules/nui-doc-editor.css` | All editor chrome styles (theme variables from `NUI/css/nui-theme.css` only, host-replaceable, reduced-motion safe). |
| `Playground/pages/experiments/doc-editor.html` | Demo surface + live Markdown export + round-trip rendered check (wired in `Playground/js/main.js` and `Playground/js/page-init.js`). |
| `test/doc-inline.test.mjs` | Zero-dependency Node regression suite (`113/113` passing; `test/markdown.test.mjs` `35/35` passing). |
| `test/doc-layout.test.mjs` | DOM-free containment, source-path, raw-line and attribute checks (`27/27` passing). |
| `test/nui-doc-layout.test.html` | Real-DOM untouched/edited round-trip, chrome, columns, new structure and media checks. |

---

## Settled Usage Patterns (do not regress)

### 1. Container & visual contrast
- **Outline-only host, no fill:** `nui-doc-editor` uses a subtle `--border-shade2` hairline outline with a transparent background. Filling it with `--color-base` matched the floating toolbar's own `--color-base` fill and killed contrast.
- **Fixed inner gutter lanes:** `padding-inline: var(--nui-space-triple)` reserves dedicated left and right lanes inside the host so `+`, the pencil, `â‹®â‹®` drag, and `Ã—` delete never overflow, clip, or overlap text.
- **Neutral editing state, hue only on action:** same rule as `nui-table-editor` â€” resting chrome is neutral (`--color-shade4` / `--text-color-dim`); `--color-highlight` appears only on drag hover / drop line, `--palette-alert` only on delete hover.

### 2. Intent-driven chrome matrix

| User intent / extent | Left gutter | Right gutter | Floating bar | Structure frame |
|---|---|---|---|---|
| **At rest (unfocused)** | â€” | â€” | â€” | â€” |
| **Caret on empty line** | `+` (`add`) â†’ insert menu | â€” | â€” (typing `/` opens the same live-filtered menu at the line) | nearest structure, outlined |
| **Caret in non-empty block** | quiet pencil (`edit`, 55% opacity) | â€” | **none** while typing; clicking pencil opens parent-block controls **above the whole block** | nearest structure, outlined, wearing its `â‹®â‹®` / `Ã—` bands |
| **Caret in a table cell (or a table range)** | â€” | â€” | â€” | **none** â€” the table component owns cell chrome |
| **Partial text selection** | â€” | â€” | Inline bar (`B I S code link unlink? clear`), anchored close to the **focus end** of wide selections | â€” |
| **Whole block / whole list selected** | `â‹®â‹®` drag grip (when >1 top block) | `Ã—` delete | Inline + parent-block controls (code block shows `lang` + `Exit` only) | â€” (the selection owns the bands) |
| **Multiple blocks selected** | â€” | â€” | Inline + container transforms (`â€¢`, `1.`, `âž`, `P`) | â€” |
| **Divider (`<hr>`) selected** | `â‹®â‹®` drag grip | `Ã—` delete | â€” | â€” |

### 3. Key UX rules learned from feel-checks
- **Never float a toolbar on collapsed cursor placement.** It covers the lines immediately above the caret (e.g. sibling list items) and fights reading/editing. Parent-block controls open on demand from the quiet left-gutter pencil and anchor above the whole top-level block; they stay open across repeated clicks (like indent/outdent) and close on typing, moving blocks, `Esc`, or outside click.
- **Proximity over centering.** Centering a floating toolbar over a wide selection pushes it needlessly far from where the cursor just stopped. Anchor near the selection's **focus end** (Lâ†’R lands right, Râ†’L lands left); center only on narrow selections.
- **`+` means add, pencil means edit, `â‹®â‹®`/`Ã—` means move/delete.** Don't reuse `+` on non-empty blocks to open transforms.
- **Whole-selection operations apply to the whole container.**
  - Whole nested list â†’ Bulleted/Numbered converts **every nested level** recursively and keeps the whole list selected.
  - Whole nested list â†’ `<` (Outdent) decreases every nested item's depth by 1 (clamped at root, disabling `<` once flat) â€” never turns the first item into a paragraph. `P` handles unwrapping to paragraphs.
  - Multi-paragraph selection â†’ offers `â€¢`, `1.`, `âž`, `P` so writing paragraphs first and converting them to a list works in one click.
- **Void blocks (`<hr>`) must be first-class selectable.** Chromium's UA `overflow: hidden` on `<hr>` clips pseudo-elements, so set `overflow: visible` and use `::before` for a generous invisible vertical hit target + subtle neutral selected band. Also reachable via keyboard (`Backspace` from offset 0 of the next block, `Delete` from the end of the previous block).
- **Never trap the caret in any block state.**
  - `Backspace` at offset 0 unwraps `<blockquote>` and `H1â€“H6` to `<p>` and exits empty `<li>` / empty `<pre>`.
  - Enter inside a non-empty blockquote splits/creates a paragraph **inside the same quote**, preserving inline marks; Shift+Enter inserts a same-paragraph line break. Enter on an empty quote paragraph exits to a paragraph outside, so Enter twice at the end creates a paragraph and then leaves. Double-`Enter` / `Ctrl+Enter` at the end of `<pre><code>` breaks out to a `<p>` below (stripping the trailing empty newline from `<pre>`).
  - Deleting all text inside a blockquote removes the ghost `<blockquote>` shell.
  - Always maintain an invisible empty landing paragraph (`p[data-nde-trailing]`, omitted from Markdown when empty) at the bottom of the surface so there is always space below blocks to click, type, or start selecting upward.
- **List `Tab` / `Shift+Tab` without a WCAG 2.1.2 keyboard trap.** Intercept `Tab` / `Shift+Tab` **only** inside `<li>` (paragraphs keep normal focus navigation). Pressing `Esc` then `Tab` inside an `<li>` passes `Tab` through so keyboard users can always leave the editor (`aria-description` announces this).
- **Style-preserving semantic paste.** Pipe pasted `text/html` through `sanitizePastedHtmlToMarkdown()` â†’ `markdownToHtml()` so bold/italic/strike/code/links/headings/lists/quotes survive while foreign styles, scripts, and unsafe URLs vanish. Unwrap Google Docs' `<b style="font-weight:normal">` outer wrapper and promote CSS-styled `<span>`s. Single-paragraph paste inserts inline without splitting; multi-block paste inserts/splits cleanly; `<pre>` paste stays verbatim plain text.

### 4. Browser & DOM gotchas caught during verification
- **Cancel `mousedown`, not `pointerdown`, on toolbar buttons.** Cancelling `pointerdown` suppresses compatibility mouse events so `click` never fires.
- **Empty text nodes suppress `<br>` placeholders.** After deleting `/h2` from a paragraph, strip empty `Text("")` nodes before checking `if (!target.firstChild)` â€” an empty `<h2></h2>` with no `<br>` collapses to 0 height and Chrome jumps typed text into the next paragraph.
- **`range.insertNode('\n')` inside `<pre><code>` splits the text node**, leaving an empty `Text("")` sibling so trailing-`<br>` detection fails and Chrome collapses the newline. Normalize `<code>` to a single `Text` node plus trailing `<br>` when ending in `\n`.
- **Flip menus against viewport height minus app chrome**, not against host `top = 0`, and size `max-height` so the full command palette fits without an unnecessary scrollbar.
- **Dark mode for all experiments and probes.** Never flash bright white test pages.

---

## 2026-11-29 â€” Slice 4: embedded tables

- **`/table` inserts a real rendered table.** The command creates a three-column grid with a header and two body rows, replaces an empty block or lands below a non-empty one, and focuses the first header cell. The trailing landing paragraph remains the way past a table at document end.
- **One GFM serializer.** `NUI/markdown.js` exports `tableToMarkdown(table, cellToMarkdown?)`, shared by `nui-table-editor` and the document editor. The document host supplies its inline-run serializer, so bold, italic, strike, code and links survive. Pipes are escaped, newlines flatten to spaces, ragged rows pad to the grid width, and a headerless table emits GFM's required empty header. Missing alignment serializes as `---`; explicit left/center/right become `:---`, `:---:` and `---:`. The renderer now restores those delimiters as `data-align`.
- **The table is still the model.** `setupTableEditor(table, { editable: false, chromeHost: chrome })` enhances each table in place. The host makes cells editable/focusable; the nested component owns cell/range gestures and its keyboard walk. Its overlay lives in document chrome, never inside the serialized surface.
- **History stays host-owned.** Cell typing uses the surface's existing debounced history. A structural `nui-change` pushes one host snapshot; if cell input was still pending, the typing and structural action deliberately form one undo step because the event arrives after mutation. Snapshots strip selection/editability residue. Undo/redo destroys every old table instance before replacing `innerHTML`, then re-enhances the restored tables, so no document listeners or overlays are orphaned.
- **Object selection, not cell conversion.** Selecting all text in one cell is always inline editing, never a table-object selection. Inline text selection closes the table toolbar so the two cannot compete for clicks; collapsing back to a cell restores table controls. The table emits `nui-selection-change` with `wholeTable` and `duringGesture`; when a cell-range drag covers the whole grid, the document waits for pointer-up and converts it to an object selection. Selecting across all cells, or using Backspace/Delete at an adjacent prose boundary, therefore shows only the neutral outline and `â‹®â‹®`/`Ã—` bands. Multi-block prose transforms refuse a span containing a table instead of dissolving its cells into paragraphs or list items. Inline formatting remains available in cells and across a prose/table selection.
- **No new keyboard trap.** Table Tab/Shift+Tab cell walking remains intact. Because the outer editing host retains DOM focus, host-owned tables listen for keys/paste at that host in capture phase and resolve the caret's cell; standalone tables keep their original event path. `Esc` then `Tab` moves focus beyond the whole document host (including cells and table chrome), so the user can always leave. Slash commands and the document pencil stay out of cells; the table's own selection chrome is the only block UI there.
- **Shared contextual controls.** `<nui-context-toolbar>` owns the pill, compact buttons/inputs, segmented well, separators, open motion and `aria-pressed`/disabled/focus states. Both hosts use the same builders. The table keeps cell selection and band geometry; the document keeps its selection/mode machine and positioning. `open` replaces the old table `.is-active` and document `.is-open` classes. Closed controls use `visibility:hidden`, and the shared button base resets the theme's 2rem minimum.
- **Embedded tables reserve handle space, not toolbar space.** A 30px margin above and below leaves a 24px column band plus a 6px prose gap; the floating toolbar is allowed to overlap. A click in those margins resolves explicitly to the nearest prose block (end above, start below), using a click handler so non-collapsed drag-selection still wins. This prevents Chromium's surface-offset caret from painting against the table edge or dropping typed text into a cell. Multi-cell ranges take precedence over any caret Chromium creates during pointer-up, so they cannot reopen inline chrome.
- Focused regressions: `test/doc-inline.test.mjs` **107/107**, `test/markdown.test.mjs` **26/26**, plus the component registry checks.

## 2026-11-29 â€” Slice 5: bounded layout + faithful source

- **Opt-in renderer source maps.** `markdownToHtml(md, { sourceMap: true })` stamps deterministic `data-mb-path` attributes on the real rendered structure; default output remains byte-identical. Paths follow `m<main>/s<section>/n<node>` and `/col<slot>/n<node>` inside a column. Chrome blocks keep their source node index after being lifted into a main's header/footer. A prose run stamps only its first element; all following unmapped siblings in that run belong to the same source node. Plain unstructured Markdown stays unstamped.
- **One containment policy.** `NUI/lib/modules/nui-doc-layout.js` classifies scopes and is consulted by commands, transforms, paste, selection and reorder. Root/main/section accept document layout; columns contain slots, never content outside a slot; a slot accepts content but no sections or nested columns. An ordinary block accepts Markdown, not structural directives. Quotes accept paragraphs, lists and code only. Reorder and multi-block transforms stay within one parent scope.
- **First-layout transition.** Inserting layout into plain Markdown wraps existing prose in the renderer's implicit main/section and assigns the original md-run path before adding the new node. It does not create a second editor-only document model.
- **Source context, not whole-file normalization.** `createSourceContext()` resolves paths through `parseBlocks()` and original line extents, captures a normalized baseline, and preserves pristine nodes verbatim (including CRLF, frontmatter and final newline). Changed supported nodes regenerate their own directives; unknown attributes and untouched siblings remain exact. `data-nde-kind` / `data-nde-attrs` / preset / weights / name / value describe newly inserted structure.
- **Layout commands and object selection.** `/section`, `/columns`, `/card` and `/image` insert real rendered structures. `/image` asks for a destination and focuses the caption. Clicking media, a card body or a columns gap selects that object for the established move/delete bands. Tables and dividers keep their existing object behavior.
- **Media round-trip.** Changed image/player blocks serialize real Markdown media syntax, including linked posters. Playlists serialize every track as a media-link list item; the runtime player is not emitted as an extra first item. The placeholder pass runs around the existing inline serializer, so a linked image keeps the nested `[![alt](poster)](destination)` form. Changed `icon=` blocks remain the explicit exception: their original bytes are kept and a loss is reported because the destination lives in the directive, not in the Markdown body.
- **Source view + profiles.** `setSourceMode()` exposes the raw source. Leaving without changes preserves history; applying changed source reloads and resets it. `setProfile('web'|'print'|'slides')` changes view state only and throws on unknown profiles. The trailing landing paragraph now lives in the last section of a structured document, never outside its main.
- **API/events.** `isSourceMode()`, `getProfile()`, `nui-profile-change` and `nui-doc-losses` join the existing `load` / `serialize` / history API. Losses are both warned and emitted; unsupported edits never silently become destructive saves.

### Integration traps caught in the live page

- The table command's old `columns` alias shadowed `/columns`; the alias is removed and command ranking has a regression.
- A pristine first section could include the main marker in its raw slice and duplicate it after an edit elsewhere. Section slices now exclude `mb:main`; headers and footers stay on their own sides of content.
- Unwrapping upgraded `<nui-code>` must remove its copy button and transfer `data-mb-path` to `<pre>`. Fence language is read from the inner `<code data-lang>`, so all renderer shapes and later language edits serialize correctly.
- Source-map preparation and baseline capture happen after editable-code conversion, trailing-space placement and table enhancement. Undo back to the initial entry returns the exact loaded source.
- Final review added the non-happy-path cases: an originally empty main now serializes from its live element; chrome in a chrome-only section remains editable; source mode restores the original EOL instead of letting textarea CRLFâ†’LF normalization reset history; pristine trailing hard-break spaces survive; unsafe image input is rejected before any DOM mutation and surfaces `nui-doc-notice`.

### Verification

- `test/doc-inline.test.mjs` **113/113**, `test/doc-layout.test.mjs` **27/27**, `test/markdown.test.mjs` **35/35**, parser and registry suites green.
- `test/nui-doc-layout.test.html` **25/25** real-DOM checks: untouched/CRLF round-trip, residue normalization, prose-run grouping, chrome/multi-main order, columns, new blocks/sections, media/playlists, empty/frontmatter-only insertion, chrome-only sections, hard breaks, source-mode history and reported losses.
- Live Playground checks exercised structured edit â†’ serialize â†’ undo/redo, all four layout commands, source apply/no-change, profile switching, media object delete/undo, inline formatting and table editing inside columns, and refusal of quote tables / nested columns.
- Full navigation sweep: **68 pages**, zero `console.error`, zero `pageerror`, zero qualifying local request failures.
- Focused visual checks covered Web, Print and Slides plus source view, desktop and a 700px viewport: no horizontal overflow, stacked readable columns, and slide canvases that grow instead of clipping. Slide numbers are CSS counters and never enter Markdown. Fresh reload remains byte-identical through profile switches and source on/off.

### Remaining boundary

Changed `icon=` blocks deliberately keep source and report rather than regenerate. Human feel-checking of the three target profiles remains the UX ground truth; automated checks do not replace it.

## 2026-11-30 â€” Structural interaction prototype: two-sided gaps

The product distinction is now explicit: inline content editing is the baseline; the remaining product is direct editing of MD-Blocks structure. `docs/wysiwyg-editor-implementation-plan.md` carries the Blocks Editor capability contract, but not its card-based canvas.

- **Every gap is a shared boundary.** The left half inserts before the block below; the right half selects that block. Clicking content remains inline editing. Gap strips are normal-flow, editor-only `data-nde-chrome` nodes (16px high), so they scroll and hit-test with the document without persistent handles. They are removed from snapshots and serialization.
- **Insertion is temporary, not source pollution.** The left gesture inserts an empty `data-nde-insertion` paragraph and places the caret. Typing turns it into real content; leaving it empty or serializing immediately produces no Markdown change. One Undo removes the typed insertion, Redo restores it.
- **Structural controls have a fixed home.** Selecting a block opens a sticky bar above the scrolling surface rather than a floating toolbar. The prototype's first real property control changes Card Note/Warning/Good/Danger and updates `data-nde-preset`, the rendered variant class, history, and serialized directive. Existing drag/delete affordances remain selected-state-only. The bar owns a **permanent slot** in the flow: it is mounted once and only its visibility changes, because hiding it moved the whole surface â€” and the page below it â€” by the bar's height on every caret that entered or left a structure.
- **Collapsed caret: fixed bar only, floating controls stay opt-in.** A caret never floats the parent-block controls over the line being edited â€” that prototype version covered the lines under the caret and was rejected; the floating bar stays behind the gutter pencil (and closes on typing, `Esc`, an outside click or a moved block). What a caret does own is the fixed structural bar, which follows the **nearest MD-Blocks structure**, never the leaf under the caret: a list inside a plain column is *Columns*, a card column or card block is *Card* (with the style select), a paragraph directly in a section is *Section*. A plain column is layout, so it defers to its columns container; a column carrying a preset is a block of its own. Right-gap whole-object selection takes precedence over the caret's structure and names the selected object. Empty lines keep the gutter `+`, and partial text selection still switches to inline formatting.
- **Fidelity fixes exposed by the prototype.** Mapped-run baseline comparison now skips editor-only gaps and empty insertions while continuing to later content; previously a newly typed paragraph beyond a gap could be classified as pristine and dropped. Regenerated sections also keep repeated header blocks before the section directive instead of moving the directive ahead of the header.
- **Verification.** Live pointer checks covered right-gap Heading/Card selection, Note â†’ Warning, left-gap typing, empty-insertion neutrality, clean source, and Undo/Redo. `test/nui-doc-layout.test.html` is **27/27**, including focused regressions for both serializer failures. No library-wide sweep was run; this change is confined to the document editor addon.

### Feel-check boundary

The next verdict is the gesture model itself: discoverability of invisible left/right zones, the 16px target height, and whether the fixed bar creates the intended conceptual break. This is not yet general block-property coverage or the section-editing milestone.

## 2026-11-30 â€” The caret frames the structure it stands in

The structural bar already named the nearest structure, but nothing showed *where* that structure was. A caret in a list inside a column read "Columns" while the column itself stayed invisible; the move/delete bands existed only for an explicit whole-object selection.

- **The frame is an attribute, not a box.** `data-nde-structure-focus` on the real document node (section, columns container, card block/column) plus `outline` in a 55% highlight mix, `outline-offset` one quarter-space. Outline is paint: no border, no padding, no shadow that occupies space. Measured unchanged across rest â†’ columns â†’ card â†’ section â†’ list: host `1878.69`, surface top `552.49` in every state.
- **One application point, like the bar.** `resolveStructureTarget()` resolves; it sets `pendingFrameEl` and `structureBand`, and `syncChrome()` writes both once through `applyStructureFrame()` and the existing band positioner. The reset to null sits after the gesture early-return, so a press keeps the frame it had instead of blinking it off and back on release.
- **`currentExtent` is untouched.** The transforms still read `currentExtent`; the caret's bands are a separate `structureBand`, consulted only by the grip, the drag and the `Ã—` through `activeBand()`. Inline formatting therefore cannot be affected by a band that appears under the caret.
- **The most specific selection owns the bands.** Whole-block, object, table-range and multi-block selections leave `pendingFrameEl` null, so the parent frame is cleared rather than competing with a nested selection's own handles. A caret inside a table cell frames nothing at all: cell and range chrome belongs to `nui-table-editor`, and two owners for one lane is the collision this rule exists to prevent.
- **A structure is dragged by the caret inside it.** Reordering a section/columns/card moves whole subtrees, so the caret is re-resolved against the structure's *own* block list (the document-wide index shifts when parents swap places) and placed back at the same inner block and offset. `moveTopBlock`'s fallback sibling list was aligned with `reorderBlocksFor`'s predicate (chrome and `nui-blocks-chrome` excluded, unclassifiable nodes excluded) so the boundary index means the same thing to both.
- **Bands are clamped for structures only.** A section can be taller than the viewport and its top can be above the scroller; the structural band is intersected with the visible viewport (min 24px, hidden when fully off-screen) so the handle stays reachable and never paints over the bar or the page above the host. The explicit whole-block band keeps its old full-block span.
- **Residue, not content.** `data-nde-structure-focus` joined `RESIDUE_ATTRIBUTES` and `snapshotHtml()`'s strip list: a caret resting inside an untouched structure must not read as an edit, and the attribute must never enter history or the Markdown. Verified: serialization byte-identical while framed, undo restores the frame from the selection, `test/nui-doc-layout.test.html` 27/27 with a new assertion that a framed node stays pristine.
- **Verified on `#page=experiments/doc-editor`** with real pointer/keyboard input: list-in-columns frames Columns with both bands; card caret frames Card; whole-block inside the card keeps its own bands and no parent frame; table cell and table range frame nothing; `Ã—` deletes the structure and undo restores it with the frame; grip drag moves the columns block, keeps the caret inside it, and undo returns the exact bytes; source-mode round trip returns the frame. Zero `console.error`/`pageerror`.

## 2026-11-30 â€” One delete affordance, and a quieter band

Visual review of the caret frame, two corrections.

- **The fixed bar's delete is gone.** The bar carried an accent-filled `Ã—` at its far end while the band `Ã—` acted on the very same target: one consequence with two buttons, the louder one reading as a primary CTA on a *read-only* label row. The bar is now name + card style picker; `deleteStructureTarget()` and its `data-structure-delete` button went with it. The band `Ã—` is the single delete affordance â€” which meant removing the object-selection branch's `blockDel.classList.remove('is-visible')`, the line that had kept the band hidden exactly where the bar button was the only way to delete a media block, table, columns container or card.
- **The band is quiet paint, not a pill.** The solid `--color-shade4` fill with a `--border-shade2` box made each band a mid-grey slab beside the text. Resting state is now no fill, a 65%-alpha hairline and a dim glyph at `0.72` opacity; hover/focus brings the hue (`--color-highlight` for the grip, `--palette-alert` for the delete) and full opacity. The lane, the width and the full-height hit target are untouched â€” only the paint changed, and the band still occupies the host's reserved gutter lane by design.
- **Unchanged on purpose:** spellcheck, the fixed-lane placement of the bands, and the bar's sticky slot.

## 2026-11-30 â€” A table's toolbar is not a child of its column

Reported from a screenshot: a table inside the right-hand card showed its control pill squeezed to the card's width, the labels colliding and the last button cut off at the card's edge.

- **The cause was the containing block, not a clip.** `.nte-zone` was `left: 0; right: 0; width: fit-content; margin-inline: auto` inside the overlay â€” and the overlay is exactly the table's box. `fit-content` resolves against that box, and `nui-context-toolbar`'s own `max-width: 100%` capped it again, so the pill inherited a 214px card column and the flex buttons shrank (`min-width: 0`) until their labels overlapped.
- **Placed in chrome space, sized by its content.** `width: max-content; max-width: none`, and `placeZone()` measures the pill and sets `left` so it is **centred on the table** while being clamped to `chromeBounds` (the editor host) and the viewport. The overlay already lives in `.nde-chrome`, so the toolbar keeps the existing `chromeHost` mechanism â€” what changed is that it is no longer *measured* against the table. `placeZone()` runs from `position()` (scroll, resize, table measure) and from `updateZone()` (the pill's own rebuild, when Paste appears).
- **Standalone is unchanged by construction.** A wide table's `fit-content` was already `max-content`; the demo table's pill still measures 390px centred at the same place. `chromeBounds` is optional, so `nui-table-editor` keeps the viewport as its only limit.
- **Verified visually and numerically** on `#page=experiments/doc-editor` with a table inserted into the right card through `/table`: pill `390px`, `[493, 883]` over a `[596, 809]` table and a `[576, 826]` card, inside the `[-5, 891]` host, zero child overflow â€” all four controls readable, no clipping. Standalone `#page=experiments/table-editor`: pill still `390px` centred on its table, zero child overflow.

## 2026-11-30 â€” The structural bar becomes a stable slot

Reported as upper-page flicker: the document surface, the editor frame and everything below it jumped while the caret moved. Cause was not a paint artifact â€” the bar was a normal-flow row that `syncChrome()` hid and re-showed on every selection change, so each appearance added ~49px above the surface and each disappearance removed it. The document's own content never changed; only its offset did.

- **A slot, not a conditional row.** `.nde-structure-bar` keeps its height and position in the flow at all times and toggles `visibility` through `.is-visible`. Chrome that appears and disappears must not own layout; `sticky`/`top: 0` still pins it to the viewport while scrolling, so the fixed home and the sticky behaviour survive. `hidden` is gone from both the element and the stylesheet â€” a `hidden` toggle cannot be made reflow-free.
- **One application point.** `syncChrome()` used to hide first and let each branch re-show. It now resolves the target (`resolveStructureTarget()`) and applies it once (`applyStructureTarget()`), so the bar is touched once per sync no matter how many branches the extent walks through. Focus inside the bar still preserves its target, and a gesture in progress (`isPointerDown`, open `/` menu) now keeps the current target instead of blanking the bar for the duration of the press and rewriting it on release.
- **Writes only on real change.** The label is compared before writing; the picker's `hidden` and `value` are compared too, and the picker keeps its own value while focused. The `is-visible` class is written through an explicit `contains` check because Chromium records a class mutation â€” and invalidates style â€” even for a token that is already present.
- **Invariants preserved.** Nearest-structure resolution (`parentStructureBlock`), the plain-column deferral and preset-column promotion, right-gap object selection taking precedence over the caret, and the gutter pencil as the only way to open the floating parent-block controls are all unchanged.
- **Measured on `#page=experiments/doc-editor`.** Document-relative geometry across rest â†’ list â†’ card â†’ section â†’ list â†’ card â†’ section: host `279.16` / `1878.69`, surface `345.16` / `1796.02`, slot `66.00` â€” identical in all seven states, where the same sequence previously moved the surface by `49.33` on the first structural caret. Mutation counts: one label write per real kind change, zero for a caret moving between blocks of the same structure, one class write when the bar appears and one when it leaves. Sticky verified at 500 and 1200px of scroller offset (bar pinned at 64, host scrolled away).

## 2026-12-01 — Natural gaps: every block selectable, nothing painted at rest

Reported as two problems with one root: the editor had grown a layer of tiny controls
(a gutter pencil, per-gap insert/edit buttons) that competed with the document, and the
selectable model stopped at MD-Blocks containers, so a paragraph, list, quote, code
block, table or divider in a section could only be reached by selecting its text.

- **The gutter pencil is gone.** `blockBarOpen`, `blockBarBlockEl`, the gutter button,
  `showGutter` / `hideGutter` / `positionGutter` and the floating parent-block bar are
  removed. A collapsed caret never floats controls over the line being edited; `/` typed
  in a block is the command path, and the fixed structural bar is the only chrome.
- **One resolver, raised to content.** `resolveSelectableBlock()` replaces
  `parentStructureBlock()`. The nearest MD-Blocks container still wins — a list inside a
  plain column is *Columns*, prose inside a card is *Card* — but when nothing owns the
  block, the block itself is the target. Sections are reached only through their own
  outer gap, because a section is never what a caret or an inner gap resolves to.

  *Ambiguity resolved (as instructed):* a gap is read as **top half selects the block
  below, bottom half inserts**. That is the only reading in which "select" and "insert"
  cannot fight for the same pixel.

- **Gaps are geometry, not nodes in the flow.** A gap is an absolutely positioned
  `data-nde-chrome` overlay in the surface's coordinate space, measured from the two
  blocks it separates (`previous.bottom` → `block.top`, minimum 12px centred on the
  boundary). It adds nothing to the document's layout — the earlier version was an
  8–16px in-flow strip per block, which pushed every following block down by its own
  height. Positions recompute on rebuild, on host resize, and when the surface returns
  from source mode; scrolling needs no recompute because the overlay shares the
  surface's coordinate space.
- **A gap exists only where a boundary exists.** A block with no preceding element (the
  first child of a section or of the surface) gets no gap: a band there would hang
  outside the surface and overlap the block's own first line, turning the top of every
  first paragraph into a dead zone. A chrome strip (header/footer) is not an insertion
  target but it is still the edge the gap abuts, so the first section of a document with
  a header keeps its outer gap.
- **Nothing is painted at rest.** No strip, no fill, no glyph: the top half is
  transparent with a text cursor, and the bottom half shows a `+` at `opacity: 0` that
  reaches `0.5` on hover/focus. The insert affordance is a plain div with
  `aria-hidden`, out of the tab order — a keyboard user has `Enter` and `/`.
- **A text block selected through a gap is still text.** The first printable key (or
  `Enter`) enters the block at its end instead of dying on a selection that has no
  caret. Object blocks (table, divider, media, layout) keep the strict object behaviour.
- **Whole-block selections now name their block too.** The bar used to stay blank for a
  whole-block text selection while the bands acted on it; the label now follows the same
  target, so the bar and the bands never disagree.
- **Verified** on `#page=experiments/doc-editor` with real pointer input and
  screenshots: no `.nde-gutter-add`, no gap buttons; top-gap selection of paragraph,
  heading, list, quote, code block and table each resolves to itself; a list and a quote
  inside a column both resolve to *Columns*; a card to *Card* with its style picker; each
  section through its own outer gap; bottom-gap `+` inserts a temporary paragraph with
  `serialize()` byte-identical, and typing materializes it; a caret inside a card keeps
  exactly one frame, one grip and one `×`; the bar slot stays 36px and the surface height
  1490px across hidden → visible. `node test/doc-layout.test.mjs` 27/27,
  `node test/doc-inline.test.mjs` 113/113, `node test/markdown.test.mjs` 35/35.

## 2026-12-01 — Settled direction: highlighted elements

**Decision (David): go all in on the highlighted-elements pattern.** This is now the
structural editor's interaction model, not one of several competing chrome models.

- Every Markdown and MD-Blocks block is a first-class selectable element. Selecting
  highlights the element and makes it the target for move, delete, style and future
  structural properties; clicking its content remains inline editing.
- The natural gap is the selection/insertion surface: **top half selects the block
  below, bottom half offers the quiet `+` to insert after the block above.** No pencil,
  gap buttons, or replacement design is needed to make that model work.
- The nearest structural parent still wins, and an explicit nested selection owns the
  only frame and handle set. A list in a plain column highlights Columns; a paragraph
  in a section highlights the paragraph.
- Future block, table, column, section, media and document properties build on this
  same highlighted target. Property presentation may change, but the selection model
  stays. The next session continues with the remaining Blocks Editor capabilities;
  no return to pencil-driven or per-gap-button chrome.

## 2026-12-01 — Two-tier sticky bar, ancestor breadcrumb, Section & Table options, symmetric select/add zones

Built on the highlighted-elements direction to solve four concrete usability gaps:

- **Two-tier docked sticky header (zero reflow).** Docked flush at the top of `<nui-doc-editor>`,
  replacing the floating view controls and single-row wrapping bar. Row 1 holds the clickable
  ancestor breadcrumb on the left and the segmented `Web | Print | Slides` + `Source` controls
  on the right. Row 2 holds dedicated full-width NUI controls for the highlighted block (locked
  heights: `84.67px` bar, `101.33px` surface offset across idle, Paragraph, Card, Columns,
  Section, and Table — `0.00px` reflow).
- **Parent selection via breadcrumb + `Esc` / `Alt+↑` + leaf-first highlight.** Every block
  highlights itself when edited so `×` and `⋮⋮` never surprise the writer by acting on an
  enclosing container. The breadcrumb displays the full hierarchy (`Section › Columns › Card ›
  Paragraph`) and preserves the deeper trail when stepping up so jumping up or down is always
  one click. Subtle dotted slot dividers appear inside `Columns` only while `Columns` or a
  column slot is highlighted or previewed.
- **Symmetric margins & spatially honest click zones (`.nde-zones` in `.nde-chrome`).** Moved
  click overlays out of `contenteditable` into `.nde-chrome` (`z-index: 15`, below table
  handles and toolbars) so they never pollute the document DOM or break under `position:
  relative` sections in Slides profile. Every block gets symmetric `--nui-space-half` top/bottom
  breathing room: **top edge** previews (`data-nde-hover-target`) and selects *that* block;
  **bottom edge** draws a hairline `+` (`+ Section` below sections) that inserts after *that*
  block and opens the block picker right there (typing plain text dismisses it into prose).
- **Section & Table options + serializer fixes.** Wired real NUI controls for Section (`label`
  input + `Band`/`Bleed`/`Inverted` toggles, preserving unknown presets like `center` as a
  read-only tag), Card (`<nui-select size="small">` across all 7 variants), Table (`<nui-select
  size="small">` wrapping/unwrapping `table:clean`, `table:clean:fit`, `table:specs`),
  Paragraph/Heading (`P/H1/H2/H3`), and Code language. Fixed `nui-doc-layout.js` so clearing
  section attributes (`data-nde-preset=""` / `null` overrides) removes directives cleanly and
  reordering/deleting sections honors DOM order while preserving repeated header/footer chrome.
- **Browser traps caught during live testing:** `onPointerUp` was rebuilding `barCrumb` before
  `click` fired (fixed with breadcrumb diff-key + gating `onPointerUp` on `isPointerDown`);
  blurring the section label input on `Enter` moved focus to `body` and cleared selection
  (fixed by returning selection to the section); Chromium painted a ghost caret at the first
  text node on object selection (fixed with `data-nde-object-selected` + `caret-color:
  transparent`).
- **Verification:** `test/doc-inline.test.mjs` 113/113, `test/doc-layout.test.mjs` 27/27,
  `test/markdown.test.mjs` 35/35, `test/nui-doc-layout.test.html` **30/30** (3 new regressions),
  plus live visual + interactive Playwright verification on `#page=experiments/doc-editor` with
  zero `console.error`/`pageerror`.

## 2026-12-01 — Experiment parked (hitbox model rejected for fresh attempt)

**Decision (David):** park this experiment as-is in `Playground/pages/experiments/doc-editor` and
start fresh on the next UI attempt.

- **Why parked:** cramming nested MD-Blocks container editing into invisible canvas hitboxes
  (and scaling spacing with Compact/Cozy/Touch density) fights document readability — tight
  hitboxes feel like pixel-minesweeper, larger hitboxes break Gestalt proximity and visual
  coherence. Also fixed `surface.focus({ preventScroll: true })` across the editor to stop
  scroll-jumping back to the top after interacting with bar controls.
- **What stays solid & reusable:** `nui-doc-inline.js`, `nui-doc-commands.js`, `nui-doc-layout.js`
  (containment policy, source maps, byte-faithful serialization, section reorder/delete/attr
  clearing), `nui-table-editor.js`, and `nui-context-toolbar.js`.
- **Direction to explore fresh:** pure WYSIWYG canvas (zero invisible hitboxes; click just types)
  paired with cursor-driven Object Path and/or a Figma-style Outline + Inspector rail where
  options live directly alongside the tree and hovering/clicking tree nodes highlights live on
  the canvas.
- **Naming-conflict note for the next attempt:** this parked experiment currently claims the tag
  `<nui-doc-editor>`, route `#page=experiments/doc-editor`, and files `NUI/lib/modules/nui-doc-editor.js`
  / `NUI/css/modules/nui-doc-editor.css` — pick a distinct tag/route/module name or retire/rename
  this parked copy before registering a second editor.
