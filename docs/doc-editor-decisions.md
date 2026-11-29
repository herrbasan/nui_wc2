# nui-doc-editor — Usage Patterns & Decision Log

Working record of what has been built and every UX pattern settled through hands-on
feel-checks. Goals live in [`docs/wysiwyg-editor-implementation-plan.md`](wysiwyg-editor-implementation-plan.md).
New entries append at the bottom.

---

## 2026-11-29 — Baseline built (Slices 1–3)

Live experiment route: `#page=experiments/doc-editor` (dark mode by default).

### Files

| Path | Role |
|---|---|
| `NUI/lib/modules/nui-doc-inline.js` | DOM-free run model (`normalizeRuns`, `toggleMarkInRange`, `clearMarksInRange`, `runsToMarkdown`), logical block+offset selection save/restore (direction-preserving), canonical CommonMark `domToMarkdown`, and `sanitizePastedHtmlToMarkdown`. |
| `NUI/lib/modules/nui-doc-commands.js` | Command catalogue (`DOC_COMMANDS`), ranked `/` filter, `parseSlashTrigger`, `detectSelectionExtent`, single-block / whole-container / multi-block transforms, list `indentListItem` / `outdentListItem` / `outdentWholeList`, `moveTopBlock`, `deleteBlock`, `setCodeLanguage`. |
| `NUI/lib/modules/nui-doc-editor.js` | `<nui-doc-editor>` custom element (`load`, `serialize`, `undo`, `redo`, `destroy`), unified undo/redo stack restoring DOM + selection, floating toolbar, link bar, gutter `+`/pencil, `/` palette, band handles (`⋮⋮`/`×`) with drag-reorder, semantic paste, and block-escape key handling. |
| `NUI/css/modules/nui-doc-editor.css` | All editor chrome styles (theme variables from `NUI/css/nui-theme.css` only, host-replaceable, reduced-motion safe). |
| `Playground/pages/experiments/doc-editor.html` | Demo surface + live Markdown export + round-trip rendered check (wired in `Playground/js/main.js` and `Playground/js/page-init.js`). |
| `test/doc-inline.test.mjs` | Zero-dependency Node regression suite (`101/101` passing; `test/markdown.test.mjs` `26/26` passing). |

---

## Settled Usage Patterns (do not regress)

### 1. Container & visual contrast
- **Outline-only host, no fill:** `nui-doc-editor` uses a subtle `--border-shade2` hairline outline with a transparent background. Filling it with `--color-base` matched the floating toolbar's own `--color-base` fill and killed contrast.
- **Fixed inner gutter lanes:** `padding-inline: var(--nui-space-triple)` reserves dedicated left and right lanes inside the host so `+`, the pencil, `⋮⋮` drag, and `×` delete never overflow, clip, or overlap text.
- **Neutral editing state, hue only on action:** same rule as `nui-table-editor` — resting chrome is neutral (`--color-shade4` / `--text-color-dim`); `--color-highlight` appears only on drag hover / drop line, `--palette-alert` only on delete hover.

### 2. Intent-driven chrome matrix

| User intent / extent | Left gutter | Right gutter | Floating bar |
|---|---|---|---|
| **At rest (unfocused)** | — | — | — |
| **Caret on empty line** | `+` (`add`) → insert menu | — | — (typing `/` opens the same live-filtered menu at the line) |
| **Caret in non-empty block** | quiet pencil (`edit`, 55% opacity) | — | **none** while typing; clicking pencil opens parent-block controls **above the whole block** |
| **Partial text selection** | — | — | Inline bar (`B I S code link unlink? clear`), anchored close to the **focus end** of wide selections |
| **Whole block / whole list selected** | `⋮⋮` drag grip (when >1 top block) | `×` delete | Inline + parent-block controls (code block shows `lang` + `Exit` only) |
| **Multiple blocks selected** | — | — | Inline + container transforms (`•`, `1.`, `❞`, `P`) |
| **Divider (`<hr>`) selected** | `⋮⋮` drag grip | `×` delete | — |

### 3. Key UX rules learned from feel-checks
- **Never float a toolbar on collapsed cursor placement.** It covers the lines immediately above the caret (e.g. sibling list items) and fights reading/editing. Parent-block controls open on demand from the quiet left-gutter pencil and anchor above the whole top-level block; they stay open across repeated clicks (like indent/outdent) and close on typing, moving blocks, `Esc`, or outside click.
- **Proximity over centering.** Centering a floating toolbar over a wide selection pushes it needlessly far from where the cursor just stopped. Anchor near the selection's **focus end** (L→R lands right, R→L lands left); center only on narrow selections.
- **`+` means add, pencil means edit, `⋮⋮`/`×` means move/delete.** Don't reuse `+` on non-empty blocks to open transforms.
- **Whole-selection operations apply to the whole container.**
  - Whole nested list → Bulleted/Numbered converts **every nested level** recursively and keeps the whole list selected.
  - Whole nested list → `<` (Outdent) decreases every nested item's depth by 1 (clamped at root, disabling `<` once flat) — never turns the first item into a paragraph. `P` handles unwrapping to paragraphs.
  - Multi-paragraph selection → offers `•`, `1.`, `❞`, `P` so writing paragraphs first and converting them to a list works in one click.
- **Void blocks (`<hr>`) must be first-class selectable.** Chromium's UA `overflow: hidden` on `<hr>` clips pseudo-elements, so set `overflow: visible` and use `::before` for a generous invisible vertical hit target + subtle neutral selected band. Also reachable via keyboard (`Backspace` from offset 0 of the next block, `Delete` from the end of the previous block).
- **Never trap the caret in any block state.**
  - `Backspace` at offset 0 unwraps `<blockquote>` and `H1–H6` to `<p>` and exits empty `<li>` / empty `<pre>`.
  - Enter inside a non-empty blockquote splits/creates a paragraph **inside the same quote**, preserving inline marks; Shift+Enter inserts a same-paragraph line break. Enter on an empty quote paragraph exits to a paragraph outside, so Enter twice at the end creates a paragraph and then leaves. Double-`Enter` / `Ctrl+Enter` at the end of `<pre><code>` breaks out to a `<p>` below (stripping the trailing empty newline from `<pre>`).
  - Deleting all text inside a blockquote removes the ghost `<blockquote>` shell.
  - Always maintain an invisible empty landing paragraph (`p[data-nde-trailing]`, omitted from Markdown when empty) at the bottom of the surface so there is always space below blocks to click, type, or start selecting upward.
- **List `Tab` / `Shift+Tab` without a WCAG 2.1.2 keyboard trap.** Intercept `Tab` / `Shift+Tab` **only** inside `<li>` (paragraphs keep normal focus navigation). Pressing `Esc` then `Tab` inside an `<li>` passes `Tab` through so keyboard users can always leave the editor (`aria-description` announces this).
- **Style-preserving semantic paste.** Pipe pasted `text/html` through `sanitizePastedHtmlToMarkdown()` → `markdownToHtml()` so bold/italic/strike/code/links/headings/lists/quotes survive while foreign styles, scripts, and unsafe URLs vanish. Unwrap Google Docs' `<b style="font-weight:normal">` outer wrapper and promote CSS-styled `<span>`s. Single-paragraph paste inserts inline without splitting; multi-block paste inserts/splits cleanly; `<pre>` paste stays verbatim plain text.

### 4. Browser & DOM gotchas caught during verification
- **Cancel `mousedown`, not `pointerdown`, on toolbar buttons.** Cancelling `pointerdown` suppresses compatibility mouse events so `click` never fires.
- **Empty text nodes suppress `<br>` placeholders.** After deleting `/h2` from a paragraph, strip empty `Text("")` nodes before checking `if (!target.firstChild)` — an empty `<h2></h2>` with no `<br>` collapses to 0 height and Chrome jumps typed text into the next paragraph.
- **`range.insertNode('\n')` inside `<pre><code>` splits the text node**, leaving an empty `Text("")` sibling so trailing-`<br>` detection fails and Chrome collapses the newline. Normalize `<code>` to a single `Text` node plus trailing `<br>` when ending in `\n`.
- **Flip menus against viewport height minus app chrome**, not against host `top = 0`, and size `max-height` so the full command palette fits without an unnecessary scrollbar.
- **Dark mode for all experiments and probes.** Never flash bright white test pages.

---

## 2026-11-29 — Slice 4: embedded tables

- **`/table` inserts a real rendered table.** The command creates a three-column grid with a header and two body rows, replaces an empty block or lands below a non-empty one, and focuses the first header cell. The trailing landing paragraph remains the way past a table at document end.
- **One GFM serializer.** `NUI/markdown.js` exports `tableToMarkdown(table, cellToMarkdown?)`, shared by `nui-table-editor` and the document editor. The document host supplies its inline-run serializer, so bold, italic, strike, code and links survive. Pipes are escaped, newlines flatten to spaces, ragged rows pad to the grid width, and a headerless table emits GFM's required empty header. Missing alignment serializes as `---`; explicit left/center/right become `:---`, `:---:` and `---:`. The renderer now restores those delimiters as `data-align`.
- **The table is still the model.** `setupTableEditor(table, { editable: false, chromeHost: chrome })` enhances each table in place. The host makes cells editable/focusable; the nested component owns cell/range gestures and its keyboard walk. Its overlay lives in document chrome, never inside the serialized surface.
- **History stays host-owned.** Cell typing uses the surface's existing debounced history. A structural `nui-change` pushes one host snapshot; if cell input was still pending, the typing and structural action deliberately form one undo step because the event arrives after mutation. Snapshots strip selection/editability residue. Undo/redo destroys every old table instance before replacing `innerHTML`, then re-enhances the restored tables, so no document listeners or overlays are orphaned.
- **Object selection, not cell conversion.** Selecting all text in one cell is always inline editing, never a table-object selection. Inline text selection closes the table toolbar so the two cannot compete for clicks; collapsing back to a cell restores table controls. The table emits `nui-selection-change` with `wholeTable` and `duringGesture`; when a cell-range drag covers the whole grid, the document waits for pointer-up and converts it to an object selection. Selecting across all cells, or using Backspace/Delete at an adjacent prose boundary, therefore shows only the neutral outline and `⋮⋮`/`×` bands. Multi-block prose transforms refuse a span containing a table instead of dissolving its cells into paragraphs or list items. Inline formatting remains available in cells and across a prose/table selection.
- **No new keyboard trap.** Table Tab/Shift+Tab cell walking remains intact. Because the outer editing host retains DOM focus, host-owned tables listen for keys/paste at that host in capture phase and resolve the caret's cell; standalone tables keep their original event path. `Esc` then `Tab` moves focus beyond the whole document host (including cells and table chrome), so the user can always leave. Slash commands and the document pencil stay out of cells; the table's own selection chrome is the only block UI there.
- **Shared contextual controls.** `<nui-context-toolbar>` owns the pill, compact buttons/inputs, segmented well, separators, open motion and `aria-pressed`/disabled/focus states. Both hosts use the same builders. The table keeps cell selection and band geometry; the document keeps its selection/mode machine and positioning. `open` replaces the old table `.is-active` and document `.is-open` classes. Closed controls use `visibility:hidden`, and the shared button base resets the theme's 2rem minimum.
- **Embedded tables reserve handle space, not toolbar space.** A 30px margin above and below leaves a 24px column band plus a 6px prose gap; the floating toolbar is allowed to overlap. A click in those margins resolves explicitly to the nearest prose block (end above, start below), using a click handler so non-collapsed drag-selection still wins. This prevents Chromium's surface-offset caret from painting against the table edge or dropping typed text into a cell. Multi-cell ranges take precedence over any caret Chromium creates during pointer-up, so they cannot reopen inline chrome.
- Focused regressions: `test/doc-inline.test.mjs` **107/107**, `test/markdown.test.mjs` **26/26**, plus the component registry checks.

## Next slices (unstarted)

1. **Slice 5 — `md-blocks` layout structures:** opt-in `options.sourceMap` in `NUI/markdown.js`, sections, columns, media blocks, presets, profiles (web/print/slides), and byte-faithful source view.
   - Use one central containment policy: sections/columns provide document-level layout; columns accept content blocks but no nested columns; blockquotes accept paragraphs, lists and code, but no tables or layout containers.
   - Insert menus, transforms, paste and selection must all consult that policy. Existing richer/unknown source remains verbatim in source view; unsupported editing never means destructive serialization.
