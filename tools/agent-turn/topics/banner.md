# Banner, step types, markers

## Progress banner

Once a session is active in a conversation, **every response starts with a one-line banner** in a code block, before any other text (the mod draws it in the status line too).

```
[<session>] P<phase>/S<step> <type> | PLAN ok > SPEC*(<required_now>) > BUILD > REVIEW > CLOSE
```

- `PLAN ok` = `Plan.md` approved; the other four stages: "The build loop".
- Markers: `ok` = done. `*(…)` = current stage, with what's outstanding from the last `update_plan` answer: the first word of the first `required_now` item (`SPEC*(design_questions)`, `REVIEW*(commit)`, `CLOSE*(journal_line)`; `CLOSE*(phase_review)` whenever outstanding), or at `BUILD`, `BUILD*(move)` while pair items are open, else `BUILD*(done)`. `*(?)` = outstanding item not yet confirmed. No marker = not started. `-` = not used by this type (`quick`, `spike`: `SPEC-`, `REVIEW-`).
- Plan not approved yet: `[<session>] PLAN*(approve)`.
- No step in focus: `[<session>] P2 done 4/11 | PLAN ok > pick a step`.
- Off-flow (a side question): `[<session>] P2/S1 build | OFF-FLOW: <what and why>`. If it would edit a source/test or session file, stop and ask first.
- Mode not `pair`: after the type, `· batch` or `· loop`. A stop the mode waives is not shown as outstanding (`REVIEW*(commit)`).
- `DEBUG` has no column — it's a detour inside `BUILD`; keep showing `BUILD*(cause_found)`.

```
[landing-pipeline] P2/S1 build | PLAN ok > SPEC*(design_questions) > BUILD > REVIEW > CLOSE
[landing-pipeline] P1/S2 quick | PLAN ok > SPEC- > BUILD*(done) > REVIEW- > CLOSE
[landing-pipeline] P2/S1 build | OFF-FLOW: answering how Glue bookmarks work
[landing-pipeline] P2/S3 build · loop | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE
```

The banner must match the files. If unsure where the step is, run `/session-flow` instead of guessing.

A reply that waits on the user ends, in every mode, with one line, `Next: <option> | <option>` (2-5 short things the user would type); the question is not repeated in the prose above it. In mode `pair` it shows only the choices that apply now, `say a move` first (then explain, undo, options?, review this file, next item), never a code move. The mod draws each option as a button.

With tasks, the step shows the task in progress: `P1/S2 task 2.3 (2/4) build · batch`.

## Step types

session-plan gives every step one type, with a one-line reason; the user can change it.

| Type | Use when | Loop |
|---|---|---|
| `build` | Anything with real behavior to get right — new API, new logic, routine wiring | `SPEC → BUILD → REVIEW → CLOSE`. An old `[build+hole]` tag is read as `[build]`. |
| `quick` | Config/doc change, ~30 min or less; or **any change with no behavior change** (comments, renames, moves, formatting), whatever its size | `PLAN → BUILD → CLOSE`. A no-behavior-change step gets one proof instead of a test run. |
| `spike` | Exploration where the plan is not clear yet | `PLAN → BUILD (throwaway) → CLOSE (findings, re-plan)`. |

Rule of thumb: if the user cannot say what would break, it's `build`. If nothing a user or a test could observe changes, it's `quick`.

### Step markers in Plan.md

| Marker | Means |
|---|---|
| `[ ]` | to do |
| `[~]` | in focus: from `SPEC` through `REVIEW` for `build`, during `BUILD` for `quick`/`spike` |
| `[x]` | done |
| `[-]` | dropped or deferred; its outcome line says why |

At most one step is `[~]` at a time. Only session-plan writes step markers (session-executor the task markers). A phase with no `[ ]` or `[~]` left moves to `PlanDone.md`. `session-ui check --drift` and the Alignment view flag marker problems.

Tasks under a step use the same markers; session-executor ticks them. A step with an open task cannot be `[x]`.
