# WYSIWYG Document Editor — Goals

**Goal:** A truly excellent WYSIWYG document editor that lets a human use all `md-blocks` layout and content features in a clean, context-driven way.

This document states **what** we are aiming for — not how to build it, what patterns to use, or what phases to follow. Strategy and mechanics emerge from real testing, not upfront plans.

## What excellence means here

- **What you edit is what ships.** The editing surface is the real rendered document, using the real renderer and target profile styles — not an editor-flavored approximation. At rest, it looks like the finished document.
- **Full layout power, zero clutter.** Sections, columns, media, tables, links, presets, and prose are all reachable, but controls are clean and context-driven — surfacing for what the user is working on rather than crowding the page with persistent chrome.
- **Intent drives the UI.** Give every editing intent a clear selection/gesture pattern and a focused UI for that intent alone — like `nui-table-editor` (where selecting a full row or column reveals its move/delete handles, and at rest nothing appears). You only see what you need for the intent you just expressed.
- **Insert right where you are.** Triggering insert with a quiet `+` in the left gutter or typing `/` (live-filtered command search, like MS Loop) reaches any block, layout, or text style without a permanent toolbar.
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

## Where we start

**Text editing and inline formatting first.** Selecting text and applying/removing formatting (mouse, keyboard, toolbar, undo) is the bedrock — if basic writing feels clunky, nothing built on top matters. Get that feeling genuinely good before layering layout and block controls.

