# Small edits to Plan.md

## Marking a step in focus

session-design invokes this when a `build` step's design starts; session-executor when a `quick`/`spike` step starts. The user picking the step is the approval.

1. Set the step to `- [~]` in `Plan.md`. Change nothing else on the line.
2. Another step is already `[~]` → do not set a second one. Ask in one line: put the other back to `[ ]`, or keep it and stop here. Never pick for the user.
3. Confirm in one line.

## Who writes a task (mode pair)

"1.2 pair", "make 2.1 agent": the user's words are the approval. Change only that mark in `Plan.md` and confirm in one line. The step already has its design: tell session-design to change the marks of that task's `### Code` items too.

## Checking off a step

session-executor (or the user) asks after a step closes; the SPEC/REVIEW stops were the approval. In modes `batch` and `loop`, session-executor invokes this without asking. Every task under the step must be `[x]` or `[-]` first.

1. Set the step to `- [x]` (from `[~]` or `[ ]`) and add a one-line outcome (commit hash, or what changed from plan).
2. Phase still has a `[ ]` or `[~]` step → confirm in one line, stop.
3. Otherwise move the whole phase (heading, intro, all steps, numbers unchanged) to the end of `PlanDone.md` (heredoc, no Read) and remove it from `Plan.md`. On the first move, create `PlanDone.md` (`# PlanDone — <session-name>`, one line saying it's the append-only archive) and add its index line right after `Plan.md`.
4. Confirm: phase moved, open phases/steps left.

A step closed without being done (dropped, deferred) is set to `- [-]` with an outcome saying why, on the user's word ("drop step 3"); then step 3 above applies. Never delete a step without a trace, and never set a `[x]` or `[-]` back without asking.

## Retyping a step

The user may retype anytime ("make step 4 quick"). Change the tag/reason, confirm in one line, journal a `note`. Old tags `build+hole`, `learn` and `ship` are read as `build`; propose the rewrite for all such steps in one message, write after approval.
