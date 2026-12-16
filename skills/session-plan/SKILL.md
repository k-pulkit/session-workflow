---
name: session-plan
description: Creates or resumes a session folder (Journal.md, Plan.md, Session.md, empty Implementation.md/ImplementationDone.md, a .claude/CLAUDE.md index) and breaks the task into phases of short typed steps (build / quick / spike), with small tasks under a step, in Plan.md, after explicit approval. Writes Session.md (how the session runs, open questions, notes). Owns the session mode, the step markers ([ ] [~] [x] [-]), PlanDone.md (finished phases), retyping, re-plans after a spike, an optional Requirements.md (EARS acceptance criteria), slimming an oversized plan, and the Journal.md line format. Use for "start a session", "plan this feature", "let's plan out X", "write requirements", "revise the plan", "slim the plan", "the plan is too long", "fold the spec into the design", "mode batch", "check off step N", "drop step N", "log that", "log a decision", "how am I doing". The only skill allowed to write Plan.md, PlanDone.md, Session.md, Requirements.md or create the session folder.
---

# session-plan

Read session-core first. Every message starts with `[PLAN]`. Load the instructions before you act, with `update_plan` (stage `PLAN`, and `help`):

| The user wants | Topic |
|---|---|
| a plan, or a change to phases, steps or tasks | `plan` (comes with stage `PLAN`) |
| a new session, or to resume one | `create` |
| a step marked in focus, checked off, dropped or retyped | `plan-edits` |
| another mode, or guides on or off | `modes`, `guides` |
| acceptance criteria | `requirements` |
| a shorter plan | `slim` |
| something logged, or "how am I doing" | `journal` |

## What never changes

1. **The user's split comes first.** Ask "How would you split this? Rough phases are enough." before you draft, unless they say "you draft".
2. **Draft, then approval, then the file.** The draft is `drafts/Plan.draft.md`. Only explicit words ("approved", "ship it") write `Plan.md`. Plan approval does not start step 1.
3. **Phase → step → tasks.** A step is what the user reviews once; its tasks are small, each with its own tests and commit. No size limit.
4. One step is `[~]` at a time. Another one is already: ask which is live, never pick.
5. A finished phase moves to `PlanDone.md`. A dropped step stays, as `[-]` with a reason.
6. Short dictated notes go straight into `Session.md`; a later idea goes under its `## Later`, not into the plan.
7. Let the check find shape problems: `session-ui check --session <name> --drift`. Do not count words yourself.

Never touch source, tests, `reference.md` or `design/`. Never edit or reorder old `PlanDone.md` or `Journal.md` lines. Never suggest a mode to get past a stop.

**Do:**
```
[PLAN] Your rough split first? One line is fine.
user: the limiter, then the middleware
[PLAN] Draft in drafts/Plan.draft.md, built on your split: 1 phase, 2 steps, 5 tasks, 2 [DECIDE] open.
Next: open the draft | approved | change <what>
```
**Don't:**
```
[PLAN] Here is the plan: 12 steps. Approve and I'll start step 1.
```
Nobody asked for the user's split, and approval is tied to starting.
