// Shared visual surface and control builders for contextual editing UI. Hosts own
// positioning, selection, commands and history; this module owns no event handlers.

class NuiContextToolbar extends HTMLElement {
	connectedCallback() {
		if (!this.hasAttribute('role')) this.setAttribute('role', 'toolbar');
	}

	get open() {
		return this.hasAttribute('open');
	}

	set open(value) {
		this.toggleAttribute('open', Boolean(value));
	}
}

function applyAttributes(el, attrs) {
	for (const [name, value] of Object.entries(attrs || {})) el.setAttribute(name, String(value));
}

function makeContextButton(doc, { icon = null, text = null, label = '', pressed = null, disabled = false, className = '', attrs = {} } = {}) {
	const button = doc.createElement('button');
	button.type = 'button';
	button.className = ['nct-btn', icon && !text ? 'nct-icon-btn' : '', className].filter(Boolean).join(' ');
	if (label) {
		button.setAttribute('title', label);
		button.setAttribute('aria-label', label);
	}
	if (pressed !== null) button.setAttribute('aria-pressed', String(Boolean(pressed)));
	button.disabled = disabled;
	applyAttributes(button, attrs);
	if (icon) {
		const glyph = doc.createElement('nui-icon');
		glyph.setAttribute('name', icon);
		button.appendChild(glyph);
	}
	if (text !== null) {
		const span = doc.createElement('span');
		span.className = 'nct-label';
		span.textContent = text;
		button.appendChild(span);
	}
	return button;
}

function makeContextSeparator(doc) {
	const separator = doc.createElement('span');
	separator.className = 'nct-sep';
	separator.setAttribute('aria-hidden', 'true');
	return separator;
}

function makeContextSegment(doc, { label, items }) {
	const segment = doc.createElement('div');
	segment.className = 'nct-seg';
	segment.setAttribute('role', 'group');
	segment.setAttribute('aria-label', label);
	for (const item of items) segment.appendChild(makeContextButton(doc, item));
	return segment;
}

if (!customElements.get('nui-context-toolbar')) {
	customElements.define('nui-context-toolbar', NuiContextToolbar);
}

export { NuiContextToolbar, makeContextButton, makeContextSeparator, makeContextSegment };
export default NuiContextToolbar;
