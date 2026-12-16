# Reporting: update_plan, wrap_up, note

Skills never call `workflow_next.py` themselves. `update_plan` runs it on each call and answers in one line (`ok · P2/S3 BUILD · required now: ... · next: ...`, or `NOT OK (<error>): ...`; `list: true` adds the task list). No event ticks the list: only `advance`, `done` and `now` do; pass `event` (`go`, `move_done`, `fail`, `cause_found`, `done`, `task_done`, `batch_ready`, `approved`, `commit`, `timebox_up`, `redesign`, `closed`) when one happened. `go` also starts a quick or spike step, `commit` fits CLOSE, and `redesign` takes a build step from BUILD back to SPEC when its design proves wrong. A refused event's message ends with `Send:` and the events that fit. It reads mode, type, stage and open pair items from the session files. Without the tool, `agent_turn.py plan ... --event <event>` does the same.

**Say what you are doing: `update_plan` and `wrap_up`.** In an active session the main agent (never a subagent) calls `update_plan` at the start of a turn with the task list, `step` (`P2/S3`) and `stage`, again as items finish (`advance`), and `wrap_up` (one recap line, the `Next:` options) before a reply that waits on the user. Pass `session` when the call says several sessions match. In Claude Code these are tools of the agent-turn mod; elsewhere, or when the tools are missing, run `python3 <agent-turn>/agent_turn.py plan "<item>" ... --step P2/S3 --stage BUILD` and `... wrap --recap "<line>" --next "<option>" ...`. A failed call never stops the work.

**Leave cards: `note`.** Short cards next to what they explain, in Plan.md, design/, Implementation.md and code, so the user reads cards, not blobs. When, which kinds and how many: the `session-notes` skill. In mode `pair`, `batch_ready` is refused while a staged code file has no card; the user's "skip notes" is a `note` call with `waive`.

**Advisory, not a hard gate.** An `ok: false` (bad event, `already_closed`, `bad_mode`, ...) is a reason to stop and re-check with the user, never something to paper over.

**Two checks on every call.**
- `not_in_focus`: a step reported at SPEC, BUILD, REVIEW or DEBUG that is not Plan.md's `[~]` step gets `ok: false`. session-plan marks it `[~]` first ("Marking a step in focus"); then report it again.
- In Claude Code, the mod adds one warning per stage when the stage's skill was not loaded in this conversation (SPEC: session-design; BUILD, REVIEW, CLOSE: session-executor; DEBUG: session-debug). Load it with the Skill tool and follow it.
- Planning with no step in focus (drafting a phase, slimming the plan): report stage `PLAN` and no step. No rules run and no skill warning comes; a `note` then goes to `notes/PLAN.json`. A refused call keeps the last good step and stage.
