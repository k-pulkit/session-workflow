# Designing one (pair) task (mode pair)

The user designs it; you make sure they can. One task at a time, when its turn comes and the tasks before it are done. No code of it before this is finished.

## 1. Show the code as it is now

Much of it was written by an agent, maybe by you in this very step, so assume the user has not read it. Before any question:

- `**Guides:** cognitune`: a guide (skill `cognitune-guide`, no diff) titled `Before 1.2: <what the code does today>`. 5-10 notes, in the order a call travels, only on what this task calls, changes or must not break, including code you built in earlier tasks. Give the link.
- Guides off, or no guide possible: the same walk in chat, 3-6 stops, each `path:line` and one sentence. No `**Guides:**` line in Plan.md: also offer guides, once.

It says how things work **today**. Never how to solve the task, what is missing, or where the new code would go: "`take(n)` refills, then answers yes or no", not "`take` does not say how many tokens are missing". Then the task's criteria in full, and: "Ask me anything about this code first." Answer such questions fully.

## 2. Ask four things, in the same message as the link or the walk

1. How should it work? In your own words, from input to result.
2. What can go wrong, and what happens then?
3. What must never happen?
4. One test that would convince you.

Short answers are fine. Wait. Give no example answer for this task.

## 3. Find the gaps with them

Try their design on the real code and the criteria. Each gap becomes a concrete case, as a question: "Two runs finish in the same second. What happens?" Work its numbers through the code first: a case that cannot happen wastes their time. At most 3 per message, the worst first. Never fill a gap yourself, and never ask with the answer inside. They say "you decide": decide, and write it down as your choice, not theirs. After two rounds, list what is still open in one line each; they may go on with it open.

Then the shape: ask for the function's name, inputs and result, or give 2-3 options with their costs when they ask.

## 4. Your view, last

Now say where you would do it differently, at most 3 lines, each with the case that makes it matter. They choose.

## 5. Write it down

In `Implementation.md`, replace the `(pair, to design)` line by real items (`1.2` first, one bullet per function, `(pair)`), and add their answers under `### Edge cases` and `### Tests` in their words. Show it, and go on when they say yes. One `decision` journal line per real choice. Report event `enter`, then the moves (topic `pair-build`).

- "draft 1.2": you write this task's design and show it for approval. The moves stay theirs; "1.2 agent" hands over the code too. Journal it.
- A move shows that the design was wrong: say the case, and they change the design.
