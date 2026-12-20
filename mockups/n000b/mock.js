/*
 * n000b mockups — the behaviour the markup cannot express.
 *
 * One file for the three ingest screens. Every block is a no-op when its markup
 * is absent, so a screen only pays for what it uses.
 */

import { nui } from '../../NUI/nui.js';

await nui.ready();

/* ── theme ───────────────────────────────────────────────────────────
   NUI resolves light/dark from `color-scheme` on the document element, and
   leaves it alone when the host ships the theme stylesheet itself — which these
   mockups do. So the toggle here owns both the switch and its persistence. */

const savedTheme = localStorage.getItem('nui-theme');
if (savedTheme) document.documentElement.style.colorScheme = savedTheme;

document.addEventListener('click', (event) => {
	const el = event.target.closest('[data-action="toggle-theme"]');
	if (!el) return;
	const next = document.documentElement.style.colorScheme === 'dark' ? 'light' : 'dark';
	document.documentElement.style.colorScheme = next;
	localStorage.setItem('nui-theme', next);
});

/* ── the shared context bar ──────────────────────────────────────────
   One bar for the whole surface. It exists only while a row is hovered or
   focused, and it carries provenance plus the two actions that row allows. */

const bar = document.querySelector('.mk-ctxbar');

if (bar) {
	const addr = bar.querySelector('.mk-ctxbar__addr');
	const tags = bar.querySelector('.mk-ctxbar__tags');
	let current = null;
	let hideTimer = 0;

	const show = (row) => {
		clearTimeout(hideTimer);
		current = row;
		addr.textContent = row.dataset.ctxAddr || '';
		if (tags) tags.textContent = row.dataset.ctxTags || '';
		bar.dataset.open = 'true';
	};

	const hide = () => {
		bar.dataset.open = 'false';
		current = null;
	};

	const hideSoon = () => {
		hideTimer = setTimeout(hide, 140);
	};

	document.querySelectorAll('[data-ctx]').forEach((row) => {
		row.addEventListener('mouseenter', () => show(row));
		row.addEventListener('mouseleave', hideSoon);
		row.addEventListener('focusin', () => show(row));
		row.addEventListener('focusout', hideSoon);
	});

	bar.addEventListener('mouseenter', () => clearTimeout(hideTimer));
	bar.addEventListener('mouseleave', hideSoon);

	document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });

	bar.querySelectorAll('[data-mk-act]').forEach((button) => {
		button.addEventListener('click', () => {
			if (!current) return;
			nui.notify({
				content: `${button.dataset.mkAct} — ${current.dataset.ctxAddr || 'selection'}`,
				banner: true,
				autoClose: 2600
			});
		});
	});
}

/* ── facts: approving a fact is the only thing a row does ─────────── */

document.querySelectorAll('.mk-fact input[type="checkbox"]').forEach((box) => {
	box.addEventListener('change', () => {
		const row = box.closest('.mk-fact');
		if (!row) return;
		row.dataset.awaiting = box.checked ? 'false' : 'true';
		const label = row.querySelector('.mk-fact__key');
		nui.notify({
			content: `${box.checked ? 'Approved' : 'Withdrawn'} — ${label ? label.textContent : 'fact'}`,
			banner: true,
			autoClose: 2400
		});
	});
});

/* ── proposals and repairs: a mockup answers, it does not pretend ─── */

document.querySelectorAll('[data-mk-say]').forEach((button) => {
	button.addEventListener('click', () => {
		nui.notify({ content: button.dataset.mkSay, banner: true, autoClose: 2600 });
	});
});

/* ── the steps / workspace switch ────────────────────────────────────
   Progress and the review surface are two views of one ingest, so the switch
   moves between them instead of ending the progress view. */

document.addEventListener('click', (event) => {
	const go = event.target.closest('[data-mk-go]');
	if (go) window.location.href = go.dataset.mkGo;
});

/* ── the ingest drop: the whole screen is the target ─────────────── */

document.addEventListener('nui-dropzone-drop', (event) => {
	const files = event.detail?.dataTransfer?.files;
	const count = files ? files.length : 0;
	const names = files ? [...files].map((file) => file.name).slice(0, 3).join(', ') : '';
	nui.notify({
		content: count
			? `${count} document${count === 1 ? '' : 's'} received${names ? ` — ${names}` : ''}`
			: 'Nothing to ingest',
		banner: true,
		autoClose: 3200
	});
});

/* ── the split handle ─────────────────────────────────────────────── */

const handle = document.querySelector('.mk-split__handle');

if (handle) {
	const split = handle.closest('.mk-split');
	let dragging = false;

	const move = (event) => {
		if (!dragging) return;
		const width = window.innerWidth - event.clientX;
		const clamped = Math.max(18 * 16, Math.min(34 * 16, width));
		split.style.gridTemplateColumns = `minmax(0, 1fr) 1px minmax(0, ${clamped}px)`;
	};

	handle.addEventListener('pointerdown', (event) => {
		dragging = true;
		handle.setPointerCapture(event.pointerId);
	});
	handle.addEventListener('pointermove', move);
	handle.addEventListener('pointerup', () => { dragging = false; });
	handle.addEventListener('pointercancel', () => { dragging = false; });
}

/* ── the tools rail: data in the markup, rendered by the library ──── */

document.querySelectorAll('[data-mk-tree]').forEach((list) => {
	const source = document.getElementById(list.dataset.mkTree);
	if (!source || typeof list.loadData !== 'function') return;
	list.loadData(JSON.parse(source.textContent));
	const active = list.getAttribute('data-mk-active');
	if (active) list.setActive(`a[href="${active}"]`);
});
