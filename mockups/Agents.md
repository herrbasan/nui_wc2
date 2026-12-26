# n000b mockups — aims, goals and the decisions behind them

> Read this before changing anything in `mockups/n000b/`. It records what these
> mockups are for and why they look the way they do. The detail of how a thing is
> built is in the files; the reason it exists is here.

## What these mockups are for

They exist to make the product's ideas visible and testable **before** the
product is built. They are not a component library, not production code and not a
specification — they are a surface the two of us can point at, argue with and
correct while the thinking is still cheap, and the concept behind them is still
moving.

The governing sentence, from the first session:

> The screen must not be overloaded with controls. Controls appear when needed.

Everything below is that sentence applied.

## What is here

| Path | What it explores |
|---|---|
| `n000b/ingest-01-arrive.html` | A document arrives: the drop, the target, the mode |
| `n000b/ingest-02-steps.html` | Ingest in progress: one card, four steps |
| `n000b/ingest-03-curate.html` | Reading and curating: tabs, facts, one context bar |
| `n000b/pane-exploration/` | The workspace: session and panes, docks, tabs, the file browser, the chat |
| `n000b/ndeck-database.html` | The control plane, Database: stored work, both engines, storage, backfill indexing |
| `n000b/ndeck-gateway.html` | The control plane, Gateway: active sessions, and the way down to task routing |
| `n000b/ndeck-services.html` | The control plane, Services: every service with its own pause and restart controls |
| `n000b/ndeck-routing.html` | One layer below Gateway: which model runs which task, its fallback, and that task's own controls |

`n000b/mock.css` and `n000b/mock.js` are shared by the three ingest screens;
`pane-exploration/` has its own, because it is a different shell.

The workspace was once three separate screens — at rest, a proposal with a
scoped diff, and one state in four expressions. The pane exploration replaced
them. One idea from the old set is still **not** represented: the same state
expressed as document, table, board and deck with a freeze boundary. It is still
in the concept (`concept.md` §15.5, `workflow-vision.md` §3.7); it is unwritten
here, not rejected.

## Aims

1. **Show the product as it should be, not as the library happens to be.** Where
   the library falls short, the mockup says so out loud instead of working around
   it silently.
2. **Let the work be the conversation.** A change is made, looked at, corrected.
   The correction is the point; the mockup is only the thing being corrected.
3. **Keep the surface honest.** A mockup that looks finished but cannot do the
   thing is worse than one that is rough and true.

## Decisions, and why

### Built on the real NUI library

Not a parallel token layer, not a bespoke CSS framework. **Why:** a mockup that
invents its own look hides exactly the problems we want to find — and the
library's constraints are part of what is being evaluated. **Cost:** the
library's typography (accent-coloured headings) and component look are part of
the picture, and its gaps show up as findings. Four so far: `nui-app` cannot
fold a sidebar away at desktop width, `nui-badge` is too heavy to be a status,
`nui-button-container[variant="segmented"]` sets `display: inline-flex` but
never resets the base container's `width: 100%`, so it cannot sit inline in a
head without crushing what is beside it, and `nui-doc-studio` has no way to
apply an operation to a node — only `load` and `serialize`.

### The mockup never styles a NUI component

Theme variables only. Invented controls are our own markup. **Why:** styling a
component in a mockup hides a design-system problem instead of exposing it. The
one exception is a component's own theming surface — setting the variables it
declares, which is the documented way to theme it.

### Inference is a system setting, not a per-document control

nDeck sets where inference runs, for the whole machine. The screens **state** it
and never offer to change it. **Why:** that is the product's trust model — the
tier is a property of the deployment, not of a document. Note that
`nDeck/concept.md` §2 still describes the tier as one of three per-ingest
controls; that is now wrong.

### No narration

A tool people work in every day, not marketing. Labels name what the thing is.
Nothing explains the product, and nothing is on screen that is only useful the
first time. **Why:** explanatory copy is noise for the person who uses the tool
for the hundredth time, and it is the first thing to rot.

### Loud is for things that input

Checkboxes, primary buttons, the field you type into. State and chrome stay
quiet: selection and hover use grey shades, never the accent. Focus rings
appear only for keyboard use. **Why:** the eye should land on the work, and a
status that shouts competes with it.

### At rest, the surface is the content

Controls arrive with the thing they act on and leave again — context bars,
message actions, a tab's close control. **Why:** a screen full of permanent
affordances is a screen nobody can read.

### The arrival screen keeps its options in the open

Target and mode sit on the page, not behind a popover. **Why:** on that screen
there is nothing else to do, so hiding them would only cost a click. This
reversed an earlier decision — the general rule about hiding controls is about
screens that have other work on them.

### A session is the unit of state

Switching sessions swaps everything: panes, tabs, widths, docks, file browser,
chat. Nothing is global. **Why:** the workspace's promise is that it resumes;
that only means something if the state has one owner.

### Sessions live at the far right, because they are the outermost layer

Reading right to left you descend into the session: **sessions → chat → panes →
files**. So the session list is a dock at the far right — not a tab, and not a
pane among the work.

**Why not a tab or a pane:** a tab is a surface over a document, and sessions are
the container, not the content. A pane among the work would also sit *inside*
the thing it switches between.

**Cost:** three docks instead of two. It starts folded to a vertical tab, so the
default layout is unchanged; opening it costs width, and chat or files can fold
to pay for it.

It is also the one thing a session does not own: it opens and closes in every
session at once, because a list belonging to one session would vanish on the
first switch, which is exactly when it is needed. The left dock's session block
is its toggle — the current session's identity, and one click reveals all of
them. The modal session picker is gone; the dock is the one way to switch.

Rows: grouped Private and Shared, one line of activity each — what is running,
what is waiting on you, or that nothing is. The marks (`●` `◐` `○`) are the
steps screen's. The row that wants you gets weight, not a colour. The activity
line wraps rather than truncating: it is the reason the dock exists.

### Docks fold; panes carry the work

The left dock is the current session and the file browser. The right dock is the
chat. The far-right dock is the session list. All three fold to a vertical tab.
The panes between them carry tabs. **Why:** files and conversation are the two
things you always need; everything else is work you opened and can close, and
sessions sit outside all of it.

### A pane closes; it does not collapse

A closed pane goes into the session's history and can be recalled from the
session dialog. **Why:** closing is a decision, and a session that forgets what
you closed is not resumable.

### Tabs that stop fitting go behind a counter

As many tabs as fit are shown; the rest sit behind a `+N` placeholder that opens
a popover where they can be picked, closed, or all closed. **Why:** shrinking
tabs and scrolling strips both hide what is open. The counter keeps every tab
reachable and says how many are hidden.

### A tab is a surface, not a button

It carries its own close control, it can be dragged into another pane, and the
pane you are working in is marked — so a newly opened file lands somewhere
predictable. **Why:** "where will this open?" should never be a guess.

### The file browser shows what the session can reach, not the file system

Three spaces, one verb each. **Workspace** is the only space anything is
written to, by a person or by an agent — it carries a `New` control and no
mark, because it is the one holding a control. **User space** and **Company
space** carry a small lock and no control at all. **Why:** the boundary is an
access rule, and an access rule is legible when the affordance is simply absent
where the action is impossible. A permission dialog would say the same thing in
words and cost a read.

A private session reaches all three. A shared session has **no user space** —
the space is absent rather than disabled, because a control that is present but
dead invites a question the product cannot answer in a line.

The workspace holds three folders, because provenance differs even where the
bytes are equally native: `Created here`, `Imported` and `Linked`. A linked entry
is a view of its source, marked quietly with where it came from (`my files`,
`company`); removing it never touches the original. The verbs follow:

- user space → **Add to workspace**
- workspace, linked → **Remove from workspace**
- workspace, created here or imported → **Publish…**
- company space → nothing

Publishing is the one deliberate way into company space. It releases the
artefact **and the sources it references** as one package, and the dialog
shows exactly what that package is. Company knowledge gains a copy; the
workspace keeps working on its own. Nothing unreferenced leaves.

Search, the type filter and the two view modes are unchanged. Read
`fileserver.md` before changing any of this — it is the authority on what adding
a file does and does not do.

### There are two ingest paths, and the path is the destination

Where an import lands is decided by where it was started, so there is no
destination to choose anywhere.

- **Batch / admin** — the three `ingest-*` screens. Standalone, and everything
  it takes goes to **company knowledge**. The header states it beside the
  inference badge.
- **Workspace** — `Import` in the workspace head opens a surface inside the
  shell: drop or pick files, name the Target, choose the mode. It adds to
  **this workspace**, and the eyebrow names which one.

**Why:** a destination control would ask the same question twice — once as a
setting and once as a place — and the answer is already known from the entry
point. **Cost:** the batch path can no longer import into a workspace, and the
workspace path cannot import into company knowledge. Publishing is how work
crosses, not import.

The workspace import shows the arrival step only. The steps and curation
surfaces of the batch path are not repeated inside the shell.

### A proposal is a typed operation, not a rewrite

The workspace chat can propose a change. The card names the **address** — a
structure in the document, not a highlighted range of characters — says what
kind of operation it is, and shows a scoped diff. Accepting changes the surface
and makes a revision; undo puts the previous one back; reject changes nothing.

**Why:** the product's claim is that an agent's edit stays inside what was
asked. A proposal that regenerates a document cannot show that, so the card
always states what moved and what did not.

**Cost:** one proposal at a time, on one file. A revision is a number on the
file, not a history you can browse.

**What is real and what is not:** the surface is the real editor —
`nui-doc-studio`, reduced by closing its rail and inspector. You can type in it,
and edits survive a tab switch. But the studio exposes no way to apply an
operation to a node: `load`, `serialize`, `undo`, `redo`, `getElement`,
`destroy`, and nothing else. So accepting a proposal edits the serialized source
and reloads the editor — a full regeneration behind a card that claims a
surgical edit. That is a library gap, and it is why this mockup says so instead
of pretending otherwise.

### The pane exploration has its own shell

Not `nui-app`. **Why:** `nui-app` forces its sidebars open at desktop width and
disables its own toggle, so a dock that folds away cannot be built on it. That is
a library gap, recorded here so it is not rediscovered.

### The chat keeps the chat app's structure, not its look

Message header, tool rows, a thoughts disclosure — those are proven. The styling
is this product's: the user's words in a bubble, the agent's as prose, a tool's
status as one small glyph, message actions on hover. **Why:** the structure
carries the information; the look should belong to nWorkspace.

## The concept documents

The n000b concept is **in flux**. It is being worked on heavily and
continuously — parts of it change within a single day, and the vocabulary is not
settled either. Nothing in these mockups is a decision about the product; they
track a concept that is still moving.

So: read the relevant documents before changing a screen, expect the mockups to
be stale wherever the concept has moved on, and when a screen and a document
disagree, **say so** rather than quietly picking one. A screen that has stopped
matching the concept is stale, not a decision.

They live in the **storage box** under `nDeck/`. Read them with
`storage.read({ path: "nDeck/<file>" })`, over HTTP at
`http://192.168.0.100:3100/storage/nDeck/<file>`, or from the local mirror at
`D:\MCP_Storage\nDeck\`.

| File | What it decides |
|---|---|
| `Agents.md` | The nDeck domain guide, and which sources each document derives from |
| `concept.md` | The master concept: ingest controls (§2), the two-pass wizard (§3), the fact atom (§4), the AI-native workspace (§15) |
| `vision-overview.md` | The whole vision in one document |
| `workflow-vision.md` | Why maintained state replaces document labour |
| `native-workspace.md` | The work model: one state, many expressions |
| `workspace-layout.md` | The shell: files, surfaces, chat, the resumable unit |
| `nDeck/fileserver.md` | Personal file storage, workspace file access, on-demand agent reads, deliberate knowledge processing, and publication of referenced sources |
| `knowledge-domains.md` | Workspaces and company knowledge — what belongs where |
| `native-formats.md` | MD-Blocks and the JSON profiles |
| `workspace-decision-exploration.md` | Open decisions on formats, live state and privacy |
| `generative-interaction-patterns.md` | A candidate: generated interaction patterns |
| `canvas-mode-prototype-brief.md` | A prototype brief for Doc Studio canvas mode |
| `project-map.md` | The living map of the project |
| `sketch-wizard-ui.png`, `sketch-workspace-layout.png` | The original sketches these mockups descend from |

Where a screen and a concept document disagree, the document is newer and the
screen is stale. **This file does not keep a list of the disagreements.** The
concept moves faster than a list can be maintained, and a list that is out of
date is worse than none — it teaches the next session a gap that has since
closed, or hides one that has since opened.

So: when a screen is changed, re-read the documents that govern it and compare.
Which ones govern which screen:

| Screen | Read before changing it |
|---|---|
| `ingest-01-arrive.html` | `concept.md` §2 (Target, mode, sovereignty) and `knowledge-domains.md` §2 (where an import lands) |
| `ingest-02-steps.html` | `concept.md` §3 Stage 1, including the *Settled in the UI PoC* notes |
| `ingest-03-curate.html` | `concept.md` §3 Stage 2 and §4 (the fact atom) |
| `pane-exploration/` | `workspace-layout.md`, `native-workspace.md`, `knowledge-domains.md`, `fileserver.md` |
| `ndeck-database.html` | `concept.md` (the *State as built* block, the storage-roots rule, the worker-isolation rule), `website/ndeck.md`, `website/ndeck-architecture.md` |
| `ndeck-gateway.html` | `concept.md` §12 (ten concurrent users, the session and slot model), the sovereignty routing rules, `vision-overview.md` (the three workload slots) |
| `ndeck-services.html` | `concept.md` (the *State as built* block, the shared nHttp/nLogger contract), `vision-overview.md` (the working daily prototypes) |
| `ndeck-routing.html` | `concept.md` §2 and the sovereignty routing rules (which tasks may use which models, and what a fallback may never cross), `vision-overview.md` (the three workload slots) |

Anything you find, **say so in the reply** rather than writing it down here.

## Things that will bite you

- The theme gives **every `<button>` a 2rem minimum**. Small controls need
  `min-width: 0; min-height: 0`.
- `nui-doc-studio` reserves roughly **166px of gutter lanes** for its `+`, pencil,
  drag and delete controls in its standalone form. The workspace editor drops
  those lanes and its page frame, so this only bites the standalone reference.
- **At 1280px the session dock crushes the document.** Opening the sessions dock
  leaves the workspace pane too narrow: the text column falls to roughly 200px
  and headings break mid-word. At 2560px there is room. This is a real workspace
  issue, not a capture artefact — the shell has three docks and the editor needs a
  minimum width. Not redesigned here.
- Rebuilding a pane re-creates its editor. The text survives, because every edit
  is written back to the serialized source — the caret and the editor's own undo
  stack do not.
- A flex child with only `aspect-ratio` collapses to **zero height** — give it a
  width.
- A generated `url("…")` inside a `style=""` attribute **closes the attribute** —
  use single quotes inside.
- Rebuilding a component's markup from inside **its own change event** loops. A
  pane subtree once ended up entirely un-upgraded because of it.
- **Do not rewrite these files with PowerShell.** A `Get-Content`/`Set-Content`
  round trip read one as ANSI and mangled every middle dot. Use the editor.

## Working here

- Serve from the nui_wc2 dev server — these are ES modules and do not load from
  `file://`. The pane exploration is at
  `http://127.0.0.1:5500/mockups/n000b/pane-exploration/index.html`.
- Look at the result before reporting it. A screenshot proves a change renders,
  not that it is good.
- Do not open a second browser page — navigate the one that is already open.
