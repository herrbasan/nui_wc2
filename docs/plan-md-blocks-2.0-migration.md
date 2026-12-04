# Plan — MD-Blocks 2.0 Migration & Editor Parity

> **Created:** 2026-12-04 (ready for next session execution)
> **Vision anchor:** [`docs/md-blocks-vision.md`](./md-blocks-vision.md)
> **Starting commit on `herrbasan/nui_wc2` (`main`):** `92e774c`

---

## 1. Locked Decisions & Constraints

1. **The `n0b` role of MD-Blocks:** boring, portable projection & interchange layer (`DB / AI reduction → MD-Blocks → Doc Studio / Blocks Editor → disposable Web / PDF / Slides exports`). Presets are strictly presentation-only — they never change node type, valid attributes, or body grammar.
2. **Two editors, always in sync:**
   - `nui-doc-studio` (WYSIWYG canvas editor)
   - `nui-blocks-editor` (structured card editor, used by `nMarkdownViewer`)
   Both read from the same `NUI/md-blocks-registry.js` and `NUI/md-blocks-diagnostics.js`.
3. **Retire `nui-doc-editor`:** remove the first canvas attempt (`nui-doc-editor.js`, `nui-doc-editor.css`, Playground demo, doc). Keep the shared engines (`nui-doc-layout.js`, `nui-doc-inline.js`, `nui-doc-commands.js`).
4. **Zero-breakage transition first (v1.11), clean cut second (v2.0):**
   - Verified consumers: `herrbasan/LLM-Gateway-Chat` (`lib/nui_wc2` submodule, `<nui-markdown>`) and `herrbasan/nMarkdownViewer` (`app/modules/nui_wc2` submodule, `<nui-markdown>` + `nui-blocks-editor`).
   - Old v1.x documents and both consumers must keep working throughout Phases 0–5. Only execute the v2.0 breaking cut (Phase 6) after existing corpora are migrated.
5. **UX rules for both editors:**
   - Never expose spec-governance jargon (`Core` / `Style Extensions` / `Workflow Extensions`) in user-facing dropdowns.
   - Only offer styles that have an immediate, visible effect on the selected element (unknown presets from loaded files still display verbatim).
   - No block-level `repeat=header|footer` controls in editors — letterheads and footers belong at document/template level.
6. **Pluggable extensibility:** external adopters (e.g. a CMS) must be able to register custom presets + CSS (and later custom `data:*` inspector fields) without forking NUI.

---

## 2. Already Done (Baseline on `main`)

- `NUI/md-blocks-registry.js` — single DOM-free source of truth for presets, tiers, and Web/Print/Slides target fallbacks (`test/md-blocks-registry.test.mjs`: 5/5).
- `NUI/md-blocks-diagnostics.js` — DOM-free Web/Print/Slides projection & health checks (`test/md-blocks-projection.test.mjs`: 4/4).
- Additive v1.11 semantics in `NUI/md-blocks.js`, `NUI/markdown.js`, `NUI/css/nui-theme.css`: `role=note|warning`, `kind=prose|media|narration`, `speaker=`, `band:inverted:bleed`, cover/bleed alignment, 30rem float breakpoint.
- `nui-doc-studio`: clean flat Style menus, unified Media inspector (single/collection × image/video/audio/file), Link diagnostics, topbar projection health dialog + honest paste notice, bare-prose auto-promotion, reversible table styles, list ↔ multi-paragraph transforms (`test/nui-doc-studio.test.html`: 39/39).
- Storage doc `documentation/NUI/addon_doc_studio.md` synced.

### Execution Update — Phases 0–2 Complete (2026-12-04)

- `nui-doc-editor` and its active references are retired; shared layout/inline/command engines remain.
- Runtime `registerPreset()` / `unregisterPreset()` support validated descriptors, override layers,
  live renderer/diagnostic families, reserved `fields` metadata, and render-time menus in both editors.
- Blocks Editor now matches the curated Style menus (including columns and hero media), supports clean
  narration + speaker and semantic roles, and exposes Web/Print/Slides health diagnostics.
- Loading parsed frontmatter no longer serializes its `raw` / `data` / source-line envelope as YAML fields.
- Gates green: all listed Node suites; Doc Studio 40/40; Blocks Editor 23/23; full demo stable semantic
  round-trip; 68-page Playground sweep with zero console errors, pageerrors, or local request failures.
- Changes are in the local worktree, not committed or pushed.

### Execution Update — Phase 3 Complete (2026-12-04)

- `md-blocks-spec.md` is v1.11: five invariants, explicit kinds/roles/speaker, capability registry and
  Web/Print/Slides projections, unified media, first-class link diagnostics, and non-breaking deprecations.
- `DECISIONS.md`, `Agents.md`, and canonical `BRIEF.md` are updated; both prime-directive brief copies carry
  the same rules and v1.11 stamps. The four spec documents are byte-identical to their MCP storage mirror.
- NUI's DOM-free parser reports spec 1.11. Explicit prose rejects media-shaped bodies; prose/narration do
  not leak media inference fields. Existing v1.x fixtures retain their old behavior.
- Gate green: `node parser/test/run.js` passes **104/104** (15 existing fixtures + 71 v1.10 cases +
  12 v1.11 cases + 6 module checks), projection diagnostics pass 5/5, and all registry/Markdown/layout/inline regressions pass.
- Everything remains local and uncommitted. Phase 4 involves downstream pushes/submodule sync and is not
  part of this no-push execution.

---

## 3. Ordered Execution Plan

### Phase 0 — Retire `nui-doc-editor` (`herrbasan/nui_wc2`)

**Files to remove / update:**
- Delete `NUI/lib/modules/nui-doc-editor.js`, `NUI/css/modules/nui-doc-editor.css`, `Playground/pages/experiments/doc-editor.html`, `documentation/addons/doc-editor.md`.
- Remove nav/init entries in `Playground/js/main.js` and `Playground/js/page-init.js`.
- Check `test/nui-doc-layout.test.html` and `documentation/addons/{context-toolbar,table-editor}.md` for stale references; update `documentation/components.json` (`node scripts/update-docs.mjs`) and delete/archive `documentation/NUI/addon_doc_editor.md` in MCP storage.
- **Exit gate:** Playground sweep (68 pages, 0 console errors / pageerrors) + `node test/components-registry.test.mjs`.

### Phase 1 — Pluggable Registry API (`herrbasan/nui_wc2`)

**Goal:** allow CMS / app adopters to extend or restrict presets at runtime without editing NUI.

- In `NUI/md-blocks-registry.js`:
  - Add `registerPreset(entry)` (validates shape, adds to internal mutable map + `KNOWN_PRESET_FAMILIES`, throws on invalid/duplicate unless `override: true`).
  - Add `unregisterPreset(value)` (for tests and CMS restriction).
  - Add optional `fields` metadata slot on preset entries (reserved for future CMS `data:*` inspector controls — no UI needed yet, just schema readiness).
- In `NUI/lib/modules/nui-doc-studio-inspector.js` and `NUI/lib/modules/nui-blocks-editor.js`:
  - Resolve `presetsFor(scope)` dynamically on render instead of freezing lists at module load time, so runtime `registerPreset()` calls appear immediately.
- Add unit tests in `test/md-blocks-registry.test.mjs`.
- **Exit gate:** registering a custom preset at runtime silences renderer warnings, satisfies `diagnoseDocument()`, and appears in both editors' Style menus.

### Phase 2 — Sync `nui-blocks-editor` with `nui-doc-studio` (`herrbasan/nui_wc2`)

**Goal:** bring the card editor to parity with Doc Studio for `nMarkdownViewer`.

- Align preset dropdowns in `NUI/lib/modules/nui-blocks-editor.js` with Doc Studio's clean working sets (drop `Lead` and no-op presets; keep `band:inverted:bleed`; preserve unknown presets verbatim).
- Support `kind=narration` + `speaker=` alongside legacy `preset=narration:<speaker>` in narration cards (read both, emit clean form on edit).
- Support `role=note|warning` cleanly when loading blocks with `role=`.
- Wire `diagnoseDocument()` from `NUI/md-blocks-diagnostics.js` into `nui-blocks-editor` (header health badge / dialog, matching Doc Studio).
- Exercise `#page=experiments/blocks-editor` live in browser + verify round-trip on `md-blocks-demo.md`.
- Sync `documentation/NUI/addon_blocks_editor.md` in MCP storage.
- **Exit gate:** `nui-blocks-editor` and `nui-doc-studio` expose identical working capabilities on `md-blocks-demo.md`, 0 console errors on full Playground sweep.

### Phase 3 — Spec v1.11 (Non-Breaking Transition) (`herrbasan/md-blocks` + MCP storage)

**Goal:** formalize the new core and deprecations in the canonical spec before migrating files.

- Edit the local `herrbasan/md-blocks` checkout and mirror into MCP storage `documentation/md-blocks/` (no commit/push in this execution):
  - `md-blocks-spec.md` → bump to **v1.11**:
    - Codify **5 invariants** (presets presentation-only, explicit schema kinds, content in Markdown, canonical registry, graceful degradation).
    - Formalize `kind=prose|media|narration`, `role=note|warning`, `speaker=`.
    - Formalize the **Capability Registry** contract & Web/Print/Slides target fallback table.
    - Formalize **Unified Media** (single + collection across image/video/audio) and **First-class Link** diagnostics contract.
    - Mark as **deprecated (v2.0 removal)**: `mb:main`, `mb:var`, block `repeat=header|footer`, `icon=` attribute, `narration:<speaker>`, bare alias families (`note`, `warning`, `cta`, `center`, `top`, `bottom`).
  - Update `DECISIONS.md` and `BRIEF.md` (and port the brief delta to `documentation/Workshop/Agents_Prime.md` + `Agents_Prime_Chat.md`).
- **Exit gate:** all existing v1.10 fixtures + new v1.11 fixtures pass `node parser/test/run.js`.

### Phase 4 — Downstream Consumer Sync (`LLM-Gateway-Chat` & `nMarkdownViewer`)

- Push `herrbasan/nui_wc2` `main`.
- In `herrbasan/LLM-Gateway-Chat`: sync `lib/nui_wc2` submodule onto `main` tip, verify chat rendering + preview + `preset=narration` playback.
- In `herrbasan/nMarkdownViewer`: add `branch = main` to `.gitmodules` for `app/modules/nui_wc2`, sync submodule onto `main` tip, verify viewer + `nui-blocks-editor` round-trip.
- **Exit gate:** both apps load and render existing v1.x documents with zero regressions.

### Phase 5 — Automated v1 → v2 Document Migrator (`herrbasan/nui_wc2`)

- Create `scripts/migrate-md-blocks-v2.mjs` (dry-run by default, `--write` to apply):
  - `preset=narration[:speaker]` → `kind=narration` plus `speaker=<speaker>` when present
  - `repeat=header|footer` single-line chrome blocks → frontmatter `header:` / `footer:` (flag complex multi-block chrome for manual review)
  - `mb:var` → frontmatter keys (flag section-scoped conflicts)
  - `preset=image:icon icon=... alt=...` → inline `![alt](icon)` inside body
  - Bare alias presets (`cta`, `center`, `note`, `warning`) → canonical equivalents (`link:cta`, `card:note`, `card:warning`)
  - Report summary of migrated vs manual-review files.
- Run dry-run across `nui_wc2` demos/fixtures, MCP storage `documentation/`, and sample documents.
- **Exit gate:** migrated demo corpus passes `diagnoseDocument()` with 0 deprecation warnings across Web/Print/Slides.

### Phase 6 — v2.0 Clean Cut (Only After Phase 5 Passes Everywhere)

- Bump `SPEC_VERSION = '2.0'` in `NUI/md-blocks.js` and `herrbasan/md-blocks`.
- Remove legacy code paths from `NUI/md-blocks.js` and `NUI/markdown.js`:
  - Drop `mb:main`, `mb:var`, `repeat=`, `icon=`, `narration:<speaker>`, and `LEGACY_PRESET_FAMILIES` (all become loud parse/validation errors).
  - Remove `var` / `chrome` plumbing from `nui-doc-layout.js`, `nui-doc-studio.js`, and `nui-blocks-editor.js`.
- Update `parser/test/conformance.js` and `test/markdown.test.mjs` for v2.0.
- Sync `LLM-Gateway-Chat` and `nMarkdownViewer` submodules to the v2.0 commit.
- **Exit gate:** all Node suites + Doc Studio browser suite + Playground sweep + both downstream apps green on v2.0.

---

## 4. Verification Commands

```powershell
# Node suites (plain Node, zero deps)
node parser/test/run.js
node test/md-blocks-registry.test.mjs
node test/md-blocks-projection.test.mjs
node test/markdown.test.mjs
node test/doc-layout.test.mjs
node test/doc-inline.test.mjs
node test/components-registry.test.mjs
```

Browser checks (via Live Server on `127.0.0.1:5500`):
- `http://127.0.0.1:5500/test/nui-doc-studio.test.html` (currently 39/39)
- Full Playground nav sweep (`#page=*`, 0 `console.error`, 0 `pageerror`)
