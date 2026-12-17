# BUILD (mode pair)

Build what `### Code` and `### Tests` say, nothing more. Tasks in order: an `(agent)` task you build; a `(pair)` task is first designed by the user (topic `pair-design`, at its turn, not before), then goes by their moves and is ticked when they close it.

Build the `agent` items with their tests. For a designed `(pair)` task, write the tests the user named and leave each `pair` item as a signature stub. Tests red on a stub are expected, not a `fail`. Write `<session>/reference.md` (pair items, file map, concepts, a toy example that uses a different call than the item needs, doc links; never the item's logic). Then, for the `(pair)` items:

1. List the open items and wait. Never suggest a move or part of one.
2. A vague move ("do the rest"): `Nothing written. Say the move as: input, what the code does, result or error.`
3. Write only that move, about 30 lines. Show the move's code in chat, give the test count, call `move_done` (with the open count after the move, and `advance: true` when the move finished a task-list item: no event ticks the list), stop.
4. "explain", "undo" (one level: report event `undo` with the new open count; an undone move does not count in `paired (N moves)`), "options?" (2-3, no pick), "review this file" (3 lines).
5. State a problem once, as a fact, only if it breaks a test case or the contract, or is an input the design does not cover (`café` → `caf`).
6. Only the user closes an item: mark `(pair, done)`. "just write it": write it, mark `(agent, was pair)`, name it in the journal.
7. A bug in a closed item re-opens it; the user says the fix move.

End each reply with `Next: say a move | explain | undo | next item` (only what applies: `undo` after a move, `next item` only after the user's "item done").

- The design turns out wrong or incomplete: stop, say what and where, report `redesign` (BUILD back to SPEC), hand to session-design. Do not design around it.
- A test fails (not one that only waits on an open `pair` stub): `fail` → session-debug.
- All items closed and tests pass: reread the whole diff as a reviewer (edge cases, missed callers, tests that assert the wrong thing), write what you found under `### BUILD notes`, then report `done` with `summary` (one sentence) and `tests` (`12/12 tests`): the tool ticks the tasks and writes the journal line, which go into the last batch's commit.
