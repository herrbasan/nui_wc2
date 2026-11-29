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
  - `Enter` on an empty blockquote or double-`Enter` / `Ctrl+Enter` at the end of `<pre><code>` breaks out to a `<p>` below (stripping the trailing empty newline from `<pre>`).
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

## Next slices (unstarted)

1. **Slice 4 — Embedded `<nui-table-editor>`:** `/table` insert command, GFM pipe-table serialization in `domToMarkdown`, in-place `setupTableEditor(table)` integration with unified undo, always-reachable landing space below tables, and Google Docs-style selection across tables.
2. **Slice 5 — `md-blocks` layout structures:** opt-in `options.sourceMap` in `NUI/markdown.js`, sections, columns, media blocks, presets, profiles (web/print/slides), and byte-faithful source view.
