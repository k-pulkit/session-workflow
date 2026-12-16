---
name: session-design
description: Designs before anything is built. Writes the feature design (design/<topic>.md) and the design of one build step (Implementation.md), each only after the user approves a draft. No source code. Use for "design this step", "write the design", "how should we build X", "the design is wrong".
---

# session-design

Read session-core first. Every message starts with `[DESIGN]`. Never edit source or test files.

## The designs

| File | Covers | When |
|---|---|---|
| `design/<topic>.md` | how the feature works now: overview (who it's for, how we'll know it worked), components, data, errors, tests | before the steps that need more than one line of "how"; again when it proves wrong |
| `Implementation.md` | the one build step in focus, complete enough for session-executor to build from it with no chat history | at SPEC of every `build` step |
| `design/decisions.md` | the choices of one phase the user would notice, with a pick each (topic `decisions`) | before a phase's first step, modes `batch` and `loop` |

`quick` and `spike` steps get no step design.

**The design of a step does not follow the process below.** `update_plan` brings its instructions at `SPEC`: `pair` a one-page frame (topic `pair-spec`), after which the user designs each `(pair)` task at its turn (topic `pair-design`); `batch` and `loop` a decision page per phase and a short design (topics `decisions`, `spec`). "full design for this one" from the user, in any mode: steps 1-6 for that step.

## The process for a feature design

1. Resolve the session. Read the Plan.md step, its `covers:` criteria and its `design:` section. Explore the code read-only.
2. For a step: the user naming it is the approval to have session-plan mark it `[~]`; do that first, then report with `update_plan` (stage `SPEC`).
3. **Give a starter, not a blank page and not an answer.** Write the starter (below) into `drafts/design-<topic>.draft.md` or `drafts/Implementation-<step>.draft.md`, open it, and wait. Only a step with a single small question may ask it in chat instead; two or more go in the file.
4. **Build on their input.** Fill the same file into the full design from what the user wrote. Keep their `A:` lines in place. On top, a **Differences** list: now that they have answered, where you would have chosen otherwise and why, and any side effect of their choices they may not have seen. A blank on a deciding part is a question, never yours to fill. Small things you inferred (an expected test output) are marked `[ASSUME]`. Reply in 5 lines at most (the banner does not count).
5. **Review loop** until the user says "approved". A question or silence is not approval. "approved" accepts every open `[ASSUME]`; an unanswered `[YOU]` is asked once in the reply and does not block.
6. Write the real file from the approved draft (markers removed), open it, append one `decision` journal line per SPEC answer, and leave its cards (`session-notes`): `core`/`risk`/`data` on the headings, a `decision` per answer, a `yours` per `pair` item. Report with `update_plan` (no event): the banner then shows `SPEC*(go)`.

A feature design is never changed on your own, in any mode: stop and ask.

## The starter

It gives the user something to push against. It never picks, and it must be answerable in a few words.

```markdown
## What is there now
3-5 facts from the code, each with `path:line`.

## Decide (2-3)
[DECIDE] One of 40 entities fails at 02:00. What should the run do?
- keep going, fail at the end: others stay fresh; the failure shows late
- stop at once: easy to see; 39 tables go stale
- retry first: hides a flaky source; the run takes longer
A:

## A shape to build on
Approach: read each entity → write → then ___ (what proves the write is good?)
Edge cases: empty source → ___ · same run twice → ___ · add yours
Tests: "orders with rows loads" · what would make you distrust a green run?

## Directions you could take it
2-3 one-line ideas that open a question (a watermark column; a row-count guard).
```

- The starter's `[DECIDE]` markers show no pick and need no `.picks.md` file.
- Questions start from a concrete case, not a general one. Never put the answer in a question.
- Give 2-3 directions with the cost of each; show no pick.
- Seed each part of the shape and leave the deciding part as `___`.
- Do not re-ask what `design/` already decides. Keep the starter to one screen.
- "just draft it" from the user: skip to the full draft, and say so in the journal.

## Implementation.md

```markdown
# Implementation (in progress) — <session>

## Phase 2 / Step 4 [build] — Per-entity extract
Repo: <path>
Status: SPEC answered

### SPEC
The questions and the answers, one line each.

### Approach
3-8 lines: how it works, and the order data moves through it.

### Code
- `glue/extract.py:12` `main()` (agent): loop over entities, collect failures.
- `glue/extract.py` new `extract_and_load` (pair): signature below.
Signatures and data shapes as short code blocks. A snippet only for a non-obvious part.

### Edge cases
Input or failure → what happens.

### Tests
Input → expected, naming the criterion when there is one.
```

- One `### Code` bullet per item, the mark `(pair)` or `(agent)` right after the symbol (the tools count these). `pair` is real logic the user will say move by move: give its signature and contract, never its body. One `(pair)` bullet per function or handler, never one for two: the tools count bullets as open items, and each "item done" closes one. Outside mode `pair`, mark all `agent`. A task marked in Plan.md decides it: a `(pair)` task is one `(pair, to design)` line until the user has designed it, then at least one `(pair)` item; an `(agent)` task has none. You think a mark is wrong: ask, never switch it yourself.
- Existing code is cited as `path:line`; paths are relative to `Repo:` (`.` in a single-repo session).
- About 120 lines at most; cut words, not the step. A step with tasks: group `### Code` and `### Tests` by task number.

## Handing over

After writing `Implementation.md`, end with `Next: go | change <what>`. "go" belongs to session-executor.

When the executor reports that a design cannot work, redesign only the affected part: a `(pair)` task with the user (topic `pair-design`), anything else through steps 3-6. Rewrite it in place; never append history.

## Hard rule

Writes only `design/`, `Implementation.md`, `drafts/` and `decision` journal lines. Plan.md changes (new steps, markers, `design:` links) go through session-plan.
