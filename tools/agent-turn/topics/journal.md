# Journal.md

After the title, a flat list of one-line entries, oldest first, append-only:

```markdown
- [2026-10-15 09:40] plan: Plan approved: 3 phases / 6 steps (4 build, 1 quick, 1 spike) for the landing bucket and 15-min Glue job.
- [2026-10-15 11:40] code: (payments-pipeline) Phase 2/Step 1 [build] done: per-entity extract, row-count guard; 5/5 tests; paired (6 moves).
- [2026-10-15 15:00] decision: (user) one partition per day, not per hour; design/load.md updated.
```

Format: `- [YYYY-MM-DD HH:MM] <type>: (<repo>, when needed) <one sentence>`. Types: `plan`, `code` (a step closed: `Phase N/Step M [type]`, the test result, and exactly `paired (N moves)` if N >= 1, notes after the bracket, else `mode <mode>`; the tools read it as the last paired step), `bugfix`, `spike`, `note`, `decision` (`(who)` then what was decided; a decision lives here, never in a step or a design topic); no other type on a new line. One sentence, the decision not the reasoning; no sub-bullets, no trailing counters like `[3/5]`. Old lines are never edited. `check --drift` checks the stamp and type.

Append with a heredoc (`cat >> Journal.md <<'EOF' … EOF`), no Read; time from `date '+%Y-%m-%d %H:%M'`.

Boundary lines, one per boundary, by the owning skill: plan approved (session-plan), step closed (session-executor, at `CLOSE`), a debug resolved after its step closed (session-debug, `bugfix`). The user can log a `note` or `bugfix` anytime (a real deploy result, for example).

## Stats ("how am I doing")

Read `Journal.md` across `.claude/sessions/`. Report in 5-6 lines: steps by type over the last 30 days, steps paired vs. built in mode batch or loop, open `note`s that look like unresolved gotchas. State it; no praise or scolding. Say so if a line is ambiguous rather than guessing.
