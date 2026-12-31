# Handover — Canvas Studio, 2026-12-31

State: `<nui-canvas-studio>` at `#page=experiments/canvas-studio` in `herrbasan/nui_wc2`, all work committed and pushed to `main` (`b6b1ad0`, `782dce6`, `55a278e`). Verified with **22/22** checks in `test/nui-canvas-studio.test.html`, **39/39** in `test/markdown.test.mjs`, **46/46** in `test/components-registry.test.mjs`, and **69/69** Playground nav sweep with 0 errors.

## What landed

### 1. Three-primitive model + top-bar insert (`b6b1ad0`)
- Removed the floating bottom dock (`.ncs-dock`).
- Top bar now exposes the three core primitives plus templates:
  - **Box** (`[data-ncs-insert="box"]`) — placed Markdown/MD-Blocks container (`data:box=[x,y,w,h]`).
  - **Image** (`[data-ncs-insert="image"]`) — dedicated media primitive (`preset=image`, dropzone/file/URL, `contain`/`cover`).
  - **Shape** (`[data-ncs-menu="shape"]`) — SVG geometry primitive (`rect`, `circle`, `triangle`, `diamond`, `pill`, `line`, `arrow`) with `non-scaling-stroke`, fill/border/drop-shadow, optional centered Markdown text, Shape switcher in the selection pill, and `data:shape=<name>` round-trip.
  - **Templates** (`[data-ncs-menu="templates"]`) — pre-styled Boxes (`Heading`, `Card`, `Stat`, `Quote`, `Table`).

### 2. Rotation, rail thumbnails, layout controls, Present Mode (`b6b1ad0`)
- **Rotation (`data:rotate`):** top-center rotation handle on unlocked single-selected frames (`Shift` = 15° snap, cardinal snap, live angle badge, double-click resets to `0°`), mirrored in rail thumbnails, with pill clearance above the knob.
- **Live page rail:** ratio-native scaled slide thumbnails (preferring non-image text snippets for titles) + drag-and-drop `movePage(from, to)` reordering with undo/redo.
- **Canvas controls:** editable document title (frontmatter `title:`), dot-grid toggle (`[data-ncs-grid]`), `50–150%` zoom + `Ctrl+Wheel`/`Ctrl+0`/`±`, cross-page clipboard (`Ctrl+C/X/V/D/A/G`), multi-select Fill/Style popovers, Distribute H/V, Match Width/Height, full Layer ordering (`Front`/`+1`/`-1`/`Back`), Shift-resize aspect-ratio lock, viewport-clamped pills/popovers, Present Mode with HUD & keyboard nav, and `@media print`.

### 3. Headless `<nui-doc-studio mode="embedded">` inside Canvas Boxes (`b6b1ad0`, `782dce6`, `55a278e`)
- Added `mode="embedded"` to `NUI/lib/modules/nui-doc-studio.js` & `NUI/css/modules/nui-doc-studio.css`: hides top bar, outline rail, inspector, gutter, and gap line; filters nested structural directives (`section`, `columns`, `col`, `card`, `block`, `note`, `warning`, `cta`, `narration`, `var`, `header`, `footer`) out of the `/` and `+ Block` pickers; exposes `openInsertPicker()`, `isPickerOpen()`, `focusSurface()`, and `getSurfaceElement()`.
- Double-clicking any non-image Canvas Box mounts `<nui-doc-studio mode="embedded">` inside `.ncs-box-body` (idle boxes remain lightweight static HTML).
- Editing pill shows **`+ Block`**, `H1 H2 H3 P`, `B I S </> Clear`, and `✓ Done`; resize/rotate handles hide while typing; `Esc` closes the picker first if open, then commits via `editor.serialize()` (stripping nested `mb:*` wrappers) into one undo step.
- Loaded `nui-table-editor.css` on the Canvas Studio page and test harness, set `overflow: visible` on the edited box and embedded containers so the Table Controls toolbar renders unclipped, and switched embedded disk image uploads to Data URLs so inline images render and survive round-trip.

### 4. Container-query narrow nWorkspace & phone layout (`b6b1ad0`)
- `.ncs-root` declares `container-type: inline-size; container-name: ncs-studio`.
- Below `760px`: left rail flips to a horizontal bottom thumbnail filmstrip (100% width for the slide) and the top bar compacts into two rows. Below `480px`: insert button labels hide to icon-only. Visually verified at `460×860` with zero horizontal overflow.

## Gotchas fixed (do not reintroduce)
- **Never name an `HTMLElement` property `this.popover`** — it collides with the native HTML Popover API setter and throws `TypeError` on `.style.left`. Canvas Studio uses `this.popoverEl`.
- **Boolean attributes from `toggleAttribute()` have empty-string values** — match `[data-ncs-present]` and `[data-ncs-grid]`, not `[...="true"]`.
- **Scope `.ncs-shape-svg` to `.ncs-box > .ncs-shape-svg`** so Shape menu preview SVGs stay 16×16.
- **Keep `isImageBox(box)` checking `box.kind === 'image'` only** so Document Boxes containing inline Markdown images remain editable on double-click.

## Open follow-ups for next session
- ~~**Live visual polish of Table Editor + Media inside small Boxes**~~ — **DONE 2026-12-31.** The Box editing pill now yields to the embedded Table Editor: the doc studio re-dispatches the table's selection as `nui-table-selection-change` on the host element (the table's own `nui-selection-change` stops at the studio surface), and the Canvas Studio hides its pill while a table holds a selection. `Escape` on the table overlay clears the selection and the pill returns.
- ~~**Inline Media URL / Library UX inside embedded Doc Studio**~~ — **DONE 2026-12-31.** The media placeholder now carries a URL field + `Use URL` (Enter applies), the `Media library` button is rendered ONLY when the host assigns `openMediaLibrary` (no more dead button), and failures are reported in place in `.nds-media-empty-error` — the studio's page-level notice is `display: none` in embedded mode, so the previous "no media library is wired" message was completely silent. A pasted URL must be absolute (`http`/`https`/`data`); a relative path is refused rather than resolved against the page.
- **Rotated-box resize & drag math:** drag/resize handles currently operate in unrotated screen deltas; if rotated boxes are resized heavily, project pointer deltas into the box's local rotated basis (`cos(-θ)` / `sin(-θ)`).
- **Flow ↔ Canvas bridge (optional):** decide whether `<nui-doc-studio>` also gets a view switcher or if nWorkspace hosts both as separate file/view modes over the same `.md` file.

## Session 2 — 2026-12-31 (follow-up items 1 and 2)

Both defects were reproduced in the live browser before fixing, and each fix has a
test that fails without it (`test/nui-canvas-studio.test.html`, 26/26 checks).

- **Table Editor vs editing pill.** Measured overlap: pill `.ncs-pill` at
  x=336 y=643 441×42; Table Editor controls `.nte-zone` at x=361 y=651 391×44 — the
  table toolbar painted over the pill, hiding `+ Block`, `H1 H2 H3 P`, `B I S </>
  Clear` and `✓ Done`. The fix is mutual exclusion, not offsetting: both surfaces are
  anchored above the same box, so only one can own the space.
- **Embedded media placeholder.** `createMediaPlaceholder(doc, { hasLibrary })` now
  takes the host-hook flag. `insertIntoContainer` derives it from
  `surface.closest('nui-doc-studio').openMediaLibrary`, so the button appears only
  when it can work. The URL field is the always-available path.
- **Kept out of the document's dirty state.** The URL input lives inside the
  contenteditable surface, so its `input` event is stopped with
  `stopImmediatePropagation` — and the listener is registered BEFORE the surface's
  own `input` handlers, which is what makes the stop effective. Without it, typing a
  URL pushed a history entry for chrome that never reaches the markdown.

### Gotchas learned in session 2
- **The Table Editor's `nui-selection-change` never escapes the doc studio's
  surface** — `onTableSelection` calls `stopPropagation()`. A host listening on the
  `nui-doc-studio` element for it hears nothing.
- **`document.querySelector('.ncs-box')` matches the rail thumbnail's box first.**
  The thumbnail rail renders `.ncs-thumb-box` elements that also carry `.ncs-box`.
  Scope to `.ncs-surface .ncs-box` — the test harness hit exactly this.
- **`new URL(value, baseURI)` turns "not a url" into a valid relative URL.** A
  pasted image address must be parsed with `new URL(value)` and no base.

