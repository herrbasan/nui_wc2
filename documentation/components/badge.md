# Badge (`nui-badge`)

Badges provide contextual status information through two complementary patterns: standalone labels for inline status indication, and overlay indicators for notification counts and alerts. The component prioritizes visual clarity while maintaining semantic meaning.

## 1. Standalone Badges (`<nui-badge>`)

Use `<nui-badge>` for inline status labels like "New", "Pending", or "Active". These are semantic elements that communicate state.

### HTML Structure

```html
<nui-badge>Default</nui-badge>
<nui-badge variant="primary">Primary</nui-badge>
<nui-badge variant="success">Success</nui-badge>
<nui-badge variant="warning">Warning</nui-badge>
<nui-badge variant="danger">Danger</nui-badge>
<nui-badge variant="info">Info</nui-badge>
```

### Attributes

| Attribute | Type   | Default | Description |
|-----------|--------|---------|-------------|
| `variant` | string | -       | Changes the color scheme of the badge. Valid options are `primary`, `success`, `warning`, `danger`, and `info`. If omitted, the badge renders in its default neutral state. |

## 2. Integrated Status Attribute (`data-badge`)

The `data-badge` attribute enables notification dots and counts on any element without additional DOM overhead. CSS pseudo-elements handle the visual presentation.

### Usage

Add `data-badge="value"` to your container (like an `<nui-button>`).

#### Action Delegates

NUI provides optional declarative bindings for `nui-action-badge` to automatically manipulate simple numeric indicators. Since `data-badge` is just an attribute on an element, you must handle the event listener manually in your page logic or route it appropriately (see Interactive Example).

### Attributes

| Attribute | Type   | Default | Description |
|-----------|--------|---------|-------------|
| `data-badge`| string | -     | Injects a pseudo-element notification indicator showing the string value provided. An empty string `""` renders a small unnumbered dot. |

```html
<!-- Notification count -->
<nui-button data-badge="3">
    <button aria-label="Messages">
        <nui-icon name="mail"></nui-icon>
    </button>
</nui-button>

<!-- Alert indicator -->
<nui-button data-badge="!">
    <button aria-label="Warnings">
        <nui-icon name="warning"></nui-icon>
    </button>
</nui-button>

<!-- Simple dot (empty string) -->
<nui-button data-badge="">
    <button aria-label="New activity">
        <nui-icon name="notifications"></nui-icon>
    </button>
</nui-button>
```

### Dynamic Updates

Dynamic updates work by changing the `data-badge` attribute using vanilla JavaScript.

```javascript
const btn = document.getElementById('inbox-btn');

// Update badge count
btn.setAttribute('data-badge', '12');

// Clear badge entirely
btn.removeAttribute('data-badge');
```

## 3. Connection Status (`status`)

For real-time surfaces — presence, socket state, service health — `status` puts a colour-coded dot before the label and, for transitional values, animates it.

```html
<nui-badge status="online">Online</nui-badge>
<nui-badge status="away">Away</nui-badge>
<nui-badge status="offline">Offline</nui-badge>
<nui-badge status="neutral">Not deployed</nui-badge>

<!-- Transitional — the dot pulses while the state is still moving -->
<nui-badge status="connecting">Connecting…</nui-badge>
<nui-badge status="retrying">Retrying…</nui-badge>

<!-- Combines with a variant: dot and accent bar together -->
<nui-badge status="offline" variant="danger">Disconnected</nui-badge>
```

### Attributes

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | string | - | Adds a leading status dot. One of `online` (green), `away` (yellow), `offline` (red), `neutral` (grey), `connecting` (highlight, pulsing), `retrying` (yellow, pulsing). An unrecognised value falls back to a grey dot. |

### Notes

- **The label carries the meaning.** The dot is a CSS pseudo-element, so it is invisible to screen readers and needs no `aria-label` — "Online" already reads correctly. Do not ship a dot without text.
- **Update it like any other attribute:** `el.setAttribute('status', 'online')` / `el.removeAttribute('status')`. The colour change is instant; the pulse starts and stops with the value.
- **Motion is respected.** The pulse is suppressed under `prefers-reduced-motion: reduce` by the theme's global rule, and `connecting` vs `retrying` still differ by colour.
- **Use `neutral` for gray.** It is a named state painted with the palette's neutral, so a consumer never has to pass a value the component does not recognise to get a grey dot. An unrecognised value still falls back to a grey dot, but that fallback is a mistake path, not the supported way to ask for gray.

## 4. Dot-Only Status (`dot`)

For quiet monitoring surfaces — a service list, a fleet overview — where a row's job is to say *is it
running*, `dot` removes the badge shell. No border, no background, no padding, and no leftover dot
margin: the status dot becomes the whole element, bare and centred.

```html
<nui-badge status="online" dot></nui-badge>
<nui-badge status="away" dot></nui-badge>
<nui-badge status="offline" dot></nui-badge>
<nui-badge status="neutral" dot></nui-badge>
```

### Attributes

| Attribute | Type    | Default | Description |
|-----------|---------|---------|-------------|
| `dot`     | boolean | -       | Removes the badge shell so only the status dot renders. A modifier on `status` — without a status there is no dot to draw. |

### Notes

- **A dot-only badge carries no text, so the consumer names it.** Give it `role="img"` and an
  `aria-label`, and pair it with `nui-tooltip` for the hover and focus explanation. `nui-tooltip`
  sets `aria-describedby` on its target and shows on both hover and keyboard focus.
- **Give it a hit area.** The element is the dot — 0.5rem square — so wrap it in something with a
  comfortable size, or put the tooltip on the row that contains it.
- **A variant cannot leak in.** `dot` is declared after the variant rules and resets the border, so
  `variant="success"` on a dot-only badge paints nothing.
- **Everything else is unchanged.** `status` still picks the colour, `connecting` and `retrying`
  still pulse, and updating the attribute still repaints instantly.

## When to Use Which?

- **`<nui-badge>` Standalone badges**: Category labels, workflow states, version tags
- **`status`**: Live connection or presence state on a real-time surface
- **`status` + `dot`**: The same state as a bare indicator on a quiet monitoring surface, where the row's job is only to say whether it is running
- **`data-badge` indicators**: Notification counts, unread indicators, status alerts over existing icons/buttons

The `data-badge` approach keeps DOM structure minimal while providing flexible visual indicators.
