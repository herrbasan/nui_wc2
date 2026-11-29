# nui-context-toolbar

Shared visual surface for contextual editing controls. Used by `nui-table-editor` and
`nui-doc-editor`. It deliberately owns **styling and state only**: the host positions
the toolbar, selects its contents, handles commands, and owns history.

## Setup

```html
<link rel="stylesheet" href="NUI/css/modules/nui-context-toolbar.css">
<script type="module" src="NUI/lib/modules/nui-context-toolbar.js"></script>
```

## Declarative usage

```html
<nui-context-toolbar open aria-label="Formatting controls">
    <div class="nct-seg" role="group" aria-label="Alignment">
        <button type="button" class="nct-btn nct-icon-btn" aria-pressed="true" aria-label="Align left">
            <nui-icon name="format_align_left"></nui-icon>
        </button>
        <button type="button" class="nct-btn nct-icon-btn" aria-pressed="false" aria-label="Align right">
            <nui-icon name="format_align_right"></nui-icon>
        </button>
    </div>
    <span class="nct-sep" aria-hidden="true"></span>
    <button type="button" class="nct-btn" aria-pressed="false">
        <nui-icon name="view_column"></nui-icon>
        <span class="nct-label">Header row</span>
    </button>
</nui-context-toolbar>
```

The host adds `role="toolbar"` automatically when no role is supplied. `open` is a
boolean attribute and property. A closed toolbar has `visibility: hidden` and
`pointer-events: none`, so its controls do not remain in the tab order.

```javascript
const toolbar = document.querySelector('nui-context-toolbar');
toolbar.open = true;
toolbar.open = false;
```

## Control classes

| Class | Purpose |
|-------|---------|
| `.nct-btn` | Shared button base: hover, focus, disabled and pressed states |
| `.nct-icon-btn` | Fixed-square icon-only variant |
| `.nct-seg` | One shaded well for a segmented control |
| `.nct-sep` | Hairline separator |
| `.nct-label` | Optional visible label beside an icon |

- **Pressed:** use `aria-pressed="true"` / `"false"`. Pressed is the neutral
  `--color-shade4` fill, not an accent fill.
- **Disabled:** use the native `disabled` attribute.
- **Inputs:** native inputs inside the component receive the same compact field style;
  the host controls their width.
- **Rows:** hosts may use their own row/mode classes. Layout coordinates, z-index,
  flipping and the decision to open remain host-owned.
- The component adds no keyboard handlers, events, shadow DOM, selection model or
  command dispatch.

## Builder API

Builders keep host delegation attributes on the button itself:

```javascript
import {
    makeContextButton,
    makeContextSegment,
    makeContextSeparator
} from 'NUI/lib/modules/nui-context-toolbar.js';

const bold = makeContextButton(document, {
    icon: 'format_bold',
    label: 'Bold',
    pressed: false,
    attrs: { 'data-cmd': 'strong' }
});

const alignment = makeContextSegment(document, {
    label: 'Alignment',
    items: [
        { icon: 'format_align_left', label: 'Align left', pressed: true },
        { icon: 'format_align_right', label: 'Align right', pressed: false }
    ]
});

toolbar.append(bold, makeContextSeparator(document), alignment);
```

`makeContextButton` also accepts `text`, `disabled` and `className`. `attrs` is an
attribute bag applied directly to the `<button>`, which lets hosts retain their event
delegation and focus-restoration selectors.
