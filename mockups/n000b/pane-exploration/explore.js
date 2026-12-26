/*
 * Pane exploration.
 *
 * A session owns everything: which panes are open, their tabs and widths, the
 * file browser, the chat and the state of both docks. Switching sessions swaps
 * all of it. A closed pane is not lost — it goes into the session's history and
 * can be recalled from the overview.
 *
 * Every pane collapses to a vertical tab, and every separation resizes.
 */

import { nui } from '../../../NUI/nui.js';
import '../../../NUI/lib/modules/nui-file-tree.js';
import '../../../NUI/lib/modules/nui-doc-studio.js';
import { contextMenu } from '../../../NUI/lib/modules/nui-context-menu.js';

await nui.ready();

/* ── theme ─────────────────────────────────────────────────────────── */

const savedTheme = localStorage.getItem('nui-theme');
if (savedTheme) document.documentElement.style.colorScheme = savedTheme;

document.addEventListener('click', (event) => {
	const el = event.target.closest('[data-action="toggle-theme"]');
	if (!el) return;
	const next = document.documentElement.style.colorScheme === 'dark' ? 'light' : 'dark';
	document.documentElement.style.colorScheme = next;
	localStorage.setItem('nui-theme', next);
});

/* ── the three spaces ──────────────────────────────────────────────── */

const folder = (name, children) => ({
	name,
	kind: 'dir',
	children: children.map((child) => (typeof child === 'string' ? { name: child, kind: 'file' } : child))
});

const series = (count, make) => Array.from({ length: count }, (_, index) => make(index));

// The workspace is the only space anything is written to — by a person or by an
// agent. The other two are read-only and are entered by adding from them. A
// private session reaches all three; a shared one has no user space at all.
const SPACES = {
	workspace: { label: 'Workspace', access: 'write' },
	user: {
		label: 'User space',
		access: 'read',
		root: folder('User space', [
			folder('Documents', [
				folder('2026', ['Q1-review.docx', 'Q2-review.docx', 'Q3-review.docx', 'Q4-review.docx', 'revenue-model.xlsx']),
				folder('Contracts', ['Miller-v-Acme-MSA.pdf', 'addendum-b.pdf', 'nda-acme.pdf', 'msa-2025.pdf', 'sow-pilot.pdf']),
				folder('Notes', ['meeting-2026-11-04.md', 'meeting-2026-11-18.md', 'meeting-2026-12-02.md', 'one-on-one-david.md', 'reading-list.md'])
			]),
			folder('Pictures', [
				folder('2026-11-retreat', series(14, (i) => `IMG_${4021 + i}.jpg`)),
				folder('product-shots', series(9, (i) => `shot-${String(i + 1).padStart(2, '0')}.png`)),
				folder('screenshots', series(7, (i) => `screen-${i + 1}.webp`))
			]),
			folder('Media', [
				folder('interviews', ['call-2026-10-02.mp4', 'call-2026-10-16.mp4', 'call-2026-11-06.mp4', 'call-2026-12-01.mp4']),
				folder('recordings', ['standup-2026-12-01.m4a', 'standup-2026-12-08.m4a', 'retro-q4.m4a'])
			]),
			folder('Data', [
				folder('exports', ['revenue-2026.csv', 'churn-by-segment.csv', 'headcount.csv', 'pipeline.csv'])
			])
		])
	},
	company: {
		label: 'Company space',
		access: 'read',
		root: folder('Company space', [
			folder('Legal', [
				folder('Templates', ['MSA-template-2026.docx', 'nda-template.docx', 'sow-template.docx']),
				folder('Policies', ['retention-policy.pdf', 'data-protection.pdf', 'access-control.pdf'])
			]),
			folder('Finance', [
				folder('2025', ['q1-2025.pdf', 'q2-2025.pdf', 'q3-2025.pdf', 'q4-2025.pdf']),
				folder('2026', ['q1-2026.pdf', 'q2-2026.pdf', 'q3-2026.pdf', 'budget-2027.xlsx', 'board-pack-q4.pdf'])
			]),
			folder('People', [
				folder('Handbook', ['onboarding.md', 'security.md', 'benefits.md', 'travel.md']),
				folder('Hiring', ['roles.md', 'scorecard.md', 'interview-questions.md'])
			]),
			folder('Brand', [
				folder('Logos', series(6, (i) => `logo-${i + 1}.svg`)),
				folder('Guidelines', ['brand-book.pdf', 'typography.pdf']),
				folder('Campaigns', series(8, (i) => `campaign-${String(i + 1).padStart(2, '0')}.jpg`))
			]),
			folder('Engineering', [
				folder('Runbooks', ['deploy.md', 'rollback.md', 'incident.md', 'oncall.md']),
				folder('Architecture', ['overview.md', 'storage.md', 'search.md'])
			])
		])
	}
};

function withPaths(node, parent = '') {
	node.path = parent ? `${parent}/${node.name}` : node.name;
	if (node.children) node.children.forEach((child) => withPaths(child, node.path));
	return node;
}

withPaths(SPACES.user.root);
withPaths(SPACES.company.root);

// nui-file-tree copies a fixed set of fields onto the entries it emits, so the
// origin of a workspace file is kept here and read back by path.
const entryMeta = new Map();

function findIn(root, path) {
	if (!path || path === root.path) return root;

	let node = root;
	for (const segment of path.split('/').slice(1)) {
		node = node.children?.find((child) => child.name === segment);
		if (!node) return null;
	}
	return node;
}

// A linked entry is a view of the source, not a second original: it keeps the
// source path so removing it never touches the file it came from. The origin
// badge sits on the linked root only — repeating it down a whole folder is noise.
function cloneLinked(entry, isRoot = true) {
	const source = findIn(SPACES[entry.from].root, entry.path);
	if (!source) return { name: entry.name, kind: entry.kind, origin: entry.from, source: entry.path };

	const copy = {
		name: source.name,
		kind: source.kind,
		origin: entry.from,
		source: source.path,
		linkedRoot: isRoot
	};
	if (isRoot) copy.badge = entry.from === 'user' ? 'my files' : 'company';
	if (source.children) copy.children = source.children.map((child) => cloneLinked({ ...entry, path: child.path }, false));
	return copy;
}

// Three origins, because provenance differs even where the bytes are equally
// native: authored here, imported through the workspace's own ingest, or a view
// of a file that lives in another space.
function workspaceRoot(s) {
	const own = (name, origin) => {
		const published = s.published.includes(name);
		const revision = revisions.get(name);
		return { name, kind: 'file', origin, published, badge: published ? 'published' : revision ? `v${revision}` : undefined };
	};

	return folder('Workspace', [
		folder('Created here', s.created.map((name) => own(name, 'here'))),
		folder('Imported', s.imported.map((name) => own(name, 'imported'))),
		folder('Linked', s.linked.map(cloneLinked))
	]);
}

function registerMeta(node) {
	if (node.origin) entryMeta.set(node.path, { origin: node.origin, source: node.source, published: node.published, root: node.linkedRoot === true });
	(node.children || []).forEach(registerMeta);
}

function rootOf(spaceId) {
	if (spaceId !== 'workspace') return SPACES[spaceId].root;

	const root = withPaths(workspaceRoot(session()));
	entryMeta.clear();
	registerMeta(root);
	return root;
}

const spacesFor = (s) => (s.shared ? ['workspace', 'company'] : ['workspace', 'user', 'company']);

function spaceOfPath(path) {
	return Object.keys(SPACES).find((id) => path === SPACES[id].label || path.startsWith(`${SPACES[id].label}/`));
}

function findNode(spaceId, path) {
	return findIn(rootOf(spaceId), path);
}

/* ── file kinds and thumbnails ─────────────────────────────────────── */

const KINDS = {
	documents: ['.pdf', '.docx', '.md', '.txt', '.pptx'],
	images: ['.jpg', '.png', '.webp', '.svg', '.gif'],
	media: ['.mp4', '.mov', '.m4a', '.mp3', '.wav'],
	data: ['.csv', '.xlsx', '.json']
};

const extensionOf = (name) => name.slice(name.lastIndexOf('.')).toLowerCase();

function kindOf(name) {
	const extension = extensionOf(name);
	const match = Object.entries(KINDS).find(([, list]) => list.includes(extension));
	return match ? match[0] : 'other';
}

// The demo images the Playground ships: 118 pictures, five sizes each.
const IMAGE_COUNT = 118;
const pad = (value) => String(value).padStart(3, '0');
const imageIndex = (name) => {
	const digits = name.match(/(\d+)/);
	const base = digits ? Number(digits[1]) : [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
	return 1 + (base % IMAGE_COUNT);
};
const thumbUrl = (name) => `../../../Playground/images/Random_Picts/160p/${pad(imageIndex(name))}.webp`;
const fullUrl = (name) => `../../../Playground/images/Random_Picts/800p/${pad(imageIndex(name))}.webp`;

// An invented waveform for video and audio, which have no picture of their own.
function waveform(seed) {
	const bars = series(14, (i) => `<rect x="${8 + i * 10}" y="${60 - ((seed * (i + 3)) % 34)}" width="6" height="${10 + ((seed * (i + 3)) % 34)}" rx="2" fill="hsl(${seed % 360} 40% 60%)"/>`).join('');
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="hsl(${seed % 360} 20% 22%)"/>${bars}</svg>`;
	return `url('data:image/svg+xml;utf8,${encodeURIComponent(svg)}')`;
}

function thumbnail(name) {
	const kind = kindOf(name);
	const seed = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);

	if (kind === 'images') return { image: thumbUrl(name) };
	if (kind === 'media') return { background: waveform(seed) };

	return { icon: kind === 'data' ? 'table_view' : 'description' };
}

/* ── state ─────────────────────────────────────────────────────────── */

const sessions = {
	q4: {
		id: 'q4',
		name: 'Q4 Board Deck',
		panes: [
			{ id: 'pane-1', weight: 0.5, collapsed: false, active: 0, tabs: [{ name: 'board-memo.md' }, { name: 'decisions' }] },
			{ id: 'pane-2', weight: 0.5, collapsed: true, active: 0, tabs: [{ name: 'board-pack-q4.pdf' }] }
		],
		history: [
			{ pane: { id: 'pane-0', weight: 0.5, collapsed: false, active: 0, tabs: [{ name: 'revenue-model.xlsx' }] }, closed: '09:12' }
		],
		chat: [
			{ who: 'user', time: '11:51', text: 'Draft the memo from the board pack. Keep it to one page.' },
			{ who: 'tool', name: 'nconvert.read', status: 'success' },
			{ who: 'tool', name: 'nvdb.search', status: 'success' },
			{
				who: 'assistant',
				model: 'mistral-large-chat',
				time: '11:52',
				thoughts: 'The board pack is 42 pages. The memo needs the retention figures and the account movements, nothing else. The revenue model has the quarterly NRR series; the pack has the account detail. One page means three sections and no appendix.',
				text: 'Drafted from <code>board-pack-q4.pdf</code> and <code>revenue-model.xlsx</code>. 12 numbers, 12 citations.\n\nThe memo is one page in three sections: what changed, what is open, what we are asking for.'
			},
			{ who: 'user', time: '15:47', text: 'The renewal number is wrong. It is NRR, and it belongs next to the Q3 comparison.' },
			{ who: 'tool', name: 'ndb.query', status: 'success' },
			{
				who: 'assistant',
				model: 'mistral-large-chat',
				time: '15:48',
				text: 'Changed one sentence. The figure comes from <code>revenue-model.xlsx</code> · v7 · sheet <em>Retention</em>.\n\nNothing else moved.'
			},
			{ who: 'user', time: '16:20', text: 'Say the improvement came from seat expansion, not new logos.' },
			{ who: 'tool', name: 'ndb.query', status: 'success' },
			{
				who: 'assistant',
				model: 'mistral-large-chat',
				time: '16:21',
				text: 'One sentence, in the first section.',
				proposal: 'p1'
			}
		],
		attached: [],
		shared: false,
		created: ['board-memo.md', 'decisions'],
		imported: ['q3-board-pack.pdf'],
		linked: [
			{ name: 'board-pack-q4.pdf', kind: 'file', from: 'company', path: 'Company space/Finance/2026/board-pack-q4.pdf' },
			{ name: 'revenue-model.xlsx', kind: 'file', from: 'user', path: 'User space/Documents/2026/revenue-model.xlsx' },
			{ name: '2026-11-retreat', kind: 'dir', from: 'user', path: 'User space/Pictures/2026-11-retreat' }
		],
		published: [],
		refs: { 'board-memo.md': ['board-pack-q4.pdf', 'revenue-model.xlsx'] },
		activity: { state: 'waiting', text: 'Waiting on you — one sentence in the memo', at: '16:21' },
		docks: {
			left: { state: 'open', width: 320 },
			right: { state: 'open', width: 320 }
		}
	},
	hiring: {
		id: 'hiring',
		name: 'Hiring 2027',
		panes: [
			{ id: 'pane-h1', weight: 1, collapsed: false, active: 0, tabs: [{ name: 'roles.md' }, { name: 'scorecard.md' }] }
		],
		history: [],
		chat: [
			{ who: 'user', time: '09:12', text: 'Which roles are still open after the freeze?' },
			{ who: 'tool', name: 'ndb.query', status: 'success' },
			{
				who: 'assistant',
				model: 'mistral-large-chat',
				time: '09:12',
				text: 'Two: platform engineer and design lead. Both are in <code>roles.md</code>, and both report into the same team.'
			}
		],
		attached: [],
		shared: true,
		created: ['roles.md', 'scorecard.md'],
		imported: [],
		linked: [
			{ name: 'interview-questions.md', kind: 'file', from: 'company', path: 'Company space/People/Hiring/interview-questions.md' }
		],
		published: [],
		refs: { 'roles.md': ['interview-questions.md'] },
		members: 2,
		activity: { state: 'working', text: 'Agent comparing the scorecards', at: '09:14' },
		docks: {
			left: { state: 'open', width: 320 },
			right: { state: 'collapsed', width: 320 }
		}
	},
	renewal: {
		id: 'renewal',
		name: 'Acme Renewal',
		panes: [
			{ id: 'pane-r1', weight: 1, collapsed: false, active: 0, tabs: [{ name: 'renewal-terms.md' }] }
		],
		history: [],
		chat: [
			{ who: 'user', time: '15:47', text: 'Does the addendum change the notice period?' },
			{ who: 'tool', name: 'nconvert.read', status: 'success' },
			{
				who: 'assistant',
				model: 'mistral-large-chat',
				time: '15:48',
				text: 'Thirty days for the pilot scope, ninety everywhere else. Page 39, Addendum B.\n\nWhich one does the renewal carry?'
			}
		],
		attached: [],
		shared: true,
		members: 3,
		created: ['renewal-terms.md'],
		imported: [],
		linked: [
			{ name: 'MSA-template-2026.docx', kind: 'file', from: 'company', path: 'Company space/Legal/Templates/MSA-template-2026.docx' }
		],
		published: [],
		refs: {},
		activity: { state: 'waiting', text: 'Waiting on you — the notice period', at: '15:52' },
		docks: {
			left: { state: 'open', width: 320 },
			right: { state: 'open', width: 320 }
		}
	},
	aiact: {
		id: 'aiact',
		name: 'EU AI Act',
		panes: [
			{ id: 'pane-a1', weight: 1, collapsed: false, active: 0, tabs: [{ name: 'obligations.md' }] }
		],
		history: [],
		chat: [
			{ who: 'user', time: '15:58', text: 'Which obligations fall on the deployer rather than the provider?' },
			{ who: 'tool', name: 'nvdb.search', status: 'success' }
		],
		attached: [],
		shared: false,
		created: ['obligations.md'],
		imported: [],
		linked: [],
		published: [],
		refs: {},
		activity: { state: 'working', text: 'Import running — 12 of 40 documents', at: '16:02' },
		docks: {
			left: { state: 'open', width: 320 },
			right: { state: 'collapsed', width: 320 }
		}
	},
	materna: {
		id: 'materna',
		name: 'Materna BAV',
		panes: [
			{ id: 'pane-m1', weight: 1, collapsed: false, active: 0, tabs: [{ name: 'element-catalog.md' }] }
		],
		history: [],
		chat: [
			{ who: 'user', time: '13:20', text: 'Where do the C-level elements come from?' },
			{ who: 'tool', name: 'ndb.query', status: 'success' },
			{
				who: 'assistant',
				model: 'mistral-large-chat',
				time: '13:21',
				text: 'Project-specific development, all four. Nothing in the GSB 11 catalogue covers them.'
			}
		],
		attached: [],
		shared: true,
		members: 5,
		created: ['element-catalog.md'],
		imported: [],
		linked: [
			{ name: 'retention-policy.pdf', kind: 'file', from: 'company', path: 'Company space/Legal/Policies/retention-policy.pdf' }
		],
		published: [],
		refs: {},
		activity: { state: 'idle', text: 'Nothing running', at: '2 h ago' },
		docks: {
			left: { state: 'open', width: 320 },
			right: { state: 'open', width: 320 }
		}
	}
};

// The chat dock is wide enough for a proposal and its scoped diff to read
// naturally at 2560; the panes keep the rest, so the document stays dominant.
Object.values(sessions).forEach((s) => { s.docks.right.width = 460; });

const browser = {
	view: 'list',
	search: '',
	type: 'all',
	drive: 'workspace',
	folder: ''
};

let currentId = 'q4';
let renderedLeftFor = null;

const session = () => sessions[currentId];

// A shared session has no user space, so the browser can land on a space that
// no longer exists after a switch.
function syncSpace() {
	if (!spacesFor(session()).includes(browser.drive)) browser.drive = 'workspace';
	if (!findNode(browser.drive, browser.folder)) browser.folder = rootOf(browser.drive).path;
}

/* ── surface content ───────────────────────────────────────────────── */

const CONTENT = {
	'board-pack-q4.pdf': `
		<p class="ex-eyebrow">Source · page 14</p>
		<p>Net revenue retention closed the quarter at 108%, against 104% in the third quarter. The improvement came from seat expansion in the enterprise segment rather than from new logos.</p>
		<p>Two of the three largest accounts expanded in November. The third is in a security review.</p>`,
	'revenue-model.xlsx': `
		<p class="ex-eyebrow">Records</p>
		<div class="ex-table-scroll">
			<nui-table>
				<table>
					<thead><tr><th scope="col">Quarter</th><th scope="col">NRR</th><th scope="col">Churn</th></tr></thead>
					<tbody>
						<tr><td>Q2</td><td>101%</td><td>4.1%</td></tr>
						<tr><td>Q3</td><td>104%</td><td>3.8%</td></tr>
						<tr><td>Q4</td><td>108%</td><td>3.8%</td></tr>
					</tbody>
				</table>
			</nui-table>
		</div>`,
	'board-memo.md': `
		<p class="ex-eyebrow">Native</p>
		<p>Revenue grew 11.4% year over year, driven almost entirely by the enterprise segment, while SMB churn stayed flat for the third consecutive quarter.</p>
		<h2>What changed</h2>
		<p>Net revenue retention reached 108%, up from 104% in Q3. Two of the three largest accounts expanded seats in November.</p>
		<h2>Open questions</h2>
		<p>Whether the pricing change announced in October is holding in the field. Sales has not yet reported.</p>`,
	decisions: `
		<p class="ex-eyebrow">Records</p>
		<div class="ex-table-scroll">
			<nui-table>
				<table>
					<thead><tr><th scope="col">Decision</th><th scope="col">Owner</th><th scope="col">Status</th></tr></thead>
					<tbody>
						<tr><td>Pricing change holds in the field</td><td>Sales</td><td>Proposed</td></tr>
						<tr><td>Security review closes before the board</td><td>Engineering</td><td>Decided</td></tr>
						<tr><td>Q3 letter released</td><td>Finance</td><td>Released</td></tr>
					</tbody>
				</table>
			</nui-table>
		</div>`,
	'board-deck': `
		<p class="ex-eyebrow">Generated · 6 slides</p>
		<p>Rendered from the same records as the memo and the decisions table.</p>`,
	'roles.md': `
		<p class="ex-eyebrow">Native</p>
		<p>Two roles are open after the freeze: platform engineer and design lead. Both report into the same team.</p>`,
	'scorecard.md': `
		<p class="ex-eyebrow">Native</p>
		<p>The scorecard for both roles, with the questions each interviewer owns.</p>`,
	'renewal-terms.md': `
		<p class="ex-eyebrow">Native · draft</p>
		<p>The renewal carries the ninety-day notice period. Addendum B's thirty days covered the pilot only, and the pilot ended in March.</p>
		<p>Open: whether the liability cap follows the renewal or restarts.</p>`,
	'obligations.md': `
		<p class="ex-eyebrow">Native · draft</p>
		<p>Deployer obligations collected so far: human oversight, logging, and the incident report. Provider obligations are still being separated out.</p>`,
	'element-catalog.md': `
		<p class="ex-eyebrow">Native</p>
		<p>Each content element is classified A (existing GSB 11 building block), B (dynamic output) or C (project-specific development).</p>`,
	'decisions': `
		<p class="ex-eyebrow">Records · 4</p>
		<div class="ex-table-scroll">
			<nui-table>
				<table>
					<thead><tr><th scope="col">Decision</th><th scope="col">Owner</th><th scope="col">State</th></tr></thead>
					<tbody>
						<tr><td>Extend the pilot into Q1</td><td>Board</td><td>Open</td></tr>
						<tr><td>Hold the SMB price</td><td>Finance</td><td>Agreed</td></tr>
						<tr><td>Security review on account three</td><td>Platform</td><td>In review</td></tr>
						<tr><td>Publish the Q3 comparison</td><td>Finance</td><td>Agreed</td></tr>
					</tbody>
				</table>
			</nui-table>
		</div>`
};

// A native document is MD-Blocks, and its surface is the real editor — not a
// rendered copy of one.
const DOCUMENTS = {
	'board-memo.md': `---
title: Q4 Board Memo
---

# What changed

Net revenue retention closed the quarter at 108%, against 104% in the third quarter. The improvement came from seat expansion in the enterprise segment.

![The Q4 review, on site with the account team](../../../Playground/images/Random_Picts/800p/042.webp)

November, with the platform team.

| Quarter | NRR | Churn |
| --- | --- | --- |
| Q2 | 101% | 2.4% |
| Q3 | 104% | 2.1% |
| Q4 | 108% | 2.0% |

<!-- mb:columns weights=[2,1] -->
<!-- mb:col -->
Two of the three largest accounts expanded in November. The third is in a security review.
<!-- mb:col -->
Seat expansion, not new logos, carried the quarter. The pipeline is unchanged.
<!-- mb:/columns -->

# What is open

The security review on the third account is the only item still open.

# What we are asking for

Approval to extend the pilot scope into the first quarter.
`
};

// A proposal is a typed operation waiting for a decision. Accepting it changes
// the surface and makes a revision; undo puts the previous one back. The address
// is a structure in the document, not a highlighted range of characters.
const PROPOSALS = {
	p1: {
		file: 'board-memo.md',
		address: 'board-memo.md · §What changed · sentence 2',
		what: 'Replace one sentence',
		before: 'The improvement came from seat expansion in the enterprise segment.',
		after: 'The improvement came from seat expansion in the enterprise segment, not from new logos.',
		stat: ['1 sentence changed', 'nothing else moved'],
		state: 'pending',
		diffOpen: false
	}
};

const docSource = new Map();
const revisions = new Map();

const sourceOf = (name) => docSource.get(name) ?? DOCUMENTS[name] ?? '';

// The studio has no way to apply an operation to a node, so a proposal is
// applied to the serialized source and the editor is reloaded. That is a full
// regeneration behind a card that claims a surgical edit — a library gap, and
// the reason this mockup says so rather than pretending otherwise.
function acceptProposal(id) {
	const p = PROPOSALS[id];
	if (!p || p.state !== 'pending') return;

	const base = sourceOf(p.file);
	if (!base.includes(p.before)) throw new Error(`proposal ${id}: the addressed text is not in ${p.file}`);

	p.previous = base;
	docSource.set(p.file, base.replace(p.before, p.after));
	revisions.set(p.file, (revisions.get(p.file) || 1) + 1);
	p.state = 'accepted';
	renderedLeftFor = null;
	render();
	nui.notify({ content: `Accepted — ${p.file} · v${revisions.get(p.file)}`, banner: true, autoClose: 2400 });
}

function undoProposal(id) {
	const p = PROPOSALS[id];
	if (!p || p.state !== 'accepted') return;

	docSource.set(p.file, p.previous);
	revisions.set(p.file, (revisions.get(p.file) || 2) - 1);
	p.state = 'undone';
	renderedLeftFor = null;
	render();
	nui.notify({ content: `Undone — ${p.file} · back to v${revisions.get(p.file)}`, banner: true, autoClose: 2400 });
}

function rejectProposal(id) {
	const p = PROPOSALS[id];
	if (!p || p.state !== 'pending') return;
	p.state = 'rejected';
	renderRight();
}

function proposalCard(id) {
	const p = PROPOSALS[id];
	if (!p) return '';

	const diff = p.diffOpen ? `
		<div class="ex-proposal__diff">
			<p class="ex-proposal__line" data-kind="del"><span aria-hidden="true">−</span> ${p.before}</p>
			<p class="ex-proposal__line" data-kind="add"><span aria-hidden="true">+</span> ${p.after}</p>
		</div>` : '';

	const toggle = `<nui-button variant="ghost"><button type="button" data-proposal-diff="${id}">${p.diffOpen ? 'Hide diff' : 'Show diff'}</button></nui-button>`;

	const acts = p.state === 'pending'
		? `<nui-button variant="primary"><button type="button" data-proposal-accept="${id}">Accept</button></nui-button>${toggle}
		   <nui-button variant="ghost"><button type="button" data-proposal-reject="${id}">Reject</button></nui-button>`
		: p.state === 'accepted'
			? `${toggle}<nui-button variant="ghost"><button type="button" data-proposal-undo="${id}">Undo</button></nui-button>`
			: toggle;

	const state = p.state === 'accepted'
		? `Accepted · v${revisions.get(p.file) || 2}`
		: p.state === 'rejected' ? 'Rejected' : p.state === 'undone' ? `Undone · back to v${revisions.get(p.file) || 1}` : '';

	// Each part of the address stays whole, so a wrap never starts a line with a
	// separator.
	const address = p.address.split(' · ')
		.map((part, index, all) => `<span class="ex-proposal__seg">${part}${index < all.length - 1 ? ' ·' : ''}</span>`)
		.join(' ');

	return `
		<div class="ex-proposal" data-state="${p.state}">
			<p class="ex-proposal__what">${p.what}</p>
			<span class="ex-proposal__where">${address}</span>
			<div class="ex-proposal__stat">
				<span class="add">${p.stat[0]}</span>
				<span>${p.stat[1]}</span>
				${state ? `<span>${state}</span>` : ''}
			</div>
			${diff}
			${acts ? `<div class="ex-proposal__acts">${acts}</div>` : ''}
		</div>`;
}

const IMPORT_TAB = 'Import documents';

// Working across sessions means seeing what the others are doing without
// leaving this one, so the list groups by who can see it and each row carries
// one line of activity. The marks are the steps screen's vocabulary.
const ACTIVITY_MARK = { working: '●', waiting: '◐', idle: '○' };

function sessionsSurface() {
	const groups = [
		['Private', Object.values(sessions).filter((s) => !s.shared)],
		['Shared', Object.values(sessions).filter((s) => s.shared)]
	];

	return `
		<div class="ex-sessions">
			${groups.map(([label, list]) => `
				<div class="ex-sessions__group">
					<span class="ex-eyebrow">${label}</span>
					${list.map((s) => `
						<button type="button" class="ex-session-row" data-switch="${s.id}" data-state="${s.activity.state}" aria-current="${s.id === currentId}">
							<span class="ex-session-row__mark" aria-hidden="true">${ACTIVITY_MARK[s.activity.state]}</span>
							<span class="ex-session-row__body">
								<span class="ex-session-row__head">
									<span class="ex-session-row__name">${s.name}</span>
									<span class="ex-session-row__meta">${s.activity.at}</span>
								</span>
								<span class="ex-session-row__activity">${s.activity.text}</span>
							</span>
						</button>`).join('')}
				</div>`).join('')}
		</div>`;
}

// Sessions are the container, not the content, so their list is a dock at the
// far right rather than a pane among the work: reading right to left you
// descend into the session — sessions, chat, panes, files.
//
// It is also the one thing a session does not own: it opens and closes in every
// session at once, because a list belonging to one session would vanish on the
// first switch, which is exactly when it is needed.
let sessionsDock = 'collapsed';
let sessionsWidth = 300;

function toggleSessionsDock() {
	sessionsDock = sessionsDock === 'open' ? 'collapsed' : 'open';
	renderShell();
	renderSessionsDock();
}

function renderSessionsDock() {
	const host = el('ex-sessions-dock');
	if (!host) return;

	host.innerHTML = `
		<div class="ex-dock__inner">
			<div class="ex-dock__head">
				<span class="ex-dock__title">Sessions</span>
				<span class="ex-dock__count">${Object.keys(sessions).length}</span>
				<span class="ex-header__spacer"></span>
				<nui-button variant="icon">
					<button type="button" data-collapse="sessions" aria-label="Collapse the sessions">
						<nui-icon name="chevron_right"></nui-icon>
					</button>
				</nui-button>
			</div>
			${sessionsSurface()}
		</div>
		<div class="ex-collapsed-hit" data-expand="sessions"><span class="ex-vtab">Sessions</span></div>`;
}

// The workspace's own ingest. Where an import lands is decided by where it was
// started, so there is no destination to choose — only the target and the mode,
// exactly as on the batch path.
function importSurface() {
	const targets = ['Case: Miller v. Acme', 'Project: Materna BAV', 'Study: EU AI Act'];
	const modes = [['bulk', 'Convert and index'], ['deep', 'Deep, unattended'], ['curated', 'Assisted curation']];

	return `
		<div class="ex-ingest">
			<p class="ex-eyebrow">Adds to · ${session().name}</p>
			<div class="ex-ingest__drop" data-ex-drop>
				<span class="ex-ingest__drophint">Drop documents here</span>
				<button type="button" class="ex-ingest__pick" data-ex-pick>Choose files</button>
				<input type="file" multiple hidden data-ex-input>
			</div>
			<div class="ex-ingest__field">
				<label for="ex-ingest-target">Target</label>
				<nui-select searchable placeholder="Choose a target…">
					<select id="ex-ingest-target">
						${targets.map((target, index) => `<option value="${index}"${index === 0 ? ' selected' : ''}>${target}</option>`).join('')}
					</select>
				</nui-select>
			</div>
			<div class="ex-ingest__field">
				<span class="ex-ingest__legend">Mode</span>
				${modes.map(([value, label], index) => `
					<nui-radio>
						<input type="radio" name="ex-ingest-mode" id="ex-ingest-${value}" value="${value}"${index === 2 ? ' checked' : ''}>
						<label for="ex-ingest-${value}">${label}</label>
					</nui-radio>`).join('')}
			</div>
		</div>`;
}

const contentFor = (name) => {
	if (kindOf(name) === 'images') {
		return `<p class="ex-eyebrow">Image</p><img class="ex-preview__img" src="${fullUrl(name)}" alt="${name}">`;
	}
	if (name === IMPORT_TAB) return importSurface();
	return CONTENT[name] || `<p class="ex-eyebrow">Preview</p><p>${name}</p>`;
};

/* ── the browser ───────────────────────────────────────────────────── */

const el = (id) => document.getElementById(id);
const V_WIDTH = '2.5rem';

// One verb per space, and only where the space allows it. Nothing here is a
// permission setting — the affordance is simply absent where the action is not
// possible, which is the whole boundary made visible. A read-only space says so
// with a lock and nothing else; the workspace needs no mark, because it is the
// one carrying a control.
function spaceHead(id) {
	const readOnly = SPACES[id].access === 'read';

	return `
		<div class="ex-dock__head">
			<span class="ex-dock__title">${SPACES[id].label}</span>
			${readOnly ? '<span class="ex-space__lock" role="img" aria-label="Read only" title="Read only"><nui-icon name="lock" decorative></nui-icon></span>' : ''}
			<span class="ex-header__spacer"></span>
			${id === 'workspace' ? '<button type="button" class="ex-space__new" data-new><nui-icon name="add" decorative></nui-icon>New</button><button type="button" class="ex-space__new" data-import><nui-icon name="upload" decorative></nui-icon>Import</button>' : ''}
		</div>`;
}

// The origin is stated once, on the linked root. Repeating it down a whole
// folder is noise — the breadcrumb already says where the files came from.
function originOf(path) {
	const meta = entryMeta.get(path);
	if (!meta) return '';
	if (meta.origin === 'here') return meta.published ? 'published' : '';
	if (meta.origin === 'imported') return meta.published ? 'published' : 'imported';
	if (!meta.root) return '';
	return meta.origin === 'user' ? 'my files' : 'company';
}

function browserBody() {
	const visible = spacesFor(session());

	if (browser.view === 'list') {
		return visible.map((id) => `
			${spaceHead(id)}
			<div class="ex-tree">
				<nui-file-tree id="ex-tree-${id}" selectable="all" density="compact" aria-label="${SPACES[id].label}">
					<nav></nav>
				</nui-file-tree>
			</div>`).join('');
	}

	const node = findNode(browser.drive, browser.folder) || rootOf(browser.drive);
	const entries = (node.children || []).filter((entry) => {
		if (entry.kind === 'dir') return !browser.search;
		if (browser.type !== 'all' && kindOf(entry.name) !== browser.type) return false;
		return !browser.search || entry.name.toLowerCase().includes(browser.search.toLowerCase());
	});

	const segments = node.path.split('/');
	const breadcrumb = segments.map((segment, index) => {
		const path = segments.slice(0, index + 1).join('/');
		const last = index === segments.length - 1;
		return `<button type="button" class="ex-crumb" data-crumb="${path}" ${last ? 'aria-current="true"' : ''}>${segment}</button>`;
	}).join('<span class="ex-crumb__sep">/</span>');

	const tiles = entries.map((entry) => {
		if (entry.kind === 'dir') {
			return `<button type="button" class="ex-tile" data-folder="${entry.path}">
				<span class="ex-tile__thumb ex-tile__thumb--dir"><nui-icon name="folder" decorative></nui-icon></span>
				<span class="ex-tile__name">${entry.name}</span>
			</button>`;
		}

		const thumb = thumbnail(entry.name);
		const face = thumb.image
			? `<span class="ex-tile__thumb"><img class="ex-tile__img" src="${thumb.image}" alt=""></span>`
			: thumb.background
				? `<span class="ex-tile__thumb" style="background-image:${thumb.background}"></span>`
				: `<span class="ex-tile__thumb ex-tile__thumb--doc"><nui-icon name="${thumb.icon}" decorative></nui-icon></span>`;

		const origin = originOf(entry.path);

		return `<button type="button" class="ex-tile" data-file="${entry.name}">
			${face}
			<span class="ex-tile__name">${entry.name}</span>
			${origin ? `<span class="ex-tile__origin">${origin}</span>` : ''}
		</button>`;
	}).join('');

	return `
		${spaceHead(browser.drive)}
		<div class="ex-drives">
			${visible.map((id) => `
				<button type="button" class="ex-drive" data-drive="${id}" aria-pressed="${browser.drive === id}">${SPACES[id].label}</button>`).join('')}
		</div>
		<div class="ex-breadcrumb">${breadcrumb}</div>
		<div class="ex-grid">${tiles || '<p class="ex-overview__empty">Nothing here</p>'}</div>`;
}

function applyTreeFilter() {
	document.querySelectorAll('nui-file-tree').forEach((tree) => {
		const query = browser.search.trim();
		const type = browser.type;

		if (query && type === 'all') {
			tree.filter = query;
		} else if (query || type !== 'all') {
			tree.filter = (entry) => {
				if (entry.kind === 'dir') return true;
				if (type !== 'all' && kindOf(entry.name) !== type) return false;
				return !query || entry.name.toLowerCase().includes(query.toLowerCase());
			};
		} else {
			tree.filter = null;
		}
	});
}

function renderBrowserTools() {
	const types = [['all', 'All types'], ['documents', 'Documents'], ['images', 'Images'], ['media', 'Media'], ['data', 'Data']];

	return `
		<div class="ex-browser__tools">
			<span class="ex-browser__search">
				<nui-input type="search">
					<input type="search" id="ex-search" placeholder="Search files" value="${browser.search}" aria-label="Search files">
				</nui-input>
			</span>
			<div class="ex-browser__row">
				<span class="ex-browser__type">
					<nui-select id="ex-type-select">
						<select aria-label="File type">
							${types.map(([value, label]) => `<option value="${value}"${browser.type === value ? ' selected' : ''}>${label}</option>`).join('')}
						</select>
					</nui-select>
				</span>
				<div class="ex-browser__views">
					<button type="button" class="ex-view" data-view="list" aria-pressed="${browser.view === 'list'}" aria-label="List view">
						<nui-icon name="table_rows" decorative></nui-icon>
					</button>
					<button type="button" class="ex-view" data-view="grid" aria-pressed="${browser.view === 'grid'}" aria-label="Grid view">
						<nui-icon name="grid_on" decorative></nui-icon>
					</button>
				</div>
			</div>
		</div>`;
}

/* ── rendering ─────────────────────────────────────────────────────── */

function renderShell() {
	const s = session();
	const left = s.docks.left.state === 'collapsed' ? V_WIDTH : `${s.docks.left.width}px`;
	const right = s.docks.right.state === 'collapsed' ? V_WIDTH : `${s.docks.right.width}px`;
	const sessions = sessionsDock === 'collapsed' ? V_WIDTH : `${sessionsWidth}px`;

	el('ex-body').style.gridTemplateColumns = `${left} 4px minmax(0, 1fr) 4px ${right} 4px ${sessions}`;
	el('ex-left').classList.toggle('ex-dock--collapsed', s.docks.left.state === 'collapsed');
	el('ex-right').classList.toggle('ex-dock--collapsed', s.docks.right.state === 'collapsed');
	el('ex-sessions-dock').classList.toggle('ex-dock--collapsed', sessionsDock === 'collapsed');
}

const leftKey = (s) => `${s.id}:${s.shared ? 'shared' : 'private'}:${browser.view}`;

function renderLeft() {
	const s = session();
	const host = el('ex-left');

	if (renderedLeftFor !== leftKey(s)) {
		renderedLeftFor = leftKey(s);

		host.innerHTML = `
			<div class="ex-dock__inner">
				<div class="ex-session">
					<button type="button" class="ex-session__main" id="ex-session-switch">
						<span class="ex-session__name">${s.name}</span>
						<span class="ex-session__meta" id="ex-session-meta"></span>
					</button>
					<nui-button variant="icon">
						<button type="button" id="ex-overview-open" aria-label="Session settings and history">
							<nui-icon name="edit"></nui-icon>
						</button>
					</nui-button>
				</div>
				<div class="ex-dock__head">
					<span class="ex-dock__title">Files</span>
					<span class="ex-header__spacer"></span>
					<nui-button variant="icon">
						<button type="button" data-collapse="left" aria-label="Collapse the file browser">
							<nui-icon name="chevron_left"></nui-icon>
						</button>
					</nui-button>
				</div>
				${renderBrowserTools()}
				<div id="ex-browser-body">${browserBody()}</div>
			</div>
			<div class="ex-collapsed-hit" data-expand="left"><span class="ex-vtab">Files</span></div>`;

		spacesFor(s).forEach((id) => {
			const tree = el(`ex-tree-${id}`);
			if (tree) tree.loadData(rootOf(id));
		});
		applyTreeFilter();
	}

	const meta = el('ex-session-meta');
	if (meta) meta.textContent = `${s.shared ? 'Shared' : 'Private'} · ${s.panes.length} pane${s.panes.length === 1 ? '' : 's'} · ${s.history.length} in history`;
}

function renderBrowser() {
	const body = el('ex-browser-body');
	if (!body) return;

	body.innerHTML = browserBody();
	spacesFor(session()).forEach((id) => {
		const tree = el(`ex-tree-${id}`);
		if (tree) tree.loadData(rootOf(id));
	});
	applyTreeFilter();

	const search = el('ex-search');
	if (search && search.value !== browser.search) search.value = browser.search;

	const type = el('ex-type-select');
	if (type && type.getValue() !== browser.type) type.setValue(browser.type);
}

/* Tabs that stop fitting side by side move behind a placeholder that counts them;
   the placeholder opens a popover where they can be picked, closed, or all closed
   at once. Nothing shrinks and nothing scrolls. */
function fitTabs() {
	const s = session();
	const GAP = 2;

	document.querySelectorAll('.ex-pane').forEach((paneEl) => {
		const strip = paneEl.querySelector('.ex-tabs');
		if (!strip) return;

		const pane = s.panes.find((p) => p.id === paneEl.dataset.pane);
		if (!pane) return;

		const tabs = [...strip.querySelectorAll('.ex-tab')];
		const more = strip.querySelector('.ex-tabmore');
		const pop = strip.querySelector('nui-popover');
		const count = more.querySelector('.ex-tabmore__count');

		tabs.forEach((tab) => { tab.hidden = false; });
		more.hidden = true;

		const available = strip.clientWidth;
		const everything = tabs.reduce((sum, tab) => sum + tab.offsetWidth + GAP, 0);
		if (everything <= available) {
			pop.innerHTML = '';
			return;
		}

		// Measure the placeholder at its widest, then keep the active tab and as
		// many others as fit beside it.
		count.textContent = `+${tabs.length}`;
		more.hidden = false;
		const reserve = more.offsetWidth + GAP;

		let used = tabs[pane.active].offsetWidth + GAP;
		const hidden = [];
		tabs.forEach((tab, index) => {
			if (index === pane.active) return;

			const width = tab.offsetWidth + GAP;
			if (used + width + reserve <= available) {
				used += width;
			} else {
				tab.hidden = true;
				hidden.push(tab);
			}
		});

		count.textContent = `+${hidden.length}`;
		more.hidden = hidden.length === 0;

		pop.innerHTML = `
			<div class="ex-overflow">
				${hidden.map((tab) => {
					const index = Number(tab.dataset.tab);
					const name = pane.tabs[index].name;
					return `
						<div class="ex-overflow__item">
							<button type="button" class="ex-overflow__name" data-pane="${pane.id}" data-tab="${index}">${name}</button>
							<button type="button" class="ex-overflow__close" data-close-tab="${pane.id}" data-tab-index="${index}" aria-label="Close ${name}">
								<nui-icon name="close" decorative></nui-icon>
							</button>
						</div>`;
				}).join('')}
				<button type="button" class="ex-overflow__all" data-close-all="${pane.id}">Close all tabs</button>
			</div>`;
	});
}

function applyPaneColumns() {
	const s = session();
	const host = el('ex-panes');

	if (!s.panes.length) {
		host.style.gridTemplateColumns = 'minmax(0, 1fr)';
		return;
	}

	// Collapsed panes keep their width; the open ones share what is left, so a
	// collapse never leaves half the middle empty.
	const openWeight = s.panes.reduce((sum, pane) => sum + (pane.collapsed ? 0 : pane.weight), 0) || 1;

	const columns = [];
	s.panes.forEach((pane, index) => {
		columns.push(pane.collapsed ? V_WIDTH : `${pane.weight / openWeight}fr`);
		if (index < s.panes.length - 1) columns.push('4px');
	});
	host.style.gridTemplateColumns = columns.join(' ');
}

function renderPanes() {
	const s = session();
	const host = el('ex-panes');

	if (!s.panes.length) {
		applyPaneColumns();
		host.innerHTML = '<p class="ex-empty">No panes open</p>';
		return;
	}

	applyPaneColumns();

	host.innerHTML = s.panes.map((pane, index) => {
		const splitter = index < s.panes.length - 1
			? `<div class="ex-splitter" data-split="pane" data-a="${pane.id}" data-b="${s.panes[index + 1].id}" role="separator" aria-orientation="vertical" aria-label="Resize panes"></div>`
			: '';

		// A tab is a surface, not a button: it carries its own close control, and
		// it can be dragged into another pane.
		const tabs = pane.tabs.map((tab, tabIndex) => `
			<div class="ex-tab" role="tab" tabindex="${tabIndex === pane.active ? '0' : '-1'}"
				aria-selected="${tabIndex === pane.active}" draggable="true" title="${tab.name}"
				data-pane="${pane.id}" data-tab="${tabIndex}">
				<span class="ex-tab__label">${tab.name}</span>
				<button type="button" class="ex-tab__close" tabindex="-1"
					data-close-tab="${pane.id}" data-tab-index="${tabIndex}" aria-label="Close ${tab.name}">
					<nui-icon name="close" decorative></nui-icon>
				</button>
			</div>`).join('');

		// What does not fit side by side goes behind this placeholder.
		const overflow = `
			<button type="button" class="ex-tabmore" aria-label="Hidden tabs" hidden>
				<span class="ex-tabmore__count">+0</span>
			</button>
			<nui-popover class="ex-overflow-pop" aria-label="Hidden tabs"></nui-popover>`;

		const vertical = pane.tabs.map((tab, tabIndex) => `
			<button type="button" class="ex-vtab" aria-selected="${tabIndex === pane.active}"
				data-pane="${pane.id}" data-tab="${tabIndex}" data-expand-pane="${pane.id}" title="${tab.name}">${tab.name}</button>`).join('');

		if (pane.collapsed) {
			return `<section class="ex-pane ex-pane--collapsed" data-pane="${pane.id}">
				<div class="ex-collapsed-hit" data-expand-pane="${pane.id}">
					<div class="ex-vtabs">${vertical}</div>
				</div>
			</section>${splitter}`;
		}

		const active = pane.tabs[pane.active];

		return `
			<section class="ex-pane" data-pane="${pane.id}" data-active="${pane.id === s.activePane}">
				<div class="ex-pane__head">
					<div class="ex-tabs" role="tablist">${tabs}${overflow}</div>
					<span class="ex-pane__actions">
						<nui-button variant="icon">
							<button type="button" data-collapse-pane="${pane.id}" aria-label="Collapse pane">
								<nui-icon name="chevron_left"></nui-icon>
							</button>
						</nui-button>
						<nui-button variant="icon">
							<button type="button" data-close="${pane.id}" aria-label="Close pane">
								<nui-icon name="close"></nui-icon>
							</button>
						</nui-button>
					</span>
				</div>
				<div class="ex-pane__body">
					${active.name in DOCUMENTS
						? `<nui-doc-studio class="ex-doc" data-doc="${active.name}"></nui-doc-studio>`
						: `<article class="ex-reading">${contentFor(active.name)}</article>`}
				</div>
			</section>${splitter}`;
	}).join('');

	mountDocument();
	fitTabs();
}

// A document surface is the real editor, not a rendered copy of one. The rail
// and the inspector stay closed so it fits a pane — the docks already carry
// that context.
function mountDocument() {
	const studio = document.querySelector('nui-doc-studio[data-doc]');
	if (!studio) return;

	// `base` is the document's URL: relative media resolve against it. The
	// workspace document has no URL of its own, so the pane's own URL stands in.
	studio.load(sourceOf(studio.dataset.doc), { base: document.baseURI });
	studio.setRailOpen(false);
	studio.setInspectorOpen(false);
}

function renderRight() {
	const s = session();

	const messages = s.chat.map((message) => {
		if (message.who === 'tool') {
			return `
				<div class="ex-tool">
					<nui-icon name="extension" decorative></nui-icon>
					<span class="ex-tool__name">${message.name}</span>
					<span class="ex-tool__status" role="img" aria-label="${message.status === 'success' ? 'Succeeded' : 'Failed'}">
						<nui-icon name="${message.status === 'success' ? 'done' : 'warning'}" decorative></nui-icon>
					</span>
				</div>`;
		}

		const head = `
			<div class="ex-msg__head">
				<span class="ex-msg__author">${message.who === 'user' ? 'You' : message.model}</span>
				<span class="ex-msg__time">${message.time}</span>
			</div>`;

		const actions = `
			<div class="ex-msg__actions">
				${message.who === 'assistant' ? '<nui-icon name="content_copy" decorative></nui-icon>' : ''}
				<nui-icon name="edit" decorative></nui-icon>
				<nui-icon name="delete" decorative></nui-icon>
			</div>`;

		if (message.who === 'user') {
			return `<article class="ex-msg ex-msg--user">${head}<div class="ex-msg__body"><p>${message.text}</p></div>${actions}</article>`;
		}

		const thoughts = message.thoughts
			? `
				<div class="ex-thoughts" data-thoughts data-open="false">
					<button type="button" class="ex-thoughts__head">
						<nui-icon name="lightbulb_2" decorative></nui-icon>
						<span class="ex-thoughts__title">Thoughts</span>
						<nui-icon name="chevron_right" decorative></nui-icon>
					</button>
					<div class="ex-thoughts__body">${message.thoughts}</div>
				</div>`
			: '';

		const paragraphs = message.text.split('\n\n').map((part) => `<p>${part}</p>`).join('');
		const card = message.proposal ? proposalCard(message.proposal) : '';

		return `
			<article class="ex-msg ex-msg--assistant">
				${head}
				${thoughts}
				<div class="ex-msg__body">${paragraphs}</div>
				${card}
				${actions}
			</article>`;
	}).join('');

	const attached = s.attached.length
		? `<div class="ex-attached">${s.attached.map((name) => `<span class="ex-chip">${name}</span>`).join('')}</div>`
		: '';

	el('ex-right').innerHTML = `
		<div class="ex-dock__inner">
			<div class="ex-dock__head">
				<span class="ex-dock__title">Chat</span>
				<span class="ex-header__spacer"></span>
				<nui-button variant="icon">
					<button type="button" data-collapse="right" aria-label="Collapse the chat">
						<nui-icon name="chevron_right"></nui-icon>
					</button>
				</nui-button>
			</div>
			<div class="ex-chat">${messages}</div>
			<div class="ex-composer">
				${attached}
				<div class="ex-composer__ph">Ask about this session</div>
				<div class="ex-composer__row">
					<nui-icon name="add" decorative></nui-icon>
					<nui-icon name="mic" decorative></nui-icon>
					<span class="ex-header__spacer"></span>
					<nui-icon name="send" decorative></nui-icon>
				</div>
			</div>
		</div>
		<div class="ex-collapsed-hit" data-expand="right"><span class="ex-vtab">Chat</span></div>`;
}

function render() {
	syncSpace();
	renderShell();
	renderLeft();
	renderPanes();
	renderRight();
	renderSessionsDock();
}

/* ── the overview and the session list ─────────────────────────────── */

function renderOverview() {
	const s = session();

	const open = s.panes.length
		? s.panes.map((pane) => `
			<div class="ex-overview__row">
				<div>
					<div class="ex-overview__name">${pane.tabs.map((tab) => tab.name).join(' · ')}</div>
					<div class="ex-overview__meta">${pane.tabs.length} tab${pane.tabs.length === 1 ? '' : 's'}${pane.collapsed ? ' · collapsed' : ''}</div>
				</div>
			</div>`).join('')
		: '<p class="ex-overview__empty">No panes open</p>';

	const history = s.history.length
		? s.history.map((entry, index) => `
			<div class="ex-overview__row">
				<div>
					<div class="ex-overview__name">${entry.pane.tabs.map((tab) => tab.name).join(' · ')}</div>
					<div class="ex-overview__meta">Closed ${entry.closed}</div>
				</div>
				<nui-button>
					<button type="button" data-restore="${index}">Restore</button>
				</nui-button>
			</div>`).join('')
		: '<p class="ex-overview__empty">Nothing closed yet</p>';

	el('ex-overview-body').innerHTML = `
		<div class="ex-overview__section">
			<span class="ex-overview__label">Session</span>
			<nui-input-group>
				<label for="ex-session-name">Name</label>
				<nui-input>
					<input type="text" id="ex-session-name" value="${s.name}">
				</nui-input>
			</nui-input-group>
			<nui-checkbox>
				<input type="checkbox" id="ex-set-shared"${s.shared ? ' checked' : ''}>
				<label for="ex-set-shared">Shared with other people</label>
			</nui-checkbox>
		</div>
		<div class="ex-overview__section">
			<span class="ex-overview__label">Open panes</span>
			${open}
		</div>
		<div class="ex-overview__section">
			<span class="ex-overview__label">History</span>
			${history}
		</div>`;
}

/* ── behaviour ─────────────────────────────────────────────────────── */

function toggleDock(side) {
	const dock = session().docks[side];
	dock.state = dock.state === 'open' ? 'collapsed' : 'open';
	renderShell();
}

function openFile(name) {
	const s = session();

	for (const pane of s.panes) {
		const index = pane.tabs.findIndex((tab) => tab.name === name);
		if (index >= 0) {
			pane.active = index;
			pane.collapsed = false;
			s.activePane = pane.id;
			render();
			return;
		}
	}

	// A file joins the pane you are working in; the active pane is the one whose
	// tab strip is marked, so where it lands is never a guess.
	const pane = s.panes.find((p) => p.id === s.activePane && !p.collapsed)
		|| s.panes.find((p) => !p.collapsed)
		|| s.panes[0];

	if (!pane) {
		s.panes.push({ id: `pane-${Date.now()}`, weight: 1, collapsed: false, active: 0, tabs: [{ name }] });
		s.activePane = s.panes[0].id;
	} else {
		pane.tabs.push({ name });
		pane.active = pane.tabs.length - 1;
		pane.collapsed = false;
		s.activePane = pane.id;
	}
	render();
}

function closeTab(paneId, tabIndex) {
	const s = session();
	const pane = s.panes.find((p) => p.id === paneId);
	if (!pane) return;

	pane.tabs.splice(tabIndex, 1);
	if (!pane.tabs.length) {
		closePane(paneId);
		return;
	}

	pane.active = Math.min(pane.active, pane.tabs.length - 1);
	render();
}

function splitPane(paneId) {
	const s = session();
	const pane = s.panes.find((p) => p.id === paneId);
	if (!pane) return;

	const [tab] = pane.tabs.splice(pane.active, 1);
	if (!tab) return;

	const index = s.panes.indexOf(pane);
	const next = { id: `pane-${Date.now()}`, weight: pane.weight, collapsed: false, active: 0, tabs: [tab] };
	s.panes.splice(index + 1, 0, next);

	// The source pane goes away when its last tab left with the split.
	if (!pane.tabs.length) {
		s.panes.splice(index, 1);
	} else {
		pane.active = Math.min(pane.active, pane.tabs.length - 1);
	}

	s.activePane = next.id;
	render();
}

function moveTab(fromPaneId, tabIndex, toPaneId) {
	const s = session();
	if (fromPaneId === toPaneId) return;

	const from = s.panes.find((p) => p.id === fromPaneId);
	const to = s.panes.find((p) => p.id === toPaneId);
	if (!from || !to) return;

	const [tab] = from.tabs.splice(tabIndex, 1);
	if (!tab) return;

	to.tabs.push(tab);
	to.active = to.tabs.length - 1;
	to.collapsed = false;

	if (!from.tabs.length) {
		s.panes.splice(s.panes.indexOf(from), 1);
	} else {
		from.active = Math.min(from.active, from.tabs.length - 1);
	}

	s.activePane = to.id;
	render();
}

function attachFile(name) {
	const s = session();
	if (!s.attached.includes(name)) s.attached.push(name);
	renderRight();
	nui.notify({ content: `Added to chat — ${name}`, banner: true, autoClose: 2200 });
}

/* ── the spaces: adding, removing, creating, publishing ────────────── */

function linkToWorkspace(spaceId, path) {
	const s = session();
	if (spaceId === 'workspace') return;

	const node = findIn(SPACES[spaceId].root, path);
	if (!node || s.linked.some((entry) => entry.path === path)) return;

	s.linked.push({ name: node.name, kind: node.kind, from: spaceId, path });
	renderedLeftFor = null;
	renderLeft();
	nui.notify({ content: `Added to workspace — ${node.name}`, banner: true, autoClose: 2200 });
}

function unlinkFromWorkspace(sourcePath) {
	const s = session();
	const index = s.linked.findIndex((entry) => sourcePath === entry.path || sourcePath.startsWith(`${entry.path}/`));
	if (index < 0) return;

	const [entry] = s.linked.splice(index, 1);
	renderedLeftFor = null;
	renderLeft();
	nui.notify({ content: `Removed from workspace — ${entry.name}`, banner: true, autoClose: 2200 });
}

function newArtefact() {
	const s = session();
	let index = 1;
	while (s.created.includes(`untitled-${index}.md`)) index += 1;

	const name = `untitled-${index}.md`;
	s.created.push(name);
	renderedLeftFor = null;
	openFile(name);
}

function closeTabNamed(name) {
	for (const pane of session().panes) {
		const index = pane.tabs.findIndex((tab) => tab.name === name);
		if (index >= 0) {
			closeTab(pane.id, index);
			return;
		}
	}
}

// An import lands in this workspace as a native artefact — authored nowhere
// here and linked to nothing, so it is neither Created here nor Linked.
function importFiles(files) {
	const s = session();
	const names = files.map((file) => file.name).filter((name) => !s.imported.includes(name));
	if (!names.length) return;

	s.imported.push(...names);
	renderedLeftFor = null;
	closeTabNamed(IMPORT_TAB);
	openFile(names[0]);
	nui.notify({ content: `Imported — ${names.join(', ')}`, banner: true, autoClose: 2600 });
}

// nui-dropzone is a full-viewport overlay, so an inline area is our own markup.
document.addEventListener('dragover', (event) => {
	const drop = event.target.closest('[data-ex-drop]');
	if (!drop) return;
	event.preventDefault();
	drop.dataset.over = 'true';
});

document.addEventListener('dragleave', (event) => {
	const drop = event.target.closest('[data-ex-drop]');
	if (drop && !drop.contains(event.relatedTarget)) delete drop.dataset.over;
});

document.addEventListener('drop', (event) => {
	const drop = event.target.closest('[data-ex-drop]');
	if (!drop) return;
	event.preventDefault();
	delete drop.dataset.over;
	importFiles([...(event.dataTransfer?.files || [])]);
});

document.addEventListener('click', (event) => {
	if (!event.target.closest('[data-ex-pick]')) return;
	const input = document.querySelector('[data-ex-input]');
	if (input) input.click();
});

document.addEventListener('change', (event) => {
	if (!event.target.matches('[data-ex-input]')) return;
	importFiles([...(event.target.files || [])]);
	event.target.value = '';
});

let publishTarget = null;

function openPublish(name) {
	const s = session();
	const refs = (s.refs[name] || []).map((refName) => s.linked.find((entry) => entry.name === refName)).filter(Boolean);

	el('ex-publish-body').innerHTML = `
		<div class="ex-overview__section">
			<span class="ex-overview__label">Publishing</span>
			<div class="ex-overview__row">
				<div>
					<div class="ex-overview__name">${name}</div>
					<div class="ex-overview__meta">Created in this workspace</div>
				</div>
			</div>
		</div>
		<div class="ex-overview__section">
			<span class="ex-overview__label">Sources it references</span>
			${refs.length ? refs.map((entry) => `
				<div class="ex-overview__row">
					<div>
						<div class="ex-overview__name">${entry.name}</div>
						<div class="ex-overview__meta">${entry.from === 'user' ? 'Linked from my files' : 'Linked from company knowledge'}</div>
					</div>
				</div>`).join('')
				: '<p class="ex-overview__empty">None</p>'}
		</div>
		<div class="ex-publish__actions">
			<nui-button>
				<button type="button" data-publish-cancel>Cancel</button>
			</nui-button>
			<nui-button variant="primary">
				<button type="button" data-publish-confirm>Publish</button>
			</nui-button>
		</div>`;

	publishTarget = name;
	el('ex-publish').showModal();
}

// Publishing releases the artefact and the sources it references as one
// package. Company knowledge gains a copy; the workspace keeps working on its
// own, and nothing unreferenced leaves.
function confirmPublish() {
	const s = session();
	const name = publishTarget;
	if (!name) return;

	const refs = (s.refs[name] || []).filter((refName) => s.linked.some((entry) => entry.name === refName));

	let published = findIn(SPACES.company.root, 'Company space/Published');
	if (!published) {
		published = withPaths(folder('Published', []), 'Company space');
		SPACES.company.root.children.push(published);
	}

	[name, ...refs].forEach((entryName) => {
		if (published.children.some((child) => child.name === entryName)) return;
		published.children.push(withPaths({ name: entryName, kind: 'file' }, 'Company space/Published'));
	});

	if (!s.published.includes(name)) s.published.push(name);

	publishTarget = null;
	el('ex-publish').close();
	renderedLeftFor = null;
	render();
	nui.notify({ content: `Published — ${name}`, banner: true, autoClose: 2200 });
}

function closePane(paneId) {
	const s = session();
	const index = s.panes.findIndex((pane) => pane.id === paneId);
	if (index < 0) return;

	const [pane] = s.panes.splice(index, 1);
	const now = new Date();
	s.history.unshift({ pane, closed: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` });
	render();
}

function restorePane(historyIndex) {
	const s = session();
	const [entry] = s.history.splice(historyIndex, 1);
	if (!entry) return;

	s.panes.push(entry.pane);
	render();
	renderOverview();
}

function switchSession(id) {
	if (!sessions[id]) return;
	currentId = id;
	render();
}

/* ── the file context menu ─────────────────────────────────────────── */

// The menu is the boundary's verb list. A workspace file created here can be
// published; one linked in can be removed; a file in either read-only space can
// be added to the workspace. Nothing in company space offers a way in.
function fileMenuItems(entry) {
	const spaceId = spaceOfPath(entry.path);
	const meta = entryMeta.get(entry.path);

	const items = [
		{ label: 'Open as preview', action: 'open', icon: 'visibility' },
		{ label: 'Add to chat', action: 'attach', icon: 'chat' }
	];

	if (spaceId === 'workspace') {
		if (meta?.origin === 'here' || meta?.origin === 'imported') items.push({ label: 'Publish…', action: 'publish', icon: 'send' });
		else if (meta) items.push({ label: 'Remove from workspace', action: 'unlink', icon: 'link_off' });
	} else {
		items.push({ label: 'Add to workspace', action: 'link', icon: 'link' });
	}

	return items;
}

const fileMenu = contextMenu([], {
	onAction: (action) => {
		const entry = fileMenu.entry;
		if (!entry) return;

		const spaceId = spaceOfPath(entry.path);
		const meta = entryMeta.get(entry.path);

		if (action === 'open') openFile(entry.name);
		if (action === 'attach') attachFile(entry.name);
		if (action === 'link') linkToWorkspace(spaceId, entry.path);
		if (action === 'unlink' && meta) unlinkFromWorkspace(meta.source);
		if (action === 'publish') openPublish(entry.name);
	}
});

document.addEventListener('nui-file-context', (event) => {
	fileMenu.entry = event.detail.entry;
	fileMenu.items = fileMenuItems(event.detail.entry);
	fileMenu.show(event.detail.x, event.detail.y);
});

document.addEventListener('nui-file-activate', (event) => {
	openFile(event.detail.entry.name);
});

document.addEventListener('nui-file-select', (event) => {
	const entry = event.detail.entry;
	if (entry.kind !== 'dir') return;

	const spaceId = spaceOfPath(entry.path);
	if (!spaceId) return;

	browser.drive = spaceId;
	browser.folder = entry.path;
});

/* ── resizing ──────────────────────────────────────────────────────── */

let drag = null;

document.addEventListener('pointerdown', (event) => {
	const splitter = event.target.closest('.ex-splitter');
	if (!splitter) return;

	drag = {
		kind: splitter.dataset.split,
		a: splitter.dataset.a,
		b: splitter.dataset.b,
		startX: event.clientX,
		startLeft: session().docks.left.width,
		startRight: session().docks.right.width,
		startSessions: sessionsWidth,
		startWeights: session().panes.map((pane) => pane.weight),
		middle: el('ex-panes').getBoundingClientRect().width
	};
	splitter.setPointerCapture(event.pointerId);
});

document.addEventListener('pointermove', (event) => {
	if (!drag) return;
	const s = session();
	const delta = event.clientX - drag.startX;

	if (drag.kind === 'dock-left') {
		s.docks.left.width = Math.max(220, Math.min(560, drag.startLeft + delta));
	} else if (drag.kind === 'dock-right') {
		s.docks.right.width = Math.max(220, Math.min(520, drag.startRight - delta));
	} else if (drag.kind === 'dock-sessions') {
		sessionsWidth = Math.max(220, Math.min(520, drag.startSessions - delta));
	} else if (drag.kind === 'pane') {
		const indexA = s.panes.findIndex((pane) => pane.id === drag.a);
		const indexB = s.panes.findIndex((pane) => pane.id === drag.b);
		const a = s.panes[indexA];
		const b = s.panes[indexB];
		if (a && b) {
			const total = drag.startWeights[indexA] + drag.startWeights[indexB];
			const next = Math.max(0.12, Math.min(total - 0.12, drag.startWeights[indexA] + delta / drag.middle));
			a.weight = next;
			b.weight = total - next;
		}
	}

	// Dragging only moves the columns; the panes are rebuilt once, on release,
	// so the tabs can re-fit without a re-render per pointer event.
	renderShell();
	applyPaneColumns();
});

document.addEventListener('pointerup', () => {
	if (!drag) return;
	drag = null;
	renderPanes();
});

document.addEventListener('pointercancel', () => { drag = null; });

/* ── the tab context menu ──────────────────────────────────────────── */

const tabMenu = contextMenu([
	{ label: 'Move to a new pane', action: 'split', icon: 'add_column_right' },
	{ label: 'Close', action: 'close', icon: 'close' }
], {
	onAction: (action) => {
		const entry = tabMenu.entry;
		if (!entry) return;
		if (action === 'split') splitPane(entry.pane);
		if (action === 'close') closeTab(entry.pane, entry.tab);
	}
});

document.addEventListener('contextmenu', (event) => {
	const tab = event.target.closest('.ex-tab');
	if (!tab) return;

	event.preventDefault();
	tabMenu.entry = { pane: tab.dataset.pane, tab: Number(tab.dataset.tab) };
	tabMenu.show(event.clientX, event.clientY);
});

/* ── moving a tab between panes ────────────────────────────────────── */

let dragged = null;

document.addEventListener('dragstart', (event) => {
	const tab = event.target.closest('.ex-tab');
	if (!tab) return;

	dragged = { pane: tab.dataset.pane, tab: Number(tab.dataset.tab) };
	event.dataTransfer.effectAllowed = 'move';
	event.dataTransfer.setData('text/plain', tab.textContent.trim());
});

document.addEventListener('dragover', (event) => {
	const pane = event.target.closest('.ex-pane');
	if (!pane || !dragged) return;

	event.preventDefault();
	event.dataTransfer.dropEffect = 'move';
	pane.dataset.drop = 'true';
});

document.addEventListener('dragleave', (event) => {
	const pane = event.target.closest('.ex-pane');
	if (pane && !pane.contains(event.relatedTarget)) delete pane.dataset.drop;
});

document.addEventListener('drop', (event) => {
	const pane = event.target.closest('.ex-pane');
	if (!pane || !dragged) return;

	event.preventDefault();
	delete pane.dataset.drop;
	moveTab(dragged.pane, dragged.tab, pane.dataset.pane);
	dragged = null;
});

document.addEventListener('dragend', () => {
	dragged = null;
	document.querySelectorAll('.ex-pane[data-drop]').forEach((pane) => delete pane.dataset.drop);
});

/* ── clicks ────────────────────────────────────────────────────────── */

document.addEventListener('nui-change', (event) => {
	// The editor reports every edit; keeping the serialized source current is
	// what lets a tab switch or a pane rebuild come back to the same document.
	const studio = event.target.closest?.('nui-doc-studio');
	if (studio?.dataset.doc) {
		docSource.set(studio.dataset.doc, studio.serialize());
		return;
	}

	if (event.target.id === 'ex-type-select') {
		browser.type = event.target.querySelector('select').value;
		renderBrowser();
	}
});

document.addEventListener('input', (event) => {
	if (event.target.id === 'ex-search') {
		browser.search = event.target.value;
		renderBrowser();
		return;
	}

	if (event.target.id === 'ex-session-name') {
		session().name = event.target.value;
		const label = document.querySelector('.ex-session__name');
		if (label) label.textContent = event.target.value;
	}
});

document.addEventListener('change', (event) => {
	if (event.target.id === 'ex-set-shared') {
		const s = session();
		s.shared = event.target.checked;

		// A shared session cannot reach my files, so anything linked from them
		// leaves the workspace rather than becoming visible to the others.
		const dropped = s.linked.filter((entry) => entry.from === 'user');
		if (s.shared && dropped.length) {
			s.linked = s.linked.filter((entry) => entry.from !== 'user');
			nui.notify({ content: `Shared — ${dropped.length} file${dropped.length === 1 ? '' : 's'} from my files removed`, banner: true, autoClose: 3200 });
		}

		render();
		renderOverview();
	}
});

document.addEventListener('keydown', (event) => {
	const tab = event.target.closest('.ex-tab');
	if (!tab) return;
	if (event.key !== 'Enter' && event.key !== ' ') return;

	event.preventDefault();
	tab.click();
});

document.addEventListener('click', (event) => {
	const target = event.target;

	if (target.closest('#ex-toggle-left')) return toggleDock('left');
	if (target.closest('#ex-toggle-right')) return toggleDock('right');

	const thoughts = target.closest('.ex-thoughts');
	if (thoughts) {
		thoughts.dataset.open = thoughts.dataset.open === 'true' ? 'false' : 'true';
		return;
	}

	const collapse = target.closest('[data-collapse]');
	if (collapse) {
		if (collapse.dataset.collapse === 'sessions') return toggleSessionsDock();
		return toggleDock(collapse.dataset.collapse);
	}

	const expand = target.closest('[data-expand]');
	if (expand) {
		if (expand.dataset.expand === 'sessions') return toggleSessionsDock();
		return toggleDock(expand.dataset.expand);
	}

	const view = target.closest('[data-view]');
	if (view) {
		browser.view = view.dataset.view;
		renderedLeftFor = null;
		renderLeft();
		return;
	}

	if (target.closest('[data-new]')) return newArtefact();
	if (target.closest('[data-import]')) return openFile(IMPORT_TAB);

	if (target.closest('[data-publish-confirm]')) return confirmPublish();
	if (target.closest('[data-publish-cancel]')) return el('ex-publish').close();

	const folderTile = target.closest('[data-folder]');
	if (folderTile) {
		browser.folder = folderTile.dataset.folder;
		renderBrowser();
		return;
	}

	const crumb = target.closest('[data-crumb]');
	if (crumb) {
		browser.folder = crumb.dataset.crumb;
		renderBrowser();
		return;
	}

	const drive = target.closest('[data-drive]');
	if (drive) {
		browser.drive = drive.dataset.drive;
		browser.folder = rootOf(browser.drive).path;
		renderBrowser();
		return;
	}

	const fileTile = target.closest('[data-file]');
	if (fileTile) return openFile(fileTile.dataset.file);

	const collapsePane = target.closest('[data-collapse-pane]');
	if (collapsePane) {
		const pane = session().panes.find((p) => p.id === collapsePane.dataset.collapsePane);
		if (pane) {
			pane.collapsed = true;
			render();
		}
		return;
	}

	// The collapsed column is one target, inset so it does not fight the splitter.
	const expandHit = target.closest('.ex-collapsed-hit[data-expand-pane]');
	if (expandHit && !target.closest('[data-tab]')) {
		const pane = session().panes.find((p) => p.id === expandHit.dataset.expandPane);
		if (pane) {
			pane.collapsed = false;
			render();
		}
		return;
	}

	const closeAll = target.closest('[data-close-all]');
	if (closeAll) return closePane(closeAll.dataset.closeAll);

	const closeTabButton = target.closest('[data-close-tab]');
	if (closeTabButton) {
		return closeTab(closeTabButton.dataset.closeTab, Number(closeTabButton.dataset.tabIndex));
	}

	const tab = target.closest('[data-tab]');
	if (tab) {
		const s = session();
		const pane = s.panes.find((p) => p.id === tab.dataset.pane);
		if (pane) {
			pane.active = Number(tab.dataset.tab);
			if (tab.dataset.expandPane) pane.collapsed = false;
			s.activePane = pane.id;
			render();
		}
		return;
	}

	const close = target.closest('[data-close]');
	if (close) return closePane(close.dataset.close);

	const restore = target.closest('[data-restore]');
	if (restore) return restorePane(Number(restore.dataset.restore));

	if (target.closest('#ex-session-switch')) return toggleSessionsDock();

	const accept = target.closest('[data-proposal-accept]');
	if (accept) return acceptProposal(accept.dataset.proposalAccept);

	const undo = target.closest('[data-proposal-undo]');
	if (undo) return undoProposal(undo.dataset.proposalUndo);

	const reject = target.closest('[data-proposal-reject]');
	if (reject) return rejectProposal(reject.dataset.proposalReject);

	const diff = target.closest('[data-proposal-diff]');
	if (diff) {
		const p = PROPOSALS[diff.dataset.proposalDiff];
		if (p) {
			p.diffOpen = !p.diffOpen;
			renderRight();
		}
		return;
	}

	const switchRow = target.closest('[data-switch]');
	if (switchRow) return switchSession(switchRow.dataset.switch);

	if (target.closest('#ex-overview-open')) {
		renderOverview();
		return el('ex-overview').showModal();
	}
});

render();
