/*
 * nDeck services — the behaviour the markup cannot express.
 *
 * Each service is independently managed. Pause and play change its state; a
 * restart shows a brief transitional state before it runs again. The state is the
 * library's own nui-badge, and this file only sets its status attribute — the dot
 * paints itself.
 */

import { nui } from '../../NUI/nui.js';

await nui.ready();

const STATES = {
	running: { status: 'online', label: 'Running' },
	paused: { status: 'neutral', label: 'Paused' },
	restarting: { status: 'connecting', label: 'Restarting' },
};

const RESTART_MS = 1200;
const timers = new Map();
const announcer = document.getElementById('nd-announce');

// The dot is the only place a service's state is shown, so a change is announced
// through a visually hidden live region rather than a visible label.
function announce(message) {
	if (!announcer) return;
	announcer.textContent = '';
	setTimeout(() => { announcer.textContent = message; }, 50);
}

function paint(row) {
	const name = row.dataset.service;
	const state = STATES[row.dataset.state] || STATES.running;
	const running = row.dataset.state === 'running';

	const dot = row.querySelector('.nd-service__dot');
	dot.querySelector('nui-badge').setAttribute('status', state.status);
	dot.setAttribute('aria-label', state.label);
	row.querySelector('nui-tooltip[data-role="state"]').textContent = state.label;

	const verb = running ? 'Pause' : 'Play';
	const toggle = row.querySelector('[data-role="toggle"]');
	toggle.querySelector('nui-icon').setAttribute('name', running ? 'pause' : 'play');
	toggle.setAttribute('aria-label', `${verb} ${name}`);
	row.querySelector('nui-tooltip[data-role="toggle"]').textContent = `${verb} ${name}`;
}

function setState(row, state, message) {
	row.dataset.state = state;
	paint(row);
	nui.notify({ content: message });
	announce(message);
}

document.querySelectorAll('.nd-service').forEach((row) => {
	row.dataset.state = 'running';
	paint(row);

	row.querySelector('[data-role="toggle"]').addEventListener('click', () => {
		clearTimeout(timers.get(row));
		const next = row.dataset.state === 'running' ? 'paused' : 'running';
		setState(row, next, `${row.dataset.service} ${next}`);
	});

	row.querySelector('[data-role="restart"]').addEventListener('click', () => {
		clearTimeout(timers.get(row));
		setState(row, 'restarting', `${row.dataset.service} restarting`);
		timers.set(row, setTimeout(() => {
			row.dataset.state = 'running';
			paint(row);
		}, RESTART_MS));
	});
});
