# How the session workflow works

Two goals at once: **ship the work**, and **keep it in your head**. Every stop asks you to *produce* something (an answer, a move, your review), not just to say yes. No separate tracking — no event log, no counters. Full rules: `AGENTS.md` (installed for Claude Code into `~/.claude/CLAUDE.md`).

## The loop

```mermaid
flowchart TD
  P[session-plan<br/>first use: creates the session<br/>phases + typed steps] -->|you approve| PICK{pick a step}
  PICK -->|Plan.md: in focus| S[session-design: SPEC<br/>the choices that touch several tasks,<br/>tasks marked pair or agent]
  PICK -->|quick| B
  S -->|you say go| B[session-executor: BUILD<br/>agent builds the agent items]
  B --> D[pair task: a guide to the code as it is,<br/>then you design it: four questions]
  D --> H[you say each move,<br/>the agent writes only that]
  H --> RUN[tests run]
  RUN -->|fails| DBG[session-debug<br/>you name the cause]
  DBG --> B
  RUN -->|passes| REV[REVIEW: batch summary,<br/>you say commit]
  REV -->|you answer, say commit| MORE{more batches?}
  MORE -->|yes| REV
  MORE -->|no| C[CLOSE: journal + step done in Plan.md]
  C --> PICK
```

In mode `pair` nothing moves on its own (the other modes: see "Mode"). Each "go" / "commit" is a hard stop, and it is also the produce-moment — not a separate approval on top of one.

## Step types

| Type | Use when | You do |
|---|---|---|
| `build` | Anything with real behavior — new logic or routine wiring | SPEC answers; in mode `pair`, the design and each move of a `(pair)` task; your review and "commit" |
| `quick` | Config/docs, ~30 min; or no behavior change at any size | Just the build; one proof or a test run at close |
| `spike` | The plan is not clear yet | Say what would answer the question before each experiment; findings, then re-plan |

Rule of thumb: if you can't say what would break, it's `build`. If nothing observable changes, it's `quick`, whatever its size.

## Mode

One line in `Plan.md`'s header, `**Mode:** pair | batch | loop` (none means `pair`; an old `**Pace:**` line reads `full`, `light` → `pair`, `loop` → `loop`). You pick it once at plan time and can change it any time ("mode batch"); it is journaled as a note.

| Mode | What changes |
|---|---|
| `pair` | every stop above; you design each `(pair)` task right before it is built, after a guide to the code it touches ("draft 1.2" hands the design over); then you say each move (about 30 lines at most), the agent writes only that and stops |
| `batch` | you say "go" once per phase on its decision page; the agent builds each step's tasks and commits them locally; you review each finished step once and say "approved" |
| `loop` | for `/loop` runs: no stops; the agent writes the decision page and the reports but does not wait; it builds every item, fixes a failing test itself, commits locally and moves to the next `[ ]` step |

In every mode the bug review, Implementation.md and the journal run. `batch` and `loop` never push, open an MR, deploy, run an AWS action, switch branch, re-plan or add a step: those stop the run. Say "stop" or change the mode to end it.

## Step markers in Plan.md

| Marker | Means |
|---|---|
| `[ ]` | to do |
| `[~]` | in focus (SPEC through REVIEW for `build`, BUILD for `quick`/`spike`); one at a time |
| `[x]` | done |
| `[-]` | dropped or deferred; the outcome line says why |

A phase with no `[ ]` or `[~]` left moves to `PlanDone.md`.

## Where things go

| File | Says |
|---|---|
| `Plan.md` | what, and in which order: goal, repos, mode, then short steps (about 60 words), each with a `design:` link |
| `design/<topic>.md` | how the feature works now, by topic (the feature design) |
| `Implementation.md` | the decisions for the one step being built (the step design) |
| `Journal.md`, `ImplementationDone.md` | what happened, and when; a dated choice is a `decision` line |
| `Session.md` | how we work: branch and review rules, open questions, notes, ideas for later |

The Alignment tab flags a step over 80 words, a header over 150, a `##` section that is not a phase, and a broken `design:` link; its "Copy prompt to slim this plan" button hands the fix to session-plan.

## `workflow_next.py`

A stateless rules CLI the agent calls at each transition — `python3 ~/.claude/tools/agent-turn/workflow_next.py '{"type":"build","stage":"SPEC","event":"go"}'` — so the loop above lives in code, not in memory of a long file. It reads and writes nothing; it's advisory, not a hard gate. Full state table: the script's own docstring.

## Reading the banner

```text
[my-feature] P2/S1 build | PLAN ok > SPEC*(design_questions) > BUILD > REVIEW > CLOSE
```

| Part | Meaning |
|---|---|
| `P2/S1 build` | Phase 2, step 1, type `build` |
| `· batch` / `· loop` | the session mode, shown only when not `pair` |
| `ok` | stage done |
| `*(design_questions)` | current stage, and what's outstanding (`required_now` from `workflow_next.py`) |
| `-` | stage not used by this step type (`quick`: no SPEC/REVIEW) |
| `OFF-FLOW: ...` | a side question; the agent comes back after |

## Words

| Word | Meaning |
|---|---|
| SPEC | The step's design questions, `### Code` section (code references, interfaces, test cases, each item `pair` or `agent`) — answered before BUILD starts |
| Pair item, move | A `pair` item is real logic you build by saying each move in your own words (a branch or small function, or "tests first: ..."); the agent writes only that move. `agent` items are plumbing it builds alone |
| Task | One behavior inside a step, with its own tests and its own commit (`1.2`). A small step has none. You review the whole step, not each task. In mode `pair` it says who writes it: `1.2 (pair)` you say each move, `1.2 (agent)` the agent builds it. Say "1.2 pair" to switch one |
| Decision page | `design/decisions.md`, modes `batch` and `loop`: per phase, the choices you would notice, each with an example of both outcomes and the agent's pick. In `batch` you say "go" on it once |
| Report | `### Report` in Implementation.md: what you get, the tasks with their commits, how to try it, what to know |
| Batch | Mode `pair`: a part of the step staged together at REVIEW, one idea each: a 3-line summary, then you read it, ask or change anything, and say "commit" |
| cognitune | Your learning app, outside this workflow: lenses, quizzes, teach-back, practice and review cards on any commit or diff (`npx cognitune <repo>`, Changes view). A gotcha at CLOSE comes as a ready-to-paste card for it |
| Lens | A throwaway viewer built so you can see hard-to-read output |
| Draft | `drafts/*.draft.md`: a plan or an unusually large SPEC in review, with `[DECIDE]`/`[YOU]` markers you answer |
| Feature design | `design/<topic>.md`, written by session-design: how the whole feature works now. A wrong one found while building goes back to session-design |
| Step design | `Implementation.md`, written by session-design at SPEC: the design of the step in focus, which session-executor builds from |
| Session.md | How this session runs, open questions, meeting notes and ideas for later phases (session-plan) |
| Requirements | Optional `Requirements.md`: acceptance criteria as "WHEN <condition> THE SYSTEM SHALL <behaviour>", ids `R1.1`, `R1.2`, ...; a step cites the ones it builds with `covers: R1.1` |

# The dashboard

Each part below says what it is for, how to use it, and something to try. Press `Ctrl H` on any page to open this help at the part for that page.

## Sessions page

Every session under `.claude/sessions`: its progress, the step in focus, the mode and its alignment count.

**How to use it**

1. Click a session tile to open it. With one session in focus, the dashboard opens on it straight away.
2. The rail on the left then shows that session (its Now tab) and its Turn.

**Try this**

- Run `npx session-ui --demo` to open two made-up sessions in a temp folder.

## Now page

One header row holds the session name, its mode, search (Ctrl K) and progress. Under it are the tabs: **Now**, **Turns** and **Cards** (what is happening), **Requirements** (when the session has one), **Plan**, **Design**, **Implementation** (the documents), **Journal** (the history), then **Files**, **Rules** (Session.md) and **Checks** (with its issue count) at the right. Every tab has an Alt shortcut: see "Keyboard shortcuts". Each doc tab shows its file whole, with the agent's cards inside the text:

- **Cards inside the text**, as cognitune draws its guide notes: each card sits right under the block its line is in (a heading, a step line, a paragraph, a code block). A card is one row when folded (kind, title, who); open, it adds its text and links. A link opens the other card in its own tab, scrolled to it.
- **The card bar** at the top of each doc: "card 3 of 9" with up and down (or ← →) to step through the cards, fold all, unfold all, and **Cards / Off**. The card you are on lifts with a blue border.
- **Reading**: `##` headings are plain with a hairline under them (they glow when a link lands on one). Each Plan step is a row: its state, id, type and title, then its why and links in small text (done dimmed, in focus banded blue, dropped struck through); code blocks are coloured as in cognitune (One Light / One Dark). Reading text is 16px by default (Settings: 14 to 18).
- **Plan** and **Implementation** have an **Open / Done** switch for PlanDone.md and ImplementationDone.md. **Design** lists the `design/` topics on the left. **Rules** is Session.md, the journal tail and the checks. **Raw** opens the file as written, with draft answers and comments.

Now has three columns, all about one step:

- **Plan** (left): the open phases and their steps, with a card count per step; finished phases are folded. Click a step to show it. The address keeps it (`?step=P4/S2a`); with none, Now shows the step in focus, else the next one.
- **The step** (middle): its name and stage; for the step in focus, a "Your move" banner (with the design starter as a button when there is one); then the step's part of each doc as small tabs (its Plan line, its design sections, its Implementation entry, and a Code tab), each with its cards inside the text.
- **Files and cards** (right): the agent's notes on the step's files (a line number opens the file in VS Code), then a folded index of the step's cards across every file (open it to jump to one).

Under 1200 px the columns stack. The Alignment tab shows the checks; its count is amber when one is an error. Once the agent has reported a turn, every doc tab has the Turn pane on the right (fold it with its edge button; a new turn opens it again); on a narrow window it is its own page.

## Turn page

The agent's last turn as three questions, from `turn.json` and the step's cards: what it needs from you, what it did, and what changed and why. Each changed file sits beside the cards that explain it. The task list, the rules and your other chats are at the side.

**How to use it**

1. A badge on the rail's Turn icon means the agent waits on you.
2. Click an option under the first question to copy it, then paste it into Claude Code.
3. Click a card to read it with its code on the Cards tab.

## Cards page

Every card of the session, numbered in the order the agent posted them, with the open one large beside its code. A small tree shows where its file is, and the right column shows the step's other cards at a glance.

**How to use it**

1. Pick labels at the top (Risk, Decision, New and so on) to show only those cards. Numbers do not change.
2. Left and right arrows walk the cards that show.
3. Copy the address to share or return to the open card.

## Design page

The feature design only (`design/<topic>.md`, owned by session-plan), by topic. The step design (`Implementation.md`) and the finished steps (`ImplementationDone.md`) are on the Now page.

**How to use it**

1. Pick a topic in the side pane; its headings follow below it.

## Requirements page

`Requirements.md` as cards of EARS criteria ("WHEN ... THE SYSTEM SHALL ..."), each with the steps that cover it.

## Files page

Any markdown file of the session, with Mermaid charts, live refresh, comments and answer boxes for open `[DECIDE]` and `[YOU]` markers.

**How to use it**

1. Pick a file in the side pane.
2. Select text to leave a comment; it is saved as a `[COMMENT: ...]` line under that block, and **Send to agent** lists your new comments in a hand-off file the agent reads.
3. A- and A+ change the reading size (also in Settings).

**Comment rules** (here and on the Plan, Implementation, Overview and Design tabs)

- Every markdown file takes comments except `Journal.md` (append-only), `PlanDone.md`, `ImplementationDone.md`, lenses and `archive/`.
- A comment in a file a skill owns (`Plan.md`, `Session.md`, `Implementation.md`, `design/...`) also adds `note: (user) commented on <file> in the dashboard.` to `Journal.md`. The owning skill reads it, acts on it through its usual approval, and removes the marker.
- If the file changed on disk after the page loaded it, the comment is refused: reload and select again.

## Journal page

`Journal.md`, newest first, grouped by day, with a type filter and a text filter.

## Code review

Review and code understanding live in cognitune, not here. Each finished step on Now shows its commit range (`first^..last`) with a copy button: paste it into cognitune's Changes view to walk, quiz or make cards on that step. Old `/review` links open Now.

## Alignment page

The session-flow checks for one session or all of them: plan size, shape issues, open build steps nobody split into tasks, open tasks that do not say `(pair)` or `(agent)` (mode `pair`), broken `design:` links, and prompts that hand the fix to the right skill.

**Try this**

- Click "Copy prompt to slim this plan" and paste it into Claude Code.

## Search and actions (Ctrl K)

One box to go anywhere, search every session, or run an action.

**How to use it**

1. Press `Ctrl K` (`Cmd K` on Mac), or `/` outside a text box.
2. With an empty box you see "Go to" places and "Do" actions. Type to filter them and to search steps, requirements, design, journal and files.
3. Up and down move, Enter opens, Esc closes.

**Try this**

- Type `start` and pick "Copy the start phrase".
- Type `dark` and pick "Theme: dark".

## Keyboard shortcuts

Hold `Alt` (`Option` on a Mac) and each tab underlines its letter. They do nothing while you type in a text box.

| Keys | Opens | Then, for a part of it |
|---|---|---|
| `Alt N` | Now | `C` cards, `F` changed files, `I` implementation, `D` design, `P` plan |
| `Alt T` | Turns | `C` cards, `F` files |
| `Alt C` | Cards | |
| `Alt R` | Requirements | |
| `Alt P` | Plan | `O` open, `D` done |
| `Alt D` | Design | |
| `Alt I` | Implementation | `O` open, `D` done |
| `Alt J` | Journal | |
| `Alt F` | Files | |
| `Alt U` | Rules | |
| `Alt K` | Checks | |
| `Alt S` | The side pane; again to close it | |

**Good to know**

- The second letter counts for 1.5 seconds, with `Alt` still held or not: `Alt N C` is Now, then its cards.
- `G` then a letter does the same without `Alt`. `]` opens and closes the side pane. Left and right arrows step through cards.

## Settings page

Theme, reading size and the workflow settings (notes per batch, notes required, the push guard, turns kept, archive days, dashboard port), saved in `~/.session-workflow/settings.json` and read by session-ui, agent-turn and the Python tools. A bad value is refused with the reason; clear a box to go back to the default.

**Storage**

Runtime state in `.claude/sessions/.state/`: the agents' turns, the read ticks and the dashboard address. Archive selected files, restore them, or "Clean up now". Cleaning archives what is stale and removes only archive entries older than the archive days; session files are never listed or touched.

**Checks**

A link to the alignment checks for every session.

**Good to know**

- Zoom is separate: `Ctrl =`, `Ctrl -`, `Ctrl 0`, or the status bar buttons. It moves by 1% from 90% to 110% and by 5% outside that.
