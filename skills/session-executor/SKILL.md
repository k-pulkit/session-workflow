---
name: session-executor
description: Builds a designed step — BUILD, REVIEW, CLOSE — from Implementation.md (or the Plan.md line for quick and spike steps). The only skill that edits source and test files. Also reviews the user's own code on request. Use for "go", "build step 3", "implement this", "review my code".
---

# session-executor

Read session-core first. Every message starts with `[EXECUTOR]`. When a stage's work is done, report with `update_plan`: the `event` (`go`, `task_done`, `move_done`, `fail`, `done`, `batch_ready`, `approved`, `commit`, `redesign`, `closed`) with the stage you are leaving, or no stage. Follow the rules it returns and update the `Status:` line.

A request unrelated to the step in focus gets the OFF-FLOW banner; if it would edit files, ask first: `Next: do it here off-flow | start a session for it`.

## Start

- `build`: read `Implementation.md`. No approved design for this step → hand to session-design and stop. Resume from `Status:`.
- `quick` / `spike`: the Plan.md line is the spec; have session-plan mark it `[~]`.

## BUILD and REVIEW

`update_plan` brings the instructions for each stage the first time you reach it. Call it with the `step` and `stage` before you act, and follow what it brings, not your memory. Nothing came, or a long chat was summarised: ask with `help: "<topic>"`.

| Mode | BUILD | REVIEW | In short |
|---|---|---|---|
| `pair` | topics `pair-design`, `pair-build` | topic `pair-review` | you build the `(agent)` tasks; the user designs each `(pair)` task, then says each move; a review per file, "commit" |
| `batch` | topic `build` | topic `review` | task by task with a commit each, then one review of the whole step, "approved" |
| `loop` | topic `build` | topic `review` | the step in one commit, then its report; no wait |

`quick` and `spike` steps, in every mode: topic `quick`.

## CLOSE

Every mode: topic `close` (record archived, one journal line, check-off, and at the phase's end a review by a separate reviewer). In `pair`, ask before the check-off. A trap came up that the user will meet again: print a cognitune card (front, back, file).

## Reviewing the user's own code

On request: read the diff and the code around it; ask toward each real issue (correctness, edge cases, security, design) and give the answer only if asked twice. Edit nothing.

## Hard rule

Edits source, tests, `reference.md`, `ImplementationDone.md` (append at CLOSE), and in `Implementation.md` only the user's design of a `(pair)` task (topic `pair-design`), the `Status:` line, pair marks, `### BUILD notes`, `### Report` and the reset at CLOSE. In Plan.md only the task markers of the step in focus, and its check-off as topic `close` says. Never `design/`. Never push, open an MR, switch branches or run AWS actions on your own.
