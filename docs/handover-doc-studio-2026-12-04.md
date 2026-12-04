# Handover — Doc Studio, 2026-12-04

State: Doc Studio at `#page=experiments/doc-studio`. 32/32 checks in
`test/nui-doc-studio.test.html`, 69-page Playground sweep with 0 console errors and 0
pageerrors. **Nothing is committed.** All work sits in the working tree of `herrbasan/nui_wc2`.

## What landed

### 1. Block picker (rail tab + modal for `+` and `/`)

New module `NUI/lib/modules/nui-doc-studio-picker.js` owns `STUDIO_LIBRARY` (19 entries:
section, chromeHeader/Footer, p, h1–h3, blockquote, ul, ol, hr, columns, col, card,
block, table, code, image, var) and `createBlockPicker({ doc, items, draggable, onPick,
onDragStart, onDragEnd })`. It imports nothing — DOM only.

- The rail is a tablist: **Outline | Blocks**, plus a `+` that opens the picker as a
  modal. `setRailTab` / `getRailTab` on the element (`RangeError` on unknown tab).
- One `nui-dialog` (`mode="page"`, `content-scroll="false"`, class `nds-picker-dialog`)
  serves outline `+`, tree-row `+`, canvas-gap `+` **and** the `/` slash trigger.
  `pickerContext` records what a pick must do (insert target vs slash-at-caret).
  Slash saves the caret before the dialog takes focus and restores it on pick; cancel
  restores the caret and leaves the typed trigger alone. Commands the caret executor
  does not own (block, var, col, chrome) insert structurally after the selection.
- Library click inserts after the selection in the nearest accepting container.
  Library drag uses the dragover **target** (elementsFromPoint is unreliable in the hidden
  test stage) and walks outward until the command is accepted; the existing drop
  indicator and gutter tip show the slot.
- A tree row dragged onto the canvas is now refused instead of dropping its label text.
- The old floating `.nds-slash-menu` / `.nds-insert-menu` and their CSS are gone.

**Tiles are the block's sprite icon at 2rem above its label.** Three thumbnail attempts
were rejected in order — do not redo them:
1. Real renders through `markdownToHtml`, scaled into the tile: a theme is meant to
   restyle the document, so a rendered thumbnail shows a block the consumer does not
   have and goes stale when a theme changes.
2. Hand-drawn abstract SVG schematics: still too wide, wrong style.
3. Icon + label: current.

Tile CSS: `grid minmax(5rem, 1fr)` → 2 per row in the 264px rail; labels wrap
(`overflow-wrap: anywhere`); the tile needs `white-space: normal` because the UA sheet
gives buttons `nowrap`.

### 2. Selection highlight: grey outline only

- Selection: `outline: 1.5px solid color-mix(in srgb, var(--color-shade5) 85%, transparent)`,
  `outline-offset: 4px`. Hover: the same grey, dashed, thinner.
- No shade, no left rail, no name chip, no ancestor tint. The tier colours live in the
  structure gutter, off the canvas.

Rejected in order: the uniform **blue outline box** (cages nested structures), the **name
chip** on the object (exactly the marker the first doc-editor attempt was abandoned for —
"as little vision intrusion as possible"), the **tier-coloured rail + tint**, and the
**shade** (measured as *more* intrusive than an outline).
`data-nde-tier` / `data-nde-object-ancestor` were added and then removed again, along
with their `RESIDUE_ATTRIBUTES` entries — `nui-doc-layout.js` has **no net change**.

### 3. Normalized MD-Blocks rhythm — `NUI/css/nui-theme.css`

This is a **document** change, not a studio change: it applies wherever MD-Blocks render.

```css
/* Last block in the file. */
:is(nui-markdown, .nui-blocks-main, .nui-blocks-section, .nui-blocks-block, .nui-blocks-col) > * {
	margin-block-start: 0;
	margin-block-end: calc(var(--nui-space) * 1.5);   /* 24px */
}
:is(nui-markdown, .nui-blocks-main, .nui-blocks-section, .nui-blocks-block, .nui-blocks-col) > h1 {
	margin-block-end: var(--nui-space);                /* 16px, unchanged */
}
```

- Both `:last-child { margin-bottom: 0 }` resets removed — that is why a blockquote or a
  table that ended a container had **no bottom margin at all**.
- `.nui-blocks-section, .nui-blocks-block` changed `display: block` → `display: flow-root`.
  This was the actual "blockquote has no margin" fix: the last child's margin was
  collapsing out through the container's bottom edge, so the space existed outside the
  container and the element looked flush. Variants that need another display (cover =
  grid) still override by source order.
- Placement is load-bearing: one class of specificity, so the rule beats the bare element
  rules and **ties** with the single-class block rules (`.nui-blocks-media`,
  `.nui-blocks-var`, `.nui-md-frontmatter-details`) — source order decides those, hence
  the end of the file. It still **loses** to the more specific variant rules
  (media internals, `image:left/right`, `nui-preset-list`), which keep their own spacing.
- h1 keeps 16px, i.e. **smaller** than the new uniform 24px. Flagged, not changed —
  David said "everything but the h1" without saying what h1 should be.

### 4. Canvas insert line

- **One affordance per block, at its bottom edge only.** No top-of-block band, no midpoint
  band, no hover/open variant — it is either there or it is not.
- The deepest container whose flow child's bottom band owns the point wins, compared by
  **tree depth** (`containerDepth`), not `rect.top`: a column that starts where its section
  starts must still beat the section. That is what fixed "no way to add after a table".
- The line is **centred in the block's bottom margin** (`bottom + marginBlockEnd / 2`), so
  it uses the space the normalized rhythm guarantees instead of overlapping the block.
- The button is the bare **`add_circle`** glyph at **0.85rem**, no plate, no fill; its
  horizontal padding is what breaks the line around it.
- `.nds-gap-btn:hover` explicitly wins back the theme's global `button:hover`
  (`background-color: var(--color-highlight)`), which would otherwise paint a plate.
- `findSectionEdgeSlot`, `flowContainerAt`, `findAppendSlot` and the whole `sectionTarget`
  plumbing were removed. Picking Section from a section's slot still inserts after it.

### 5. Full-featured demo sample

- New **Full-featured MD-Blocks** option in the sample dropdown, fetched from
  `Playground/pages/experiments/md-blocks-demo.md` — the same source the demo page renders.
- `studio.load(md, { base })` added: `base` is the document URL and relative media resolve
  against it (`markdownToHtml`'s existing `_mdDocBase`). Without it, the demo's
  `../../images/...` and `../../../assets/...` 404.
- Verified: 25 images, 0 broken, 0 losses, status Pristine; 12 sections, 5 tables,
  17 figures, 3 media players.

### 6. Crash fix

Putting the caret in a caption or a table cell threw
`TypeError: describeStudioNode cannot classify this element` (from
`updateInspectorHeader` ← `syncInspector` ← `syncCaretSelection` ← `onSelectionChange`).
Both places now walk up to the nearest node the tree actually models: a caption resolves
to its section, a cell to its table.

## Files changed

- `NUI/lib/modules/nui-doc-studio-picker.js` — **new**, the catalogue + picker.
- `NUI/lib/modules/nui-doc-studio.js` — rail tabs, modal picker, library drag, gap-line
  rewrite, `load(md, { base })`, caret-selection guard.
- `NUI/css/modules/nui-doc-studio.css` — rail tabs, picker grid/tiles, gap-line style,
  grey-outline selection. Dead menu CSS removed.
- `NUI/css/nui-theme.css` — normalized rhythm + `flow-root`.
- `Playground/js/page-init.js` — full-demo sample fetch + base.
- `Playground/pages/experiments/doc-studio.html` — the new dropdown option.
- `test/nui-doc-studio.test.html` — 32 checks: tabs, library, click insert, drag insert,
  grey outline, slash dialog, bottom-edge insert, section edge, table append.
- `NUI/lib/modules/nui-doc-layout.js` — touched twice, ends **unchanged**.

Storage box: `documentation/NUI/addon_doc_studio.md` created and kept current
(the box previously had `addon_doc_editor.md` only).

## Verification

- `test/nui-doc-studio.test.html` — 32 checks, real component against real stylesheets.
- Full Playground sweep: `[...new Set([...document.querySelectorAll('a[href^="#page="]')]
  .map(a => a.getAttribute('href')))]` → 69 pages, assert zero console errors / pageerrors.
- **David's note: do NOT run the suite or the sweep after every change.** Run them before
  a commit. Small visual iterations were verified by measurement and screenshot instead.

## Next steps

1. Commit, in three parts: **picker**, **highlights**, **rhythm** (theme + gap-line).
2. Decide whether `h1` should stay at 16px while everything else sits at 24px.
3. Decide which variant rules become exceptions vs get normalized (`image:left/right`
   internals, `nui-preset-list`, figcaption's 8px top margin).
4. Feature support against the full-featured demo: narration blocks, media players,
   galleries, playlists — the demo now loads loss-free, but those are the next surfaces.

## Gotchas worth keeping

- Live Server reloads the open page on every save, so a multi-edit refactor produces
  **transient pageErrors from half-saved modules**. They are not real. Re-run with cache
  disabled (`Network.setCacheDisabled` via CDP) before believing a failure.
- The test page's `#stage` has `pointer-events: none; opacity: 0`, so `elementFromPoint`
  is unreliable there — dispatch events **directly on the element** in probes.
- Any `data-nde-*` attribute painted on a document node must be in `RESIDUE_ATTRIBUTES`
  in `nui-doc-layout.js`, or selecting a node marks the document edited and breaks
  byte-identical serialization.
