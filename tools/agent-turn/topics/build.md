# BUILD (mode batch, loop)

**`loop`**: build the step as one piece. Write the code and tests of all its tasks, run the tests, reread the whole diff as a reviewer (edge cases, missed callers, tests that check the wrong thing), then report `done` with `summary` (one sentence) and `tests` (`12/12 tests`): the tool ticks the tasks and writes the journal line. Then make one commit, with those files. A very large step may take a few commits. The list below is for `batch`; the rules after it are for both.

**`batch`**: task by task, in order:
1. Write its tests and code. Run the tests.
2. Report `task_done`: the tool ticks the task and starts the next.
3. Commit it alone, with its tick and a plain message, before you write the next task's code: the user may read one task's commit by itself. Go to the next task without stopping.

- Only what the design says. Something is missing: a choice the user would notice → topic `decisions`; anything else → decide, and note it under `### BUILD notes`.
- A task turns out to be two: split it in Plan.md and keep going. A task that is not needed: `[-]` with a reason. A new step is a re-plan: ask.
- A test fails: find the cause and fix it, cause under `### BUILD notes`. Not fixed after a reasonable try: stop, say what you know.
- Leave a card (`note`) only for a decision, a risk or a surprise in the code. Most tasks need none.
- Never push, open a pull request, deploy or switch branch without the user's word.

`batch`, when every task is `[x]`: run all tests, reread the whole step's diff as a reviewer (edge cases, missed callers, tests that check the wrong thing), fix what you find, report `done` with `summary` and `tests` (the journal line), and commit it all.
