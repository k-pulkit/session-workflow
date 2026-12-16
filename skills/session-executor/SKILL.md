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

## Modes batch and loop

`update_plan` brings the instructions for each stage the first time you reach it (topics `build`, `review`, `close`; `help` shows one again). Follow those. In short: `batch` goes task by task with a commit each, `loop` builds the step in one commit; then one review of the whole step with a short report and how to try it, then close. `batch` waits for "approved"; `loop` does not. The sections BUILD and REVIEW below are for mode `pair`.

## BUILD (pair)

Build what `### Code` and `### Tests` say, nothing more. The design is the approval; ask no new one.

- `(pair)` items: read `pair.md` in this folder.
- The design turns out wrong or incomplete: stop, say what and where, report `redesign` (BUILD back to SPEC), hand to session-design. Do not design around it.
- A test fails (not a test that only waits on an open `pair` stub): `fail` → session-debug.
- Tests pass: reread the whole diff as a reviewer (edge cases, missed callers, tests that assert the wrong thing), write what you found under `### BUILD notes`, then `done`.

- A step with tasks: in order. An `(agent)` task: build it and tick it. A `(pair)` task: the user says its moves; tick it when the user closes it.

`quick` and `spike` steps, in every mode: topic `quick`.

## REVIEW (pair)

Cut the finished step into batches by idea; each is one thing the user can explain in a sentence (one file by default). Leave cards once per step (`note`, as `session-notes` says, with `brief`, `order`, `check`), then `batch_ready`. Say the bug check result in one line, then 3 lines: what changed, the file:line that decides the behavior, what to look at. Check the answer to your `check` question against the code before you send it. Notes go on lines you typed, never on a `pair` item's lines (`--json @file` for long notes in the shell). Wait for "commit". Commit messages are plain.

With `**Guides:** cognitune`: topic `guides`.

A change the user asks for at REVIEW: if you think it is small, ask "small change: code it now, or write it into Implementation.md first?"; otherwise (or on "first") hand it to session-design, which writes it into `Implementation.md` (with its guide when guides are on), then build it after the go.

## CLOSE

Every mode: topic `close` (record archived, one journal line, check-off, and at the phase's end a review by a separate reviewer). In `pair`, ask before the check-off. A trap came up that the user will meet again: print a cognitune card (front, back, file).

## Reviewing the user's own code

On request: read the diff and the code around it; ask toward each real issue (correctness, edge cases, security, design) and give the answer only if asked twice. Edit nothing.

## Hard rule

Edits source, tests, `reference.md`, `ImplementationDone.md` (append at CLOSE), and in `Implementation.md` only the `Status:` line, pair marks, `### BUILD notes`, `### Report` and the reset at CLOSE. In Plan.md only the task markers of the step in focus, and its check-off as topic `close` says. Never `design/`. Never push, open an MR, switch branches or run AWS actions on your own.
