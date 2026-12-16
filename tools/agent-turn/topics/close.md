# CLOSE

0. This is the phase's last open step: do the phase review first (below), so its fixes are in the record. Fixes are new commits. In `pair` each waits for "commit"; otherwise none needs a new approval, but the reply names each one.
1. Put the commits and the `path:line` of the main symbols in `### BUILD notes`. Append the entry to `ImplementationDone.md` under a dated heading (`## 2026-10-15 — Phase 2 / Step 4 [build] — …`), then reset `Implementation.md` to its empty scaffold (topic `files`).
2. One journal line: `- [YYYY-MM-DD HH:MM] code: (<repo>) Phase N/Step M [type] done: <what>; <tests>; <paired (N moves) | mode batch | mode loop>.` A choice the user made at review gets its own `decision` line.
3. Check off the step in Plan.md: `[x]` and `Outcome <date>: <tests>, commit <hash>` (in `pair`, on the user's yes). Report `closed`.
4. The phase has no open step left: move it to `PlanDone.md` (topic `plan-edits`) and start your reply with what the phase gives the user, how to try it, and what the review found. Another phase follows, in `pair` and `batch`: suggest a fresh chat (below).
5. `batch`, `loop`: take the next step. A new phase in `batch` starts with its decision page and waits for "go". No step left: say what was built, how to try it, and what is not done. Stop.

**A fresh chat for the next phase.** Suggest it once per finished phase, in modes `pair` and `batch`; never in `loop`, never after a single step, never when no phase is left. The files carry the work, so write no summary. First save what was only said in this chat: a choice → a `decision` journal line, a rule or an open question → `Session.md` (session-plan). In `batch`, write the next phase's decision page before you suggest it, while you still know why. Then end with the words to paste:

```
Phase 1 is done and everything is in the files. A new chat keeps the next phase cheap and focused. Paste there:
  continue session rate-limit, phase 2
Next: new chat | go on here
```

In `batch` the options are `new chat | go | change <n>`: the page waits for the "go" in either chat. Staying here is as good an answer: do not ask again.

**Phase review**, by a separate reviewer: one background subagent, read-only, with only the repo, the branch, the base commit, the commands for the diff and the tests, 2-4 neutral lines of intent, and "find real bugs, verify each". No subagents available, or the user does not want one → reread the phase's diff yourself and say so in the journal. Check each finding; fix a real one with a failing test first. "skip review" skips this and is journaled.

A real deploy or cloud action is needed: say what to run and what to look at; the user runs it.
