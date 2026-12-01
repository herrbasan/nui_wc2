# nui-doc-editor

Experimental rendered-surface WYSIWYG editor for Markdown and MD-Blocks. The editing
surface is produced by the same `markdownToHtml()` renderer as the finished document;
there is no parallel editor renderer or card-based document model.

Demo: `#page=experiments/doc-editor`.

## Setup

```html
<link rel="stylesheet" href="NUI/css/modules/nui-context-toolbar.css">
<link rel="stylesheet" href="NUI/css/modules/nui-doc-editor.css">
<link rel="stylesheet" href="NUI/css/modules/nui-table-editor.css">
<script type="module" src="NUI/lib/modules/nui-doc-editor.js"></script>

<nui-doc-editor></nui-doc-editor>
```

Initial Markdown may live in a `<script type="text/markdown">` child, or be assigned
with `load()`.

```js
const editor = document.querySelector('nui-doc-editor');
editor.load('# Heading\n\nParagraph');
const markdown = editor.serialize();
```

## Public API

| Member | Contract |
|---|---|
| `load(markdown)` | Replace the document and reset history. Untouched serialization returns these exact source bytes. |
| `serialize()` | Return Markdown/MD-Blocks. In source mode, return the textarea verbatim. |
| `undo()` / `redo()` | Restore DOM, selection, table instances and the source-clean state. Return whether a step existed. |
| `setSourceMode(boolean)` | Toggle between the visual surface and raw source. Applying changed source loads it and resets history; leaving without changes preserves history. |
| `isSourceMode()` | Whether raw source is active. |
| `setProfile('web' \| 'print' \| 'slides')` | Select the target-profile canvas. Other values throw `RangeError`. Profile state is view state, not document content. |
| `getProfile()` | Current profile, initially `web`. |
| `setDensity('compact' \| 'cozy' \| 'touch')` | Adjust editor-only spacing and select/add hit areas (view state only; never affects output). Other values throw `RangeError`. |
| `getDensity()` | Current spacing density, initially `compact`. |
| `destroy()` | Remove listeners, overlays, table instances and editor-owned elements. |

`nui-change` bubbles with `detail.type` (`input`, `format`, `history`, `source`, or the
table component's structural type). `nui-profile-change` bubbles with
`detail.profile`. `nui-density-change` bubbles with `detail.density`. `nui-doc-notice` surfaces a rejected action such as an unsafe image
URL. `nui-doc-losses` reports any unsupported edit whose source had to be preserved
instead of regenerated; it is also logged as a warning.

## Writing and object interactions

- **Symmetric editor rhythm & spatially honest click zones.** In editor mode, every block
  owns symmetric top and bottom vertical breathing room (`--nui-space-half`) so the first
  and last blocks stay reachable and selection outlines never collide with neighbors.
  Click zones live in `.nde-zones` inside `.nde-chrome` (outside `contenteditable`), so
  they never pollute the document DOM and stay aligned across Web, Print, and Slides:
  - **Top edge of a block** = select *that* block; hovering it shows a quiet preview
    outline on the exact target (`data-nde-hover-target`, stripped as residue).
  - **Bottom edge of a block** = add *after* that block; hovering it draws a subtle
    hairline and centered `+` pill (`+ Section` below sections). Clicking inserts a
    temporary paragraph and opens the block picker right there — picking inserts the
    block, typing plain text turns it into a paragraph, and leaving it empty never enters
    the Markdown.
  - Between two siblings, the boundary splits cleanly in half: upper half adds after the
    block above, lower half selects the block below.
- **Leaf-first highlight + clickable ancestor breadcrumb.** Every Markdown and MD-Blocks
  block highlights itself when edited, so `⋮⋮` and `×` always act on the block you see
  framed. Parent containers (`Section › Columns › Column › Card › Paragraph`) are always
  one click away in the sticky bar's breadcrumb — and stepping up keeps the deeper trail
  visible so you can jump both up and back down — or reachable from the keyboard via
  `Esc` / `Alt+↑`. When `Columns` or a column slot is active or previewed, subtle dotted
  slot outlines reveal the column grid with zero clutter at rest.
- **Two-tier docked sticky bar (zero reflow).** Flush at the top of `<nui-doc-editor>`
  with locked heights on both rows so changing selection or controls never moves the
  surface:
  - **Row 1:** clickable ancestor breadcrumb on the left; segmented profile switcher
    (`Web` / `Print` / `Slides`) and `Source` toggle on the right.
  - **Row 2:** contextual NUI controls for the highlighted block — **Section** (label
    input + `Band` / `Bleed` / `Inverted` toggles, preserving unknown profile presets as
    read-only tags), **Card** (`<nui-select size="small">` across all card variants),
    **Table** (`<nui-select size="small">` for Default Grid / Clean / Clean + Data-fit /
    Spec Sheet), **Paragraph / Heading** (`P | H1 | H2 | H3`), and **Code** (language).
  - Deleting stays on the band `×` only; clicking block content returns to inline editing.
- **Caret & inline editing.** A collapsed caret never floats parent-block controls over
  the line being edited. Partial text selection opens the floating inline bar (bold,
  italic, strike, inline code, links). Whole-block and multi-block selections expose
  container transforms inside one parent scope without dismantling tables or layouts.
  `/` typed in a block opens the live-filtered command search.
- **Caret frame & residue.** The highlighted block wears a dashed highlight outline
  (`data-nde-structure-focus`) and the `⋮⋮` / `×` gutter bands (clamped to the visible
  viewport for tall blocks/sections). Explicit selections (`data-nde-selected`) take
  precedence and suppress Chromium's ghost caret via `data-nde-object-selected`. Every
  highlight/hover attribute is stripped from history snapshots and pristine comparisons.
- `/section`, `/columns`, `/card` and `/image` create real MD-Blocks structures.
  `/table`, `/code`, `/quote`, `/hr`, headings and lists retain the earlier behavior.
  Image insertion asks for a destination and focuses the caption.
- Clicking an image, media figure, card body or columns gap selects that object. Its
  move/delete bands use the same model as tables and dividers. Backspace/Delete at an
  adjacent prose boundary selects the object instead of merging through it. A text
  block selected through a gap accepts the first typed character (and `Enter`): the
  caret enters the block at its end rather than dying on a selection with no caret.
- Quote Enter creates paragraphs inside the quote; an empty quote paragraph exits.
  List Tab/Shift+Tab indents/outdents; table Tab walks cells. `Esc` then `Tab` leaves
  the editor wherever Tab is claimed.
- Pasted HTML is sanitized through Markdown. Disallowed layout is flattened to legal
  content with a warning instead of creating invalid nesting.

## Bounded containment

`NUI/lib/modules/nui-doc-layout.js` owns the single policy used by commands, paste,
selection, transforms and reorder:

- Root/main/section scopes hold document content, blocks, vars and columns.
- Columns contain column slots; a slot accepts content but never sections or nested
  columns. Reorder stays within one parent scope.
- An ordinary `mb:block` accepts Markdown content, but no nested structural directive.
- A blockquote accepts paragraphs, lists and code, never tables or layout containers.

The first layout insertion into plain Markdown wraps the existing prose in the real
renderer’s implicit main/section and maps that original prose run before adding the
new structure.

## Source fidelity

`markdownToHtml(md, { sourceMap: true })` stamps `data-mb-path` on the real rendered
structure. The editor creates a source context from those paths, `parseBlocks()` and
the original source’s line extents. Serialization compares the current DOM with a
normalized baseline:

- An untouched document returns the exact original source, including frontmatter,
  CRLF/LF style and the final newline.
- Untouched and unknown mapped nodes remain byte-verbatim even when a sibling or
  ancestor changes. Custom `data:` attributes, vars, chrome and presets survive.
- Changed supported nodes regenerate only their own Markdown/directives. Header and
  footer templates keep their respective sides of section content.
- Images and players emit Markdown media syntax, including linked posters. Playlists emit every track as a media-link list item, without adding the runtime player as an extra item. New
  structural nodes use `data-nde-kind`, `data-nde-attrs`, `data-nde-preset`,
  `data-nde-weights`, `data-nde-name` and `data-nde-value` as directive metadata.
- A changed `icon=` block is the current exception: its destination lives in the
  directive rather than its Markdown body, so its original bytes are retained and the
  limitation is reported rather than risking a duplicate icon or destructive save.

Source view is always available through the `</>` control. It is a raw text editor,
not a second normalized serialization.

## Tables

Tables use `setupTableEditor(table, { editable: false, chromeHost, chromeBounds })`; the
document owns input/history while the table component owns cell/range gestures and
controls. `chromeHost` lifts the overlay out of the content box; `chromeBounds` (the
editor host) is the box its toolbar is placed and clamped in, so a table embedded in a
narrow column keeps an unclipped, content-sized toolbar instead of inheriting the
column's width.
GFM output is shared through `tableToMarkdown(table, cellToMarkdown?)` in
`NUI/markdown.js`. Alignment, inline marks and escaped pipes survive. Structural table
changes group any pending cell edit into the same undo step.

## Focused checks

```sh
node test/doc-inline.test.mjs
node test/doc-layout.test.mjs
node test/markdown.test.mjs
```

Open `test/nui-doc-layout.test.html` through the dev server for real-DOM source and
serialization checks. UI changes also require exercising the Playground editor and a
full navigation sweep with zero local `console.error`/`pageerror` failures; DOM checks
alone are not a UX verdict.
