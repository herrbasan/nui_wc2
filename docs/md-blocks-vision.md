# MD-Blocks — Formalized Vision, Needs & Gap Audit

> **Status:** Working vision anchor (2026-12-04). Synthesized by David, Gemini (`gemini-4-neon`), and Kimi (`kimi-k31-chat`).
> **Purpose:** Keep the north star on disk so nobody has to hold the whole design in working memory while cleaning up the spec, renderer, and Doc Studio.

---

## 1. The `n0b` Vision

In the `n0b` ecospace, documents exist to make information and concepts digestible for humans — while recognizing that knowledge itself will increasingly live in databases reduced on demand by models. Instead of replicating Word, PowerPoint, and CMS workflows, `n0b` consolidates them into one AI-driven workspace:

```text
Knowledge / DB + AI reduction  →  MD-Blocks (single canonical source)  →  Human polish (Doc Studio)  →  Disposable exports (Web, PDF/Print, Slides)
```

- **MD-Blocks is a boring, dependable projection and interchange layer**, not a CMS, page builder, or template language.
- **Portable CommonMark first:** ordinary Markdown stays readable and useful without an MD-Blocks renderer.
- **Machine-readable and guessable:** an LLM must be able to emit valid, clean documents from a tiny vocabulary without memorizing 30 CSS variants or positional tricks.
- **Editor-safe:** a visual editor (Doc Studio / Blocks Editor) must know every legal node, attribute, and preset from one canonical source — never by reverse-engineering CSS classes or guessing schemas.
- **Two target operations, never conflated:**
  1. **Render:** project the same canonical document through a target profile (Web, PDF/Print, Slides).
  2. **Derive:** when a target needs structural reduction (e.g. report → slide deck), AI creates a separate linked derivative document rather than stuffing target conditionals into the source.

---

## 2. First-Principles Needs Map

### A. What the Document needs to express

1. **Identity & context** — title, language, authorship, dates, provenance/derivation link, and export defaults (YAML frontmatter).
2. **Ordered hierarchy** — unambiguous reading order, headings, and logical `section` divisions (`---`) that survive reflow across Web, PDF, and Slides.
3. **Native prose structures** — paragraphs, headings, ordered/unordered lists, tables with headers, `>` blockquotes (quotations & attribution), code spans/blocks.
4. **Addressable grouping** — `mb:block` for stable identity (`id`), explicit kind, semantics, or framing. Bare consecutive prose is the *same logical block* without a wrapper.
5. **Side-by-side comparison** — `mb:columns` / `mb:col` with deterministic vertical stacking where a target cannot render columns.
6. **Unified Media** — **one** concept covering image, video, and audio in **2 shapes**: single item or ordered collection, with caption, alt text, and target fallback metadata (poster, transcript). Target profiles decide presentation (Web player vs PDF poster + link).
7. **First-class Links** — internal (same document / workspace), external URL, reference, and downloadable attachment. Authored as ordinary Markdown links in source, but tracked, validated, and given honest export fallbacks by the parser, editor, and exporter.
8. **Semantic emphasis & framing** — two semantic callout roles (`note`, `warning`) that survive every export, and **one** visual frame (`card`), distinct from `>` blockquote.

### B. What the Creator needs (AI + Human)

- **Small, closed core vocabulary** — predictable for LLMs and clean as a Doc Studio palette.
- **No schema-changing presets** — changing a visual style must never change what a node *is*, what attributes are valid, or how its body parses.
- **One logical block model in Doc Studio** — bare prose and explicit `mb:block` are one user-facing concept; serialization stays lossless and byte-preserving for untouched nodes.
- **Safe AI/human co-editing** — stable node IDs, ID-addressed patching, undo, and diffs that never silently clobber untouched content.
- **Honest diagnostics & target previews** — surface broken links, workspace-only links leaving the workspace, missing alt text, and target fallbacks (e.g. video → poster + link in PDF) before export.

### C. What the Consumer needs (Web / PDF / Slides / TTS / Machine)

- **Scannable hierarchy & stable reading order** independent of visual CSS placement.
- **Graceful target degradation** — no dependence on color, hover, playback, or workspace access for essential meaning.
- **Accessibility & TTS clarity** — real semantic HTML, alt text distinct from captions, transcripts where needed, clean reading order.
- **Portable asset packaging** — deterministic asset manifest, explicit missing-asset diagnostics, reproducible export resources.
- **Deterministic parsed model** — node kinds, IDs, links, and media relationships readable without inferring from CSS classes or file extensions.

---

## 3. Non-Negotiable Invariants

1. **Presets are presentation-only.** A `preset` may change appearance and target rendering, never node type, valid attributes, or body grammar.
2. **One canonical capability registry.** A single versioned, machine-readable registry declares every core kind, attribute, preset, extension, target behavior, and fallback. Parser, renderer, Doc Studio, Blocks Editor, validator, and docs all consume or test against it.
3. **Explicit schema-bearing kinds.** Core kinds are `prose` (default, implicit) and `media` (single or collection of image/video/audio). Extensions (such as `narration`) use explicit kinds, never preset-slot overloading.
4. **Content lives in Markdown.** Assets and links belong in the Markdown body (not hidden in directive attributes) so generic CommonMark previews remain honest.
5. **Graceful degradation always.** Unknown presets or unsupported extensions render their underlying content cleanly with a diagnostic — never disappearing silently.

---

## 4. Current Reality vs. Vision — Gap & Disposition Audit

Audited against: `md-blocks-spec.md` (v1.10), `NUI/markdown.js`, `NUI/css/nui-theme.css`, `NUI/lib/modules/nui-doc-studio-inspector.js`, `NUI/lib/modules/nui-blocks-editor.js`, and `Playground/pages/experiments/md-blocks-demo.md`.

### A. Five-way preset drift (Architecture Gap)

There is currently **no shared registry**. Five places each maintain a different list:

- **Spec §5.1:** starter table (`card:*`, `narration`, `image:*`, `gallery:*`, `link:*`, `player`, `list:*`, `table:*`, `section:band|cover`, `page-break`).
- **`NUI/markdown.js` (`MB_KNOWN_PRESET_FAMILIES`):** 19 families including bare aliases (`note`, `warning`, `cta`, `lead`, `center`, `top`, `bottom`) alongside structured equivalents (`card:note`, `link:cta`).
- **`NUI/css/nui-theme.css`:** implements undocumented variants (`cover:banner`, `cover:strip`, `cover:square`, `band:inverted`, `card:scrim`, `table:clean:fit`, `table:plain`).
- **`NUI/lib/modules/nui-doc-studio-inspector.js`:** hardcoded incomplete subset — misses `cover:banner`, `image:left/right`, `gallery:featured/row/masonry`, `table:clean/specs/fit`, `list:steps/features`, `link:cta/download`, `card:stat` on cols, and `narration:<speaker>`.
- **`NUI/lib/modules/nui-blocks-editor.js`:** a 5th hardcoded list adding `card:scrim:bottom`, `card:scrim:bottom-left`, `card:scrim:top-left`, `gallery:slideshow`.

### B. Feature-by-feature disposition

| Current construct | Disposition | Reason |
|---|---|---|
| YAML frontmatter + CommonMark + tables + `>` blockquote | **KEEP IN CORE** | The portable substrate. |
| `---` / `mb:section` | **KEEP IN CORE** | Primary structural and projection boundary. |
| `mb:columns` / `mb:col` | **KEEP IN CORE** | Essential side-by-side layout for briefs & slides; stacks cleanly. |
| `mb:block` + stable `id` + `label` + `data:` | **KEEP IN CORE** | Addressable grouping and lossless round-trip unit. |
| `preset=card` (single framed container) | **KEEP IN CORE** | One visual frame, distinct from `>` blockquote. |
| `note` / `warning` | **KEEP AS SEMANTIC ROLES** | Meaning that must survive export; decouple from `card` (`role=note\|warning`). |
| Media: single item + collection (image / video / audio) | **UNIFY IN CORE** | One `kind=media` concept with 2 shapes + caption/alt/fallback; projection renders player vs poster+link. |
| Links (internal / workspace / external / attachment) | **FIRST-CLASS IN MODEL** | Keep Markdown syntax; add link classification, validation, and export diagnostics in parser & editor. |
| `card:quote`, `card:stat`, `card:teaser`, `card:scrim*`, `card:good`, `card:danger`, `card:accent` | **DEMOTE / CUT FROM CORE** | `card:quote` duplicates `>`; the rest are theme/editorial style extensions, not core semantics. |
| `image:hero*`, `image:left/right*`, `image:contain`, `gallery:featured/mosaic/row/masonry/slideshow` | **DEMOTE TO STYLE EXTENSIONS** | Pure presentation on top of the 2 core media shapes. |
| `band*`, `cover*`, `lead`, `center/top/bottom`, `table:*`, `list:*`, `link:cta/download` | **DEMOTE TO STYLE EXTENSIONS** | Visual treatments; keep working in NUI theme, remove from portable core contract. |
| `narration` (for `n0b` decks/TTS) | **WORKFLOW EXTENSION (FIX SCHEMA)** | Keep for `n0b` narrated decks, but move speaker out of `preset` (`kind=narration speaker=... name=... audio=...`). |
| `page-break` | **WORKFLOW EXTENSION** | Print-only projection hint; declared explicitly in registry. |
| `preset=image:icon` + `icon=`/`alt=` attributes | **FIX / REMOVE FROM CORE** | Violates "content lives in Markdown" and couples attributes to a preset. |
| `mb:main` + block `repeat=header/footer` | **DEMOTE / SIMPLIFY** | Overlaps frontmatter chrome; keep legacy parser read-support, prefer frontmatter/export profiles for authoring. |
| `mb:var` | **CUT FROM AUTHORING CORE** | Seed of a template/conditional language; replace with frontmatter/export profiles and derived documents. |
| Bare alias families (`note`, `warning`, `cta`, `center`, `top`, `bottom`) | **DEPRECATE** | Multiply grammar without adding meaning. |

### C. Doc Studio gaps exposed by the full demo

1. **Hardcoded preset dropdowns** drift from the renderer and hide or misrepresent demo blocks.
2. **Two mental models for prose** — bare Markdown leaves vs explicit `mb:block` wrappers are surfaced differently in outline, canvas, and inspector.
3. **No unified Media inspector** — media controls assume a single `<img>` (`src`, `alt`, `caption`, `preset`), lacking collection, video/audio, poster, and transcript support.
4. **No first-class Link inspector / diagnostics** — no visibility into internal vs external targets or export breakage.
5. **No target-projection diagnostics** — Web / Print / Slides mode buttons exist in the toolbar, but there is no declared target contract or fallback warning surface.

### D. Blindspots & AI-Native Leverage (Kimi review)

- **Provenance is a merge problem (`stale ≠ dirty`):** Document-level frontmatter links cannot tell which block went stale after a DB update vs which block a human edited. Per-block sidecar lineage + reviewable 3-way merge keeps AI updates and human edits compatible without adding Markdown syntax.
- **Non-prose knowledge (charts/diagrams/metrics):** Never regress to flat PNGs. In `n0b`, `nCharts` already pairs vector SVG with a `.json` semantic spec — a normal Media block can carry both visual output and machine-readable truth.
- **Measurable projection, not "hope CSS copes":** Print pagination, orphan headings, slide overflow, and externalized workspace links need concrete diagnostics — feeding an `emit → project → measure → patch` AI repair loop.
- **Paste honesty:** Doc Studio must flag lossy external HTML/Word pastes rather than silently mangling them.
- **Fork for the reader, not just the format:** From one boring source, derive a managed family (brief, board deck, localized guide) with reviewable deltas rather than full overwrites.

---

## 5. Recommended Execution Order

> **Editor parity policy (2026-12-04):** `nui-blocks-editor` (structured card editor, used by `nMarkdownViewer`) and `nui-doc-studio` (WYSIWYG canvas) are developed **in sync** against `NUI/md-blocks-registry.js` and `NUI/md-blocks-diagnostics.js`. The first canvas attempt (`nui-doc-editor`) is approved for retirement (shared core modules `nui-doc-layout.js`, `nui-doc-inline.js`, and `nui-doc-commands.js` remain).

1. **Define the canonical capability registry** (one machine-readable module/JSON in `NUI/` describing core kinds, roles, core preset, workflow extensions, style extensions, and Web/Print/Slides fallbacks).
2. **Wire Doc Studio + renderer + conformance tests to the registry** so drift becomes impossible and both editors stop hardcoding lists.
3. **Apply minimal additive spec cleanup** (explicit `kind=media` / `kind=narration`, `role=note|warning`, speaker out of `preset`) while keeping legacy readers compatible.
4. **Unify Doc Studio's block model, Media inspector, and Link diagnostics** against the clean core.
5. **Define & test the 3 export profiles** (Web, PDF/Print, Slides) with golden fixtures.
