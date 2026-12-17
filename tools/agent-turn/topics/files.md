# Session files

Each fact has one home:

| File | Says |
|---|---|
| `Plan.md` | **what, and in which order**: a header (goal line, repos, mode, optional guides), then phases of short steps |
| `design/<topic>.md` | **how the feature works now**, one file per topic (overview, components, data, errors, tests) |
| `Implementation.md` | the decisions for **the one step being built** |
| `Journal.md`, `ImplementationDone.md` | **what happened, and when** |
| `Session.md` | **how we work**: branch and review rules, open questions, meeting notes, ideas for later phases |

There are two kinds of design. The **feature design** (`design/`, session-design) covers the whole feature. Write it before the plan only when the feature needs more than a few lines of "how"; otherwise a step points at a topic once there is one. The **step design** (`Implementation.md`, session-design) holds the decisions for the step in focus, complete enough to build from with no chat history. A step is about 60 words at most and points at its feature design with `design: [label](design/<topic>.md#<heading>)`. A dated decision goes in a `decision` journal line, not into a step. A dated rule splits: the rule to `Session.md` "How we work", the who and when to a `decision` line. When building shows a design is wrong, session-executor stops and session-design rewrites it (session-plan only if steps change).

`session-ui check --drift` and the Alignment view warn when the plan's shape slips (step or header too long, a non-phase section, a broken `design:` link); the fix is session-plan's "slim the plan" draft. For a whole old or messy folder, session-flow's align mode ("align the session") renames an old `Design.md`, then runs marker fixes, slim (which folds loose design documents into `design/` and `Session.md`) and tidy, each reviewed.

## File ownership is a hard boundary

| File | Only writer |
|---|---|
| `Plan.md`, `PlanDone.md`, `Session.md`, `Requirements.md` (optional) | session-plan; the tool ticks the tasks and the step from the reports (`task_done`, `done`, `closed`) |
| `design/*` | session-design; in `design/decisions.md` whoever gets the user's answer writes it under `A:` |
| `Journal.md` | append-only: any session skill appends its own boundary line in session-plan's format; nobody edits or reorders lines |
| `Implementation.md` | session-design writes the design; session-executor the user's design of a `(pair)` task at its turn, the `Status:` line, pair marks, `### BUILD notes` and the reset at CLOSE (session-plan writes the empty scaffold once) |
| `ImplementationDone.md` | the tool, at `closed` (session-executor when it hands the edit back) |
| source/test files, `reference.md` | session-executor |
| `<session>/lenses/*` | session-executor, session-debug (throwaway, never merged) |
| `.claude/CLAUDE.md` (session index) | session-plan (first use); session-flow (archive moves and link fixes only) |
| `<session>/learnings/*.md` | session-learn; each mode writes only its own new files |
| `<session>/drafts/*.md` | the drafting skill; the user adds `A:` lines (by hand or through session-ui) |
| `<session>/archive/`, moves and renames of unowned files, this session's link lines in `.claude/CLAUDE.md` | session-flow tidy mode (only approved actions, after a zip snapshot); session-ui's archive and soft-delete buttons (user click + confirm); session-plan's slim (pre-slim copies only). All only move or copy files to `archive/`: never delete, never edit owned files or Journal lines |

If a skill needs a write to a file it does not own, it hands off to the owning skill; the one exception is appending to `Journal.md`. The dashboard writes into an owned file only the user's `[COMMENT: ...]` lines, and journals each one (`note: (user) commented on Plan.md in the dashboard.`); it never writes `Journal.md` lines of its own beyond that, nor the Done archives.

## `Implementation.md`: the record of the step in focus

One file, one step at a time: the in-focus `build` step's SPEC (the step design), kept on disk so losing the chat never loses it. It is a record, not a gate ("go" in chat is the gate). The mod and the dashboard read the stage from its `Status:` line.

Empty scaffold (after session creation and after each `CLOSE`):
```markdown
# Implementation (in progress) — <session-name>

_Empty — pick a step; its SPEC lands here once you answer it._
```

Filled in as soon as the SPEC answers exist (before "go"):
```markdown
# Implementation (in progress) — <session-name>

## Phase 2 / Step 4 [build] — Per-entity JDBC extract
Repo: acme/payments-pipeline
Status: BUILD, 1 pair item open

### SPEC
1. Per-entity catch-and-continue, or fail the whole job on one bad entity? → catch-and-continue, raise at the end if any failed.
2. An entity that extracts zero rows: load nothing, or fail it? → fail it, `EmptyExtract`.

### Code
- `glue/extract.py:12` `main()` (agent): loop over entities, collect failures, raise `ExtractFailed(failed)` at the end.
- `glue/extract.py` new `build_query(entity) -> str` (agent).
- `glue/extract.py` new `extract_and_load` (pair): signature below.
- `glue/config.py:30` `Entity` (agent): add `watermark_column: str | None`.
```python
def extract_and_load(spark: SparkSession, entity: Entity) -> int: ...  # pair: rows written; raises EmptyExtract on 0
```
- Tests: `orders` with rows → count > 0; empty source → `EmptyExtract`; one bad entity of three → other two load, `ExtractFailed(["bad"])`.
```

`Status:` is the one line that changes as the step moves; the tool sets it from the reports (`go`, `task_done`, `done`, the last `commit` or `approved`): `SPEC answered`, `BUILD, N pair items open`, `BUILD, tests running`, `BUILD, debugging`, `REVIEW, batch 1 of N`, `REVIEW, last batch committed` (`pair`); `SPEC`, `BUILD, task 1.2`, `REVIEW`, `REVIEW, approved` (`batch`, `loop`). SPEC and `### Code` (one bullet per item, its `pair`/`agent` mark right after the symbol; code references with `path:line`, interface and data-shape snippets, test cases; never a `pair` item's body) are written before "go"; the only later addition is `### BUILD notes` (where the code landed, then the bug check) and `### Report` at REVIEW. session-design drafts it in `drafts/Implementation-<step>.draft.md` (starter, then full draft) and adds `### Approach` and `### Edge cases`; see its SKILL.md.

**At `CLOSE`** the tool does this on event `closed` (by hand only when it hands the edit back): append it to `ImplementationDone.md` unchanged except for a date-stamped heading (`## 2026-10-15 — Phase 2 / Step 4 [build] — Per-entity JDBC extract`) and the final `Status:` (`REVIEW, last batch committed`, or `REVIEW, approved` outside `pair`), then reset `Implementation.md` to the scaffold. `ImplementationDone.md` is append-only and never read back by a skill. Its scaffold: `# Implementation — finalized\n\n_Approved-and-implemented designs are archived here as steps complete._`
