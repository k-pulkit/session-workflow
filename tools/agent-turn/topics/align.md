# Align an old session

One front door for an old or messy session folder. Tidy alone only moves loose files and slim alone only reshapes Plan.md; align runs both, in order, so the folder ends in the current shape (topic `files`).

1. Resolve the session (the dashboard's Alignment view copies a prompt that starts here). Run `session-ui check --session <name> --drift` and `session-ui check --session <name>`; list the top-level files and `drafts/` with sizes and first lines.
2. Write `<session>/drafts/Align.draft.md`: the check results, then the hand-offs in this order, each a `[DECIDE]` (do / skip) with what it will change:
   1. **Rename the step-design pair** (only when the session still has `Design.md`/`DesignDone.md`): to `Implementation.md`/`ImplementationDone.md`, plain moves inside the session folder, content unchanged, plus this session's link lines in `.claude/CLAUDE.md`. Both pairs present: say how the old one merges, as a `[DECIDE]`.
   2. **Markers and types** → session-plan: more than one `[~]` (ask which is live), untyped or old-typed steps, a finished phase still in `Plan.md`, a missing Mode line or an old Pace line.
   3. **Slim the plan** → session-plan's "slim the plan", **including the loose design documents**: name each top-level or draft file that holds feature design or standing rules (a spec, a handover, a comparison, an approved design draft, a "start here" file) and say what it feeds (`design/<topic>.md`, `Session.md`) or that it stays as reference.
   4. **Tasks** → session-plan: for each open `[build]` step with none (`check --drift` says `task-missing`), propose its tasks, or `no tasks: <why>` for a small one. In mode `pair`, also propose `(pair)` or `(agent)` for each open task without it (`task-who`). Never for a closed step, never renumber a step. Optional; "skip" is fine.
   5. **Tidy** → tidy mode: archive what the slim made redundant (the folded sources), plus the usual tidy checks.
   6. Re-check with `--strict` and report what is left.
3. Open the draft for the user and stop. On the user's "reviewed" and approval, run the approved hand-offs in order in the main session: do the rename for 1 yourself (`mv`, no `git mv`, then the index links), invoke session-plan for 2 and 3 (each writes its own draft and stops for review as usual), then session-plan again for 4, then tidy survey and apply for 5. Never skip a hand-off's own review, and never move a folded source to `archive/` before the slim that absorbed it is applied.
4. Append one `note` journal line when done: `align: <hand-offs run>; check: <result>`.
