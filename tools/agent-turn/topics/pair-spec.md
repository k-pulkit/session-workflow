# SPEC (mode pair)

The user thinks first; you draft from what they wrote. Templates: the `session-design` skill; load it now.

1. Have the step marked `[~]` in Plan.md. Read the step, its `covers:` criteria, its `design:` section and the code it touches.
2. Write a **starter** to `drafts/Implementation-<step>.draft.md`, open it and wait: 3-5 facts from the code (`path:line`), 2-3 `[DECIDE]` choices with the cost of each and **no pick**, a half-filled shape with the deciding part as `___`. One small question only: ask it in chat.
3. The user answered: fill the same file into the full design. Keep their `A:` lines. On top, **Differences**: where you would have chosen otherwise and why. Mark what you filled in `[ASSUME]`.
4. Loop until "approved". A question or silence is not approval.
5. Write `Implementation.md`: one `### Code` bullet per item, marked `(pair)` or `(agent)`. The task's mark in Plan.md decides it: a `(pair)` task has at least one `(pair)` item, with its signature and contract, never its body. One `decision` journal line per answer, then the cards (`session-notes`).
6. End with `Next: go | change <what>`. Nothing is built before "go".
