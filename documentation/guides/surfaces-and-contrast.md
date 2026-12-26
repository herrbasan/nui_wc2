# Surfaces & Contrast Contract

NUI uses a **semantic surface hierarchy** over its numeric shade ramp (`--color-base`, `--color-shade1`–`--color-shade9`).

Why semantic roles exist: **elevation flips polarity between light and dark themes**, and `body` sits on a neutral middle ground (`--surface-canvas`) so recessed wells and raised containers can both separate from it. Binding a component directly to a raw `--color-shade*` or overriding `body` with `--color-base` breaks that separation in one or both themes.

---

## Surface Tiers

| Tier | Token | Light | Dark | Use for |
|------|-------|-------|------|---------|
| **L-1 · Inlaid Well** | `--surface-well` | `255` (`--color-base`) | `20` (`--color-base`) | `nui-accordion .accordion-content`, `nui-file-tree`, `nui-file-list`, `nui-code`, editor sheets, checkbox/radio wells |
| **L0 · Page Canvas** | `--surface-canvas` | `240` (`--color-shade2`) | `30` (`--color-shade1`) | `body` page ground and page-dialog header/footer. **Apps must not override `body` background.** |
| **L+1 · Raised Container** | `--surface-raised` | `250` (`--color-shade1`) | `40` (`--color-shade2`) | `nui-card`, `nui-dialog` body, `nui-sidebar`, `nui-accordion details` header, callouts |
| **L+1 · Shell Chrome** | `--surface-chrome` | `100` (`--color-shade6`) | `40` (`--color-shade2`) | `nui-app-header` — dark-slate bar that pops against light pages and sits above dark canvases (pair with `--text-on-chrome`) |
| **L+2 · Floating Surface** | `--surface-float` | `255` (`--color-base`) | `rgb(50, 50, 50)` | `nui-context-menu` / `.nui-menu-dropdown`, `nui-popover`, `.nui-select-popup` — strictly brighter than L0 and L+1 in both modes, paired with `--border-shade3` and shadow |
| **L+3 · High-Contrast Pop** | `--surface-pop` | `60` (`--color-shade8`) | `60` (`--color-shade3`) | `nui-tooltip`, `nui-context-toolbar` — guaranteed to pop over L0, L-1 (white sheets), and L+1 alike. Pair with `--text-on-pop` and `--text-on-pop-dim` |

### Transparent / Inheriting Elements
`nui-tabs` tablists, `nui-link-list` wrappers, `nui-button[variant="ghost|icon|outline"]`, `nui-accordion.nui-accordion-clean`, and `nui-badge[dot]` carry **no surface of their own** — they inherit their parent surface and only own foreground contrast plus hover/active states.

---

## Foreground & Accent Rules (WCAG AA ≥ 4.5:1)

- **Body text:** `--text-color` (primary) and `--text-color-dim` (secondary) clear 4.5:1 on every standard surface (`--surface-well`, `--surface-canvas`, `--surface-raised`, `--surface-chrome`, `--surface-float`) in both themes.
- **Pop text:** `--text-on-pop` and `--text-on-pop-dim` clear 4.5:1 on `--surface-pop`.
- **Avoid `--color-text-subtle` (`--color-shade5`, `128`) for readable text** — it falls below 4.5:1 on all light surfaces and dark `shade1`–`4`.
- **Three accent tokens, three jobs:**
  - `--color-highlight` — **outline / ring / focus / decorative marks only.** Do not use as text on light surfaces or as a fill under white text.
  - `--color-highlight-dim` — **filled surface under white text** (primary buttons, active segmented controls, skip links).
  - `--color-highlight-text` — **accent text** (`h1`, `h2`, active tabs, open accordion summaries, fold-mode active nav items). Clears 4.5:1 on canvas, well, raised, and `shade3` in both themes.

---

## Verification

Run the zero-dependency contract test after any theme change:

```bash
node test/theme-contrast.test.mjs
```
