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
- **Live visual polish of Table Editor + Media inside small Boxes:** verify positioning when the Box editing pill and Table Editor toolbar are both open at the same time (consider suppressing or offsetting one when focus is inside a `<table>`).
- **Inline Media URL / Library UX inside embedded Doc Studio:** embedded Media placeholder currently offers `Upload from disk` (works via Data URL) and `Media library` (requires host `openMediaLibrary` hook); adding a paste-URL option directly on `.nds-media-empty` would make it self-contained even without a host media library.
- **Rotated-box resize & drag math:** drag/resize handles currently operate in unrotated screen deltas; if rotated boxes are resized heavily, project pointer deltas into the box's local rotated basis (`cos(-θ)` / `sin(-θ)`).
- **Flow ↔ Canvas bridge (optional):** decide whether `<nui-doc-studio>` also gets a view switcher or if nWorkspace hosts both as separate file/view modes over the same `.md` file.
