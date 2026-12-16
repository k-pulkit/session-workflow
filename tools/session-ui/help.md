# How the session workflow works

Two goals at once: **ship the work**, and **keep it in your head**. Every stop asks you to *produce* something (an answer, a move, your review), not just to say yes. No separate tracking — no event log, no counters. Full rules: `AGENTS.md` (installed for Claude Code into `~/.claude/CLAUDE.md`).

## The loop

```mermaid
flowchart TD
  P[session-plan<br/>first use: creates the session<br/>phases + typed steps] -->|you approve| PICK{pick a step}
  PICK -->|Plan.md: in focus| S[session-design: SPEC<br/>a starter you fill in, then the design<br/>you approve, items marked pair or agent]
  PICK -->|quick| B
  S -->|you say go| B[session-executor: BUILD<br/>agent builds the agent items]
  B --> H[pair items: you say each move,<br/>the agent writes only that]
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
| `build` | Anything with real behavior — new logic or routine wiring | SPEC answers; in mode `pair`, each move on a `pair` item; your review and "commit" |
| `quick` | Config/docs, ~30 min; or no behavior change at any size | Just the build; one proof or a test run at close |
| `spike` | The plan is not clear yet | Say what would answer the question before each experiment; findings, then re-plan |

Rule of thumb: if you can't say what would break, it's `build`. If nothing observable changes, it's `quick`, whatever its size.

## Mode

One line in `Plan.md`'s header, `**Mode:** pair | batch | loop` (none means `pair`; an old `**Pace:**` line reads `full`, `light` → `pair`, `loop` → `loop`). You pick it once at plan time and can change it any time ("mode batch"); it is journaled as a note.

| Mode | What changes |
|---|---|
| `pair` | every stop above; on a `pair` item you say each move (about 30 lines at most), the agent writes only that and stops |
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
| Task | One behavior inside a step, with its own tests and its own commit (`1.2`). A small step has none. You review the whole step, not each task |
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
