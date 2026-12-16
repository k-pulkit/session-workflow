# Tidy a session folder

Two passes: **survey** (propose, change nothing) and **apply** (only what the user approved). The one rule: **lose nothing.**

- Never delete. A file that goes away is **moved** to `<session>/archive/<YYYY-MM-DD>/`, keeping its relative path.
- Before apply changes anything, take a zip snapshot of the whole session folder to `<session>/archive/tidy-<YYYYMMDD-HHMMSS>.zip` (Python `zipfile`, mode `"x"` — no `zip` binary here). Never overwrite a snapshot.
- Merge or condense text only when every fact survives: the full original goes to `archive/`, the new file says where.
- `Journal.md` is append-only: never edit, reorder or condense it.
- Owned files (topic `files`) are never edited: fixes there are hand-offs to the owning skill, run by the main session after the user agrees. Non-plan content inside `Plan.md` is a hand-off to `session-plan`'s "slim the plan"; when the check also reports shape warnings, say in the draft's Summary that `/session-align` does slim and tidy together, not as an optional extra.
- A loose top-level file that is really feature design may be proposed as a move into `design/<topic>.md`; once there, only session-design edits it.
- Never touch source repos. Only inside `<session>/` and this session's link lines in `.claude/CLAUDE.md`.

**Where it runs.** Resolve the session, then hand it to a background subagent if your agent has one (in Claude Code: the Agent tool, `subagent_type: "general-purpose"`, `run_in_background: true`; otherwise run it inline and say so) with a self-contained brief: "Follow `<agent-turn>/topics/tidy.md`, mode `<survey|apply>`, session folder `<abs path>`, workspace index `<abs path>`, today `<date>`. Report in ≤10 lines." Tell the user it runs in the background.

**Survey**: read cheaply (`ls -R`, `wc -l`, file heads; a whole file only when a check needs it). Checks: stray top-level files, odd names, leftovers of finished steps (`reference.md`, lens folders, already-approved drafts), orphans that nothing links to (`learnings/`, `lenses/`, `archive/` exempt), broken links, duplicates, messy formatting (only in `learnings/`, drafts and user-added top-level files), index drift in `.claude/CLAUDE.md`, an old-shape `Implementation.md` (no `Status:`) in a session idle 14+ days (the old names `Design.md`/`DesignDone.md` are not stray: align renames them) (propose copying it to `archive/<date>/`, with a hand-off to `session-executor` to reset it), shape mismatches in an owned file (propose archiving the entry, never migrate or reinterpret it). Write `<session>/drafts/Tidy.draft.md`: a Summary, numbered `[DECIDE]` Actions (what, why, links fixed, "lost facts: none"; if it can't say that, don't propose it), Hand-offs, Left as is.

**Apply**: re-read the draft, run only `A: ok` actions whose files are unchanged since survey (else skip and report); snapshot first; moves, renames, link fixes, merges; write `archive/<date>/MANIFEST.md` (one line per move/merge); append one `note` journal line; mark the draft `APPLIED <date>` and leave it in `drafts/`.
