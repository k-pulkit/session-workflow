# PLAN

Goal: a `Plan.md` the user shaped, small enough to read in a minute.

1. Read the relevant code. Ask when scope is unclear; never guess a requirement.
2. **Ask for the user's split first**: "How would you split this? Rough phases are enough." Draft from it. They already gave one, or say "you draft" → go ahead.
3. More than 2 phases: offer once to write acceptance criteria first (topic `requirements`).
4. Draft `drafts/Plan.draft.md` in the shape below. Ask two things once, as `[DECIDE]` lines in it: the mode, and guides (both below). Skip what the user already said.
5. Look for vague words, conflicts and missing edge cases (topic `requirements`, "The analyze pass"); one `[DECIDE]` each.
6. Loop until the user approves. Then write `Plan.md` and the `plan` journal line, run `session-ui check --session <name> --drift` and fix what it reports (`task-missing`, `task-who`). In `pair`, also one `why` card per step.

## Shape

```markdown
# Plan — rate-limiter

**Goal:** stop one client from using up the API for everyone.
**Repos:** acme/api (branch feature/rate-limit)
**Mode:** batch
**Guides:** cognitune

## Phase 1 — Limit in memory
- [ ] Step 1 [build]: token bucket per client — why: the rule everything else uses. design: [limits § Bucket](design/limits.md#bucket)
  - [ ] 1.1 a bucket gives a token and refills with time
  - [ ] 1.2 an empty bucket says how long to wait
  - [ ] 1.3 one bucket per client id
- [ ] Step 2 [build]: middleware answers 429 with Retry-After — why: what clients see
  - [ ] 2.1 refuse when the bucket is empty
  - [ ] 2.2 skip the health check route
- [ ] Step 3 [quick]: limit in the config file — why quick: one setting
```

- **Phase**: something the user could try or ship. **Step**: one reviewable piece; the user reviews it once, as a whole. **Task**: one behavior with its own tests (and, in `batch`, its own commit), one line of at most 25 words, numbered `<step>.<n>`.
- Each task must be safe alone: a refusal goes in the task it protects, not in a later one. Every open `[build]` step has tasks; one that is only one or two small changes says `no tasks: <why>` on its line instead. Cut by meaning, not by lines.
- Mode `pair`: each open task says who writes it, `- [ ] 1.1 (pair) a bucket refills with time`. `(pair)`: the step's core logic, the user says each move. `(agent)`: wiring, config, plumbing. Say why a step has no `(pair)`; the user can switch any ("1.2 pair").
- Step line: about 60 words at most: what, the type with its reason, `covers:` ids, a `design:` link; several repos: `Step 1 (<repo>) [build]`. How it works goes in `design/`, dated choices in a `decision` journal line.
- Types: no behavior change at any size → `quick`; config or docs, about 30 minutes → `quick`; the right steps are not known → one `spike` with a question and a time box, and plan only to its end; otherwise `build`.
- Header: goal, repos, mode, guides, nothing else. Rules and open questions go to `Session.md`.
- On a refinement, change only the steps that change. Add tasks to open steps only, never to a closed one. Past about 5 open phases, offer once to start a new session for the next part.

## The two questions

- Mode: "pair (you say each move), batch (you say go once per phase and review each finished step once) or loop (runs to the end, stops only for a real problem)?" No answer → `pair`.
- Guides: "Guides in cognitune? It is a free app on your computer that shows my notes inside the code, one guide per finished step (https://github.com/k-pulkit/cognitune)." Ask even when its skill is not installed. Yes → `**Guides:** cognitune`; no → `**Guides:** off`.
