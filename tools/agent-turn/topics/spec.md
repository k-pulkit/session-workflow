# SPEC (mode batch, loop)

0. The step is marked `[~]` in Plan.md (the plan's order picks it; no need to ask).
1. Phase has no section in `design/decisions.md` yet: write it (topic `decisions`). In `batch` the phase's first step then waits for "go"; later steps do not. A "start" the user gave before the page existed is not that "go": they had not seen the choices.
2. Read the code the step touches. Write the step's entry in `Implementation.md`, about 40 lines at most:

```markdown
## Phase 1 / Step 1 [build] — Token bucket per client
Repo: .
Status: SPEC

### Approach
3-6 lines: how it works and in which order.

### Code
- `src/bucket.ts` new `take(now): Result` (agent): refill, then spend one token.

### Edge cases
- the clock goes backwards → no refill

### Tests
- 1.1 empty bucket, 1 s later → one token
```

3. After "go" (and after changing the design where an answer differs from your pick): report `update_plan` with event `go` and set `Status: BUILD`.

- Group tests by task number. Cite existing code as `path:line`.
- The user says "full design for this one": use session-design's steps 3-6 for that step and wait for its own "go".
- A design in `design/` turns out wrong: stop and ask, in every mode.
