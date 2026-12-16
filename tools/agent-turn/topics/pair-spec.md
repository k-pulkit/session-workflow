# SPEC (mode pair)

A one-page frame for the step, not its whole design. Each `(pair)` task is designed later, by the user, right before it is built (topic `pair-design`).

1. Have the step marked `[~]` in Plan.md. Read the step, its `covers:` criteria, its `design:` section and the code it touches.
2. Ask only the choices that touch **more than one task** (a shared table, a status name, the order of two writes): each with its options and their costs, **no pick**. Three or more go in `drafts/Implementation-<step>.draft.md`. None: ask nothing and say so. A choice inside one `(agent)` task is yours: pick, and write it as one line under `### SPEC` marked "(agent)".
3. Write the entry in `Implementation.md`, about 40 lines, with exactly these headings (the tools read them):

```markdown
## Phase 1 / Step 1 [build] — <title>
Repo: .
Status: SPEC answered

### SPEC
<the answers, one line each>

### Approach
<how the tasks fit together, 3-5 lines; of a (pair) task only what it is for, never how it could work>

### Code
- 1.1 `src/limits.ts:8` `Limits` (agent): add `perSecond: number`.
- 1.2 (pair, to design): an empty bucket says how long to wait. covers R1.2

### Tests
- 1.1 a missing limit → the default, 100
```

- An `(agent)` task: its items and tests, a line each.
- A `(pair)` task: one line with the words of the plan, marked `(pair, to design)`. Write no approach, signature, edge case or test for it, and do not say in chat how you would do it.
- A step without tasks: one `(pair, to design)` line for its core logic.

4. One `decision` journal line per answer. End with `Next: go | change <what>`. "go" covers the frame and the `(agent)` tasks. After it, build the `(agent)` tasks whose turn it is, then start the first `(pair)` task in the same reply: the guide and the four questions.
