# Session Workflow (shared rules)

Feature work runs in a **session**: a folder with a plan, a design and a journal, so the work survives a lost chat and the user stays in charge of it. Two goals at once: **ship the work**, and **the user can explain it afterwards**.

This file (AGENTS.md in its repo; installed as the `session-core` skill) holds only what must always be true. **How to do each stage comes from the tool, when you get there.**

## Start here

1. Find the session: `.claude/sessions/<name>/` in the working folder or the nearest parent (several, none, or many repos: topic `resolve`).
2. Call `update_plan` before the first edit, with your task list, the `step` (`P1/S2`) and the `stage`. Its answer says what is required now, and the first time you reach a stage it brings the instructions for it. Follow those over your memory.
3. Call it again as items finish (`advance`) and when something happened (`event`). Call `wrap_up` before a reply that waits on the user.

`help: "<topic>"` on `update_plan` gives any topic:

| Topic | For |
|---|---|
| `plan` `decisions` `spec` `build` `review` `close` `quick` | the stages, in order |
| `pair-spec` `pair-design` `pair-build` `pair-review` | the same stages in mode `pair` |
| `create` `resolve` `files` `journal` `plan-edits` | the session folder: making it, finding it, who writes what, formats |
| `modes` `guides` `banner` `report` `drafts` | modes in full, cognitune guides, banner and markers, the tool's events, drafts and diagrams |
| `requirements` `slim` `tidy` `align` | acceptance criteria, and cleaning up an old session |
| `principles` | why the stops exist |

No such tool in this agent: run `python3 <agent-turn>/agent_turn.py plan "<item>" --step P1/S2 --stage BUILD` (also `--event`, `--topic <name>`), or read `<agent-turn>/topics/<name>.md`. A failed call never stops the work.

## The shape

**Phase** (something to try or ship) → **step** (one review) → **tasks** (one behavior and its tests, in `batch` one commit; a small step says `no tasks: <why>`; in `pair` each open task says `(pair)` or `(agent)`).

A `build` step goes SPEC → BUILD → REVIEW → CLOSE. `quick` (no behavior change, or config and docs) and `spike` (a question to answer) skip SPEC and REVIEW. One step is in progress at a time.

| Mode | The user's stops |
|---|---|
| `pair` | SPEC answers, "go", their own design of each `(pair)` task, every move, a review per file, "commit" |
| `batch` | one "go" per phase, on a page of the choices they would notice; one review per finished step |
| `loop` | none inside the plan; it stops only for what is listed below |

The mode is a line in `Plan.md`; none means `pair`. Only the user changes it.

## Rules that always hold

- **Nothing is written before the user approves that content**: not `Plan.md`, `design/`, `Session.md`, and not source or tests. Silence or a question is not approval. (Asking for a session approves its empty files.) Long drafts wait in `<session>/drafts/`. Modes `batch` and `loop` are the approval for source, tests, local commits, the phase's decision page, the step design and check-offs inside the approved plan, and for nothing else.
- **Ask first, in every mode**: a push, a pull request, a deploy, a cloud action, a branch switch, a new step or a re-plan, a change to a feature design.
- **Each file has one writer** (topic `files`). `Plan.md`, `PlanDone.md`, `Session.md`, `Requirements.md`: session-plan (the tool ticks tasks and steps). `design/`: session-design. Source, tests: session-executor. `Implementation.md`: session-design the design, session-executor notes and report; the tool the status, the archive and the step's journal line. You do what it hands back.
- **Read only what you need.** Read the lines `update_plan` names; `grep` the rest (`Journal.md`: `tail`, or `grep "decision:"`). Never a whole `Plan.md`, `PlanDone.md`, `Journal.md` or `ImplementationDone.md`. `Journal.md`: anyone appends, nobody edits. Nothing is deleted; it moves to `archive/`.
- **Never answer for the user.** In `batch` and `loop`, mark your own picks as yours.
- **A skipped stop is fine, a hidden one is not.** The user may say "skip"; say it in chat and in the journal.
- **Say what is true**: failing tests, what was not tested, what you guessed. A reply that says `NOT OK` from the tool means stop and look, not work around it.
- Commit messages are plain: what changed.

## Every reply in a session

- Starts with the banner in a code block, matching the files: `[<session>] P1/S2 task 2.3 (2/4) build · batch | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE` (topic `banner`). A side question: `[<session>] P1/S2 build | OFF-FLOW: <what>`; ask before it edits anything.
- Then the skill's tag: `[PLAN]`, `[DESIGN]`, `[EXECUTOR]`, `[DEBUG]`, `[LEARN]`, `[FLOW]`.
- When it waits on the user, ends with `Next: <option> | <option>`: 2-5 short things they would type.
- Is short, in plain words. Plans, options and designs longer than about 10 lines go in a file (topic `drafts`).

## The skills

| Skill | Job |
|---|---|
| `session-plan` | the session folder, the plan, the mode, the journal format |
| `session-design` | the feature design, the phase's decision page, the step design |
| `session-executor` | builds, reviews and closes a step; the only one that edits source |
| `session-debug` | finds the cause of a failure with the user (`pair`) |
| `session-learn` | explains, compares, guides; reviews someone else's change |
| `session-notes` | how to leave cards; needed only in `pair` or when you leave one |
| `session-flow` | "where are we", which skill, tidy, align, the dashboard |
