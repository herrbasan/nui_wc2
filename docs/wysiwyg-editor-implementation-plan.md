# WYSIWYG Document Editor — Goals

**Goal:** A truly excellent WYSIWYG document editor that lets a human use all `md-blocks` layout and content features in a clean, context-driven way.

This document connects the product goal to the remaining testable work. Strategy and mechanics still emerge from real testing; the milestones describe user capabilities, not prescribed implementation.

## What excellence means here

- **What you edit is what ships.** The editing surface is the real rendered document, using the real renderer and target profile styles — not an editor-flavored approximation. At rest, it looks like the finished document.
- **Full layout power, zero clutter.** Sections, columns, media, tables, links, presets, and prose are all reachable, but controls are clean and context-driven — surfacing for what the user is working on rather than crowding the page with persistent chrome.
- **Intent drives the UI.** Give every editing intent a clear selection/gesture pattern and a focused UI for that intent alone — like `nui-table-editor` (where selecting a full row or column reveals its move/delete handles, and at rest nothing appears). You only see what you need for the intent you just expressed.
- **Insert right where you are.** A boundary reveals a quiet `+` on hover (the gap's bottom half) and typing `/` opens the live-filtered command search (like MS Loop), so any block, layout, or text style is reachable without a permanent toolbar.
- **Continuous document feel (like Google Docs).** Selection flows naturally across objects — you can start below a table, image, or layout block, sweep across it, and delete it with Backspace/Delete. There is always a reachable empty space below (and around) embedded blocks so you are never trapped inside an object without a place to click, add, or start selecting.
- **MD-Blocks is the only model.** Valid `md-blocks` Markdown in and out. Round-trip fidelity is the bar: offer only what serializes cleanly, preserve untouched and unknown structure verbatim, and keep raw source one click away.
- **Separate from the blocks editor.** This is a document-writing editor, not a mode on top of `<nui-blocks-editor>`. Reuse shared parts where it makes sense (e.g., `nui-table-editor`, `NUI/markdown.js`), without inheriting card-based structural chrome.
- **NUI addon.** Lives as an addon with replaceable CSS and minimal touch on core.

## UX reality check (read before building)

**Models are bad at UX — never assume something works.**

- You do not have hands, eyes, or a human brain with limited working memory. UI is made for humans.
- Passing DOM assertions, clean state logic, or a screenshot does **not** prove an interaction feels good, is legible, or stays out of the way.
- Treat the human's hands-on verdict as the only UX ground truth.
- Work in small, real, testable slices so the human can feel each interaction early and steer — before layers pile up on broken foundations.

## Where we are

Rich-text editing is a usable baseline, not the product's remaining goal. Paragraphs, headings, inline formatting, links, lists, quotes, code, tables, undo, paste, and source serialization already have substantial implementations. The uncommitted Slice 5 experiment also contains layout insertion, source maps, object selection, source view, and profile prototypes; these are implementation material, not evidence that the structural editing job is done.

Do not keep polishing rich-text micro-interactions or presentation profiles while the central workflow is missing.

## The actual job

**Make MD-Blocks structure visible, understandable, and directly editable.**

A writer must be able to open Markdown and, without reading or writing directives:

1. Recognize sections, columns, content blocks, media, presets, variables, and repeated chrome as document objects.
2. Insert an object where it is needed.
3. Select it at the intended structural level.
4. Inspect and change its semantic properties.
5. Move it within the permitted containment rules.
6. Edit its rendered content with the existing rich-text tools.
7. Save valid MD-Blocks, reload it, and get the same document back.

Raw source remains available as an escape hatch and fidelity check, never as the normal way to configure layout.

## Blocks Editor capability contract

`<nui-blocks-editor>` already defines the structural operations the format needs. The Doc Editor must reach feature parity at the document-model level while presenting those operations on the faithful rendered surface rather than in section cards beside a separate preview.

### Document

- Structured frontmatter editing, including raw YAML as the fallback for shapes the structured editor does not model.
- One implicit main as the normal authoring model; existing richer/multi-main source must remain lossless.
- Repeated header/footer chrome as document-level structure, not ordinary section content.
- Valid MD-Blocks serialization with unknown presets, attributes, and untouched source preserved.

### Sections

- Insert, delete, and reorder sections.
- Edit the optional section label.
- Normal and Hero templates, derived from source structure rather than stored as a separate type.
- Normal-section options: band, bleed, and inverted.
- Hero/cover options: placement, ratio variants, media arrangement, and caption content.
- Unknown section presets preserved and never destructively recomposed by unrelated edits.

### Blocks

- Typed insertion for prose, narration, cards, media figures, media players, links/CTA/download, tables, code, columns, and vars.
- Move/delete controls at the intended structural level.
- Style changes within the block's existing shape; no dropdown that silently turns prose into an incompatible media or link shape.
- Curated context-appropriate presets plus a validated `Custom preset…` escape hatch for profile vocabulary the library does not know.
- Content-specific properties: code language, link destination, narration speaker, media data, and other directive attributes.

### Columns

- Insert a columns object and add/remove/reorder its slots.
- Edit column weights and per-slot presets.
- Insert, style, reorder, and delete blocks inside a slot.
- Enforce the containment rules: no nested columns or sections inside a slot.

### Media and host integration

- Add/reorder/remove multiple media items and edit captions, alt text, posters, and playback intent.
- Host-provided media-library and thumbnail-resolution hooks; the addon ships no media inventory.
- Document-relative paths remain verbatim in source while the rendered view resolves them against the document URL.

### What not to copy

- The Blocks Editor's card canvas, separate live-preview pane, and section/block header chrome are interaction choices, not format requirements.
- Its lack of cross-container dragging is not a constraint to inherit; choose gestures from the Doc Editor's continuous-surface UX and test them directly.
- Existing prototypes in the Doc Editor count only when the complete visible workflow works. A command that inserts a structure is not yet editing that structure.

## Remaining milestones

Each milestone ends with a human performing the stated workflow in the Playground. DOM checks and serialization tests support that verdict; they do not replace it.

### 1. Edit sections as document structure

Expose selection and focused controls for section identity and properties.

First end-to-end target:

- Insert, select, label, reorder, and delete a section without editing source.
- Change Normal section band/bleed/inverted options and see the faithful rendered result.
- Preserve unknown section presets and unrelated source.
- Serialize, reload, and undo the changes predictably.

This is the next implementation slice. It establishes the top-level structural interaction model before adding more object types.

### 2. Edit blocks and their semantic properties

- Reach every typed block insertion supported by the Blocks Editor.
- Select a block at its structural boundary and change its style without changing its content shape.
- Support validated custom presets and context-specific property controls.
- Move blocks between compatible scopes and keep forbidden nesting unavailable.

Acceptance: create a card, a link/CTA, a narration block, and a code block; configure their styles/properties, rearrange them, and reload the exact result without touching source.

### 3. Compose columns visually

- Create columns and add/remove slots.
- Change weights and per-slot presets.
- Put existing blocks into slots and move them back to the section.
- Keep nested columns and sections out of the available actions.

Acceptance: turn ordinary section content into a weighted two-column layout, configure both slots, rearrange their content, and save without touching source.

### 4. Edit media, heroes, and semantic blocks as objects

- Add/reorder/remove media items and edit their own data.
- Configure cover placement/ratio and media arrangement.
- Edit teaser destinations, narration speakers/recordings, posters, and playback intent.

Acceptance: create a Hero section, configure an image gallery and a teaser card visually, then reload the exact result.

### 5. Edit document metadata, chrome, and named data

- Port the shape-driven frontmatter workflow and raw YAML fallback.
- Make repeated header/footer content editable at document level.
- Edit section vars as named typed key-value sets with a raw fallback for legacy forms.

Acceptance: edit frontmatter, create repeated document header/footer content, and change a section's named data visually.

### 6. Verify the same document in target profiles

Web, Print, and Slides are ways to inspect the finished document, not separate editors or milestones of their own. Add or refine profile presentation only after the structural workflow works. Editing in any profile must operate on the same objects and produce the same MD-Blocks.

## Working rules from here

- **Highlighted elements are the structural model.** Every block is selectable; the highlighted target owns structural actions. Natural gaps select/insert, and no pencil or gap-button chrome returns.
- **Structure before presentation.** A new profile, command, or visual effect is not progress on the core editor by itself.
- **Parity with the format, not with the old chrome.** Use the Blocks Editor's model and vocabulary, but design each interaction for the rendered document surface.
- **One visible workflow at a time.** Stop at the first testable state and get the human feel-check.
- **No syntax as UI failure.** If a user must type an `mb:` directive to perform a supported structural operation, that operation is not visually implemented.
- **Preserve the source contract.** Offer only operations that serialize cleanly; preserve untouched and unknown source.
- **Fix foundational rich-text bugs when they block the current structural workflow.** Do not reopen the whole rich-text surface for speculative polishing.

## Immediate next step

Continue from the settled **highlighted-elements** model: top half of a natural gap selects the block below; bottom half offers a quiet `+` for insertion. Every Markdown and MD-Blocks block participates, and the nearest structural parent wins. Next session expands structural properties for the highlighted target, beginning with table styles and then the remaining section, column, media, chrome, and metadata capabilities from the Blocks Editor contract. Do not reintroduce pencil or visible gap-button controls.

