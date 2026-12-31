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
- ~~**Rotated-box resize & drag math**~~ — **DONE 2026-12-31 (session 3).** Two separate defects, both measured before fixing:
  - **Resize was lost entirely on a rotated box.** The pointer moves on the SCREEN axes; a rotated box's edges lie along its OWN axes. The screen delta is now projected into the box's local basis first (`localX = vx·cos θ + vy·sin θ`, `localY = −vx·sin θ + vy·cos θ` — the inverse of CSS's clockwise rotation). Before the fix, dragging the east handle of a 90°-rotated box changed nothing at all: the frame stayed 194×374.
  - **The editing pill landed on the rotated box's own content.** `selectionBounds()` used the unrotated `box.box`, so the pill was placed against a rectangle the user could not see. It now uses the axis-aligned hull of the ROTATED rectangle (`halfW = (w·|cos| + h·|sin|)/2`, `halfH = (w·|sin| + h·|cos|)/2`).
  - **Move needed no change** — the rotation is about the box's own centre, so translating the local origin by a screen delta translates the visual centre identically. Measured: a 90°-rotated box dragged 100px right moved exactly 100px right.
- ~~**The parser's diagnostics were discarded on load**~~ — **DONE 2026-12-31 (session 6).** `load()` now reports the first error through `reportDiagnostics()`: *"columns cannot appear inside a block (line 11) and 3 more."* A diagnostic is **sticky** (it describes the open document, so it waits to be dismissed) and is cleared by the next load. See session 6 below.
- ~~**MD-Blocks block properties were unreachable inside an embedded Box**~~ — **DONE 2026-12-31 (session 8).** The Doc Studio's Properties inspector is hard-closed in embedded mode, so a media block's source / alt / caption / style preset could never be set inside a Canvas Box. The studio now renders the SAME inspector into a floating top-layer panel, anchored to the selected block, opened from a **Props** button in the edit-mode pill. See session 8 below.
- **Flow ↔ Canvas bridge (optional):** decide whether `<nui-doc-studio>` also gets a view switcher or if nWorkspace hosts both as separate file/view modes over the same `.md` file. **This is a design decision for David, not a bug** — ask rather than pick.

## Session 3 — 2026-12-31 (the silent-failure class, and rotation)

Found by looking for usage patterns rather than reading notes. Both are real defects,
each with a test that fails without the fix.

### 1. Every refusal inside a Canvas Box was silent

The doc studio's only message channel is `.nds-notice`, a PAGE-level toast. In embedded
mode it is `display: none` — so every refusal and every warning it produced vanished:
"cannot be inserted at the current selection", "Pasted HTML simplified to Markdown",
"Saved with N unsupported nodes kept as source text", "Unsafe URL scheme rejected".
A user pasting rich HTML into a Box got a silently degraded paste and no word about it.

The fix is two-sided, because a component must not need a host to be legible:
- The studio now dispatches **`nui-notice`** on the host element (`detail.message`), so
  a host can render the message where the user is looking. The standalone studio keeps
  its own toast AND emits the event.
- The **Canvas Studio owns a canvas-level notice** (`.ncs-notice`), centred at the
  bottom of the canvas — clear of the rail, legible over any slide, and not buried in a
  Box corner. It auto-dismisses after 5s.

### 2. Rotation: resize was lost, and the pill sat on the content

See the follow-up list above.

### Gotchas learned in session 3
- **A `display: none` notice is a silent failure, not a cosmetic one.** The embedded
  studio's toast was hidden by TWO rules (`nui-doc-studio[mode="embedded"] .nds-notice`
  and `.ncs-embedded-doc .nds-notice`); a fix in one place would have left the other.
- **The paste handler needs a LIVE selection.** A synthetic `ClipboardEvent` with no
  `window.getSelection()` range is ignored — the test must place a range first.
- **The Playground CACHES pages**, so a mutation from one test run survives a hash
  navigation. A "the document already contains my edit" reading is usually the previous
  test's leftover, not persistence. Reload with a cache-busting query to be sure.
- **Rotation is about the box's own centre**, so translating the local origin by a
  screen delta moves the visual centre by the same delta — MOVE needs no projection,
  only RESIZE does.

## Session 4 — 2026-12-31 (the preset was destroyed on every save)

Found by asking a usage question: *what happens when an existing deck is imported into
the Canvas Studio and saved back?* The answer was: **its presets were destroyed.**

### The defect

A Canvas Box is an `mb:block`, and a block's `preset` is part of the DOCUMENT. The
Canvas Studio read the preset, used only its `image` prefix to decide "is this an image
primitive", and **threw the rest away**. The serializer then rebuilt the preset from
the Canvas' own `kind`:

```js
if (box.kind === 'image') parts.push('preset=image');
```

So `preset=card:note` lost its preset entirely, `preset=image:hero` was flattened to
`preset=image`, and `preset=band` vanished. Loading and saving a deck silently
degraded every preset it used. The Doc Studio preserves all of them — this was
canvas-specific.

### The fix

- The box model keeps the preset **verbatim** (`box.preset`), and `blockOpen` writes it
  back. An image Box with no preset of its own still gets `preset=image` — that is what
  makes it an image primitive.
- **The Box now RENDERS its preset.** A Box renders the block's *content*, not the block
  wrapper, so the preset's classes have to be applied to the Box element or the canvas
  shows plain Markdown for a document that says `preset=card:note`. The class vocabulary
  comes from `markdownPresetClasses()` — exported from `NUI/markdown.js` — so the canvas
  and the shared renderer cannot drift apart. `card:note` → `nui-preset-card` +
  `nui-variant-note`, exactly what the Doc Studio produces.
- The rail thumbnails get the same classes, so a thumbnail shows what the slide shows.

### Gotchas learned in session 4
- **A component that renders block CONTENT must apply the block's PRESET itself.**
  The renderer only stamps preset classes on the block WRAPPER, which a consumer that
  re-implements the wrapper never sees.
- **One export, one name.** Adding `markdownPresetClasses` to the `export { … }` block
  AND declaring it `export function` is a "Duplicate export" SyntaxError that kills the
  whole module — the browser reported it, the file looked fine.
- **`getPageCount()` counts PAGES, not boxes** — a test that checks it after `addBox()`
  is checking the wrong thing.

## Session 5 — 2026-12-31 (the frontmatter was destroyed on every save)

The same question as session 4, asked of the frontmatter: *what happens to a deck's
`author`, `date` and `tags` when the Canvas saves it?* They were destroyed.

The Canvas manages `title` and `surface` and rebuilt the frontmatter from scratch with
just those two. Every other key was dropped. The Doc Studio preserves the lot.

The fix: the extra frontmatter is carried on the model (`state.meta`) and written back
through the shared `serializeYaml()` — nested maps and sequences included. The title
keeps its quoted form, because a title may hold a colon and a saved deck's bytes should
not shift because the Canvas touched them.

## Session 6 — 2026-12-31 (the parser's diagnostics were thrown away)

The last instance of the same shape: the Canvas consumed `doc.diagnostics` from the
parser and **discarded it**.

Probing a Box with nested directives showed what the Canvas could not carry:
`mb:columns`/`mb:col` flattened to plain text, `mb:section` unwrapped, `mb:var`
unwrapped, `kind=narration`'s marker lost, `repeat=header`'s role lost.

Per MD-Blocks spec v1.11 this stripping is *correct* — §4.4 says a block holds
ordinary Markdown. But **§1.1 invariant 5** requires the opposite outcome:
"they never disappear silently." A degradation must produce a diagnostic.

The parser already produces precise ones — `{severity, code, message, line}` with
codes like `nested-columns`, `directive-in-block`, `stray-close`. The Canvas had
them and dropped them on the floor.

### The fix

`reportDiagnostics(diagnostics)` runs at the end of `load()` and shows the first
error on the canvas notice: *"columns cannot appear inside a block (line 11) and
3 more."* The message names the problem, the line, and how many more there are.

Three design points that were not obvious:

- **A diagnostic is sticky; a refusal is not.** A refusal ("pasted HTML
  simplified") is transient — 5 seconds. A diagnostic describes a STANDING
  property of the open document, so it waits to be dismissed: the user may not be
  looking at the canvas when the document loads. `showNotice(message, { sticky })`.
- **A load clears the previous report.** `load()` calls `hideNotice()` before
  `reportDiagnostics()`, so a stale diagnostic never describes a document that is
  no longer open.
- **A sticky notice must be dismissible, so it cannot be click-through.** The
  notice is `pointer-events: none` by default (it must not steal clicks from the
  canvas). The sticky variant sets `pointer-events: auto` and carries a `×` button.
  A sticky message nobody can clear is a trap, so this is tested.

### The false alarm worth remembering

The notice appeared to be **invisible** for a full round of debugging: DOM state
was correct (`opacity: 1`, `visibility: visible`, correct rect, `inView: true`),
yet `document.elementsFromPoint()` at the notice's centre never returned it.

Two false leads, both instructive:

- `elementsFromPoint` **skips `pointer-events: none` elements**. The notice had
  it, so the hit test could never see it — but that is a hit-testing fact, not a
  painting fact. The notice was painting all along.
- The screenshot round-trip is **slower than the 5-second auto-dismiss**. Every
  screenshot caught the notice *after* it had gone. When forcing `pointer-events:
  auto` and a red background, the very next screenshot showed it plainly.

The lesson is the same one from the cached-Page gotcha: **a DOM measurement is not
a visual reading, and a screenshot taken later is not a screenshot of the moment
you measured.** Confirm visually before calling a rendering bug a rendering bug.

### Gotchas learned in session 6

- **Live Server refuses dotfiles.** A runner at `test/.runner.html` returns
  **403 Forbidden** — which looks exactly like "the page is empty" and cost a
  round trip. Keep helper pages at a normal name and delete them afterwards.
- **Live Server's own 404s appear as console errors** in every harness. They are
  the favicon and similar; they are not our code's errors.
- **The `ResizeObserver loop completed with undelivered notifications`** warning
  appears on the doc-studio and lightbox pages. It is a browser-internal warning
  about a resize callback, not a thrown error from the page.
- **A harness that takes longer than the runner's settle window reports
  "running…"** — that is the runner's timing, not a failing test. Poll for the
  summary text to change instead of guessing a delay.

## Session 7 — 2026-12-31 (three defects David reported from using the editor)

David reported, in one message: the MD-Blocks editor inside a Box "acts strangely",
the rendering differs between edit mode and box mode, the table overlay controls do not
know where to sit and change on input, and a block placed in MD edit mode has no way to
change its properties. Three distinct defects, all measured before fixing.

### 1. The rendering changed between box mode and edit mode

Measured on the same Box, the same markdown, the same heading:

| | box mode | edit mode |
|---|---|---|
| `h3` font-size | 19.95px | **11.90px** |
| `h3` margin-bottom | 6.3px | 3.76px |
| `p` margin-bottom | 0px | 16px |

The heading was **40% smaller** the moment you clicked into it.

**The cause:** the Doc Studio's surface declares `container: doc / inline-size`. A
container claims every `cq*` unit inside it — the nearest one wins. The Canvas surface
declares `container-type: size` precisely so that `1cqmin = 10 viewBox units`, the
canvas's unit scale. With the embedded surface also a container, `1cqmin` resolved
against the **editor's** 313px width instead of the **slide's** 527px height.

Measured directly: the same expression `calc(38 * var(--ncs-u))` computed to **19.95px**
in the Box body and **11.90px** inside `.nds-surface`.

**The fix:** an embedded surface is not laying out a page — it is the body of one block
inside someone else's layout. So it must not be a container:

```css
nui-doc-studio[mode="embedded"] .nds-surface { container: normal; }
```

The `@container doc` rules it loses are all about `.nui-blocks-*` structures (multi-column
grids, galleries, media variants) — and a Box holds flat Markdown, which has none.

### 2. The table overlay controls did not know where to sit

Measured inside a Box: the toolbar sat at **y=741** while the editable surface's top was
**y=759** — **18px above the surface**, in a Box with `overflow: hidden`. It was
**clipped away**: the user saw no table controls at all.

The zone was anchored with `bottom: 100%` — it grew **upward** from the table's top
edge. Inside a bounded container a table near the top has no room above, and the toolbar
landed outside the container. In the Playbook deck it had room, so it floated up over the
`$4.2M` stat card of the *neighbouring* Box instead — which is what "does not seem to
know where to sit" looked like. And because it was anchored to the table's **top** edge,
every keystroke that changed the content above moved it.

**The fix:** the vertical placement is computed, not left to `bottom: 100%`:

- above the table when the bounds have room;
- **below** the table when they do not, so the controls are always reachable;
- always clamped **inside** the bounds, so the toolbar never crosses into a neighbour.

The column-grip clearance moved into the same computation (`--nte-band` is read back from
the overlay, so the band and the clearance cannot drift), and the CSS `margin-bottom`
went to 0 — the gap is now one number in one place.

After the fix: the toolbar sits 8px below the table, inside the Box, and keeps that gap
as the table grows.

### 3. No way to change a block's properties in MD edit mode

The Canvas pill was **mode-dependent**. Not editing → Fill / Style / Align / Layer /
Lock / Duplicate / Delete (the Box's properties). Editing → Block / H1 H2 H3 P / B I S /
code / Clear / Done (text formatting only). Entering edit mode swapped the whole pill
for a text one, so a block could be placed and then never re-coloured, re-padded or
re-aligned.

(The Doc Studio's own Properties inspector is hard-closed in embedded mode:
`host.dataset.ndsInspector = embedded ? 'closed' : 'open'`.)

**The fix:** the edit-mode pill now carries **Fill / Style / Align** alongside the text
controls. The formatting controls belong to the text being edited; the property controls
belong to the block it lives in. Both are needed at the same time.

And the property change applies **without a re-render**: `setStyleField()` writes the
attribute on the live Box element. A full re-render rebuilds every Box, and the embedded
editor lives inside one — so it destroyed the editor and threw away the text being
written. The model is still updated and the change is still undoable.

### Gotchas learned in session 7

- **A container claims every `cq*` unit inside it.** Two components that both want to
  be the nearest container cannot both be. This is the second time the canvas's unit
  scale has been broken by an unrelated `container` declaration.
- **Live Server caches hard.** The browser kept serving an OLD copy of
  `nui-canvas-studio.css` (45749 bytes) while the server returned the new one (44199).
  A cache-busting `<link>` injection did not help; a fresh page with a unique query
  string did not help either. The reliable way to check what the browser actually has
  is to compare the SERVED bytes with the LOADED sheet — and note that
  `document.styleSheets[].cssRules` returned an empty list, so CSS introspection was
  useless here and the behaviour had to be measured instead.
- **Measure layout-dependent values after a frame.** The table toolbar is repositioned
  by a ResizeObserver, so its position is only true a frame after the change. Reading
  it in the same tick as the edit measures the frame the table has just left behind.
  The canvas harness now has `checkAsync` + `nextFrame` for this.
- **The toolbar's border box is not its `top` origin.** `nui-context-toolbar` has a
  border and padding, so `top` positions its margin box: the toolbar sat 4px further
  from the table than the gap asked for. The offset is now read from the element rather
  than guessed.
- **A synthetic `input` event does not make the Doc Studio re-render.** The test that
  grew a cell had to dispatch it on the SURFACE, and the studio's own content path
  runs on its own timer.

## Session 8 — 2026-12-31 (the MD-Blocks block properties were unreachable)

David's correction to session 7: *"I was not complaining about having the box options
available when editing a md-document, the md-blocks come with their own properties,
like the media block. these cant be set."*

Session 7 fixed the **Box's** properties (fill / style / align). The complaint was about
the **MD-Blocks block's** own properties — a media block's source, alt, caption and
style preset.

### The defect

Those properties live in the Doc Studio's **Properties inspector**, and embedded mode
has no inspector:

- `host.dataset.ndsInspector = embedded ? 'closed' : 'open'` (`nui-doc-studio.js`)
- `nui-doc-studio[mode="embedded"] .nds-inspector-rail { display: none; }` (CSS)

So inside a Canvas Box the inspector rail is *structurally* absent: a media block could
be placed and **never configured**. Measured in the standalone Doc Studio, the panel
renders Source / Alt / Caption / Style plus Move / Duplicate / Delete; embedded, all of
it was unreachable.

### The fix

The studio gained a **floating properties panel** — the SAME inspector, rendered into a
top-layer popover:

- `renderInspector(container, selection, callbacks)` already accepts any container, so
  the panel reuses the rail's render path, callbacks and styling. One implementation of
  "edit this block's properties", not two.
- New public surface on `nui-doc-studio`: `openProperties(opener)`,
  `showProperties()`, `closeProperties()`, `isPropertiesPanelOpen()`.
- The Canvas edit-mode pill gained a **Props** button (`Block properties`).

### Three decisions that were not obvious

1. **The panel hangs off the BLOCK, not off the button that opened it.** A panel that
   describes a block and covers that block is a panel the user cannot read. The studio
   parks a real (invisible) `<button>` over the selected element — a real button
   because `nui-popover` needs a native invoker for `popovertarget` — and the panel
   hangs off that.
2. **`placement="auto"` is wrong for slide content.** `auto` always prefers above/below,
   because a popover is usually wider than tall. A slide heading is the opposite: wide
   and short, so the panel landed on the very content being read. `choosePropsPlacement()`
   takes a SIDE when the block is narrow enough for a side to clear it, and above/below
   otherwise. Measured: heading 588px wide → panel went below; figure 588×342 → panel
   went above.
3. **The panel must not call `show()` from an invoker's click handler.** The popover is
   wired to its invoker with `popovertarget`; the platform's activation would toggle
   closed what the handler had just opened. The panel opens through `showProperties()`
   (explicit `showPopover()`), and the invoker click is what the platform owns.

### Gotchas learned in session 8

- **A connected `nui-popover` cannot be re-pointed.** It captures its invoker at
  connect time (`_popoverInitialized` guards re-registration). A host that rebuilds its
  toolbar hands the panel a NEW button every time — the panel has to be rebuilt, or the
  invoker must be a stable element the studio owns.
- **`event.currentTarget` is only set during dispatch.** A handler that needs the
  control later cannot read it off the event. `editPillButton` now passes the button
  itself as the second argument to its callback.
- **A throw inside `connectedCallback` leaves the element half-built.** The symptom was
  `Error: nui-doc-studio is not connected` from `load()` — the studio's `connectedCallback`
  had thrown, so `_studio` was never set, so the *next* call failed with a misleading
  message. The real cause was a null guard missing three lines earlier. A
  `connectedCallback` that throws turns every later call into a confusing error.
  **This was also the open crash from session 7** (`nui-doc-studio is not connected` on
  double-clicking a Box) — the same failure, reported from a different angle. Session 8
  fixed it: 12 double-click / Escape cycles across every box on page 1, zero errors.
- **`const view = doc.defaultView || view` is a TDZ error.** Shadowing an outer binding
  in its own initializer. The studio already has a `view`; do not redeclare it.
- **A synthetic `.click()` on an invoker is not the same as a user click.** The first
  implementation opened the panel and the platform immediately closed it — the click
  that opened it counted as an outside click. This is why the panel opens through an
  explicit `showPopover()` and not through the invoker.

## Where the "half implemented" gaps actually were


All five sessions' defects were the same SHAPE, and that shape is the useful finding:
**a component that re-implements part of the MD-Blocks contract keeps only the part it
understands, and drops the rest without a word.** The Canvas Studio re-implemented the
block wrapper (losing the preset), the frontmatter (losing every key but two), the
screen-space geometry (losing rotation), and the parser's report (losing every
diagnostic). The Doc Studio, which owns those contracts properly, had none of them.

The class of usage pattern that was unsupported: **import an existing deck, change
something, save it back.** A document author does that on the first day. Every deck
that went through the Canvas came out degraded — and degraded silently, because the
Canvas had no way to say so.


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

