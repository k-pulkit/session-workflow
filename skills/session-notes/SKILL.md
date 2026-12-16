---
name: session-notes
description: How the main agent leaves cards, short notes next to what they explain, in session files (Plan.md, design/, Implementation.md) and in code, through the `note` tool. The dashboard shows the cards inside the text, under their lines, linked across files. Read by session-plan, session-design and session-executor when they write; not called by the user.
---

# session-notes

A card is 1-3 sentences that say **why**, next to the thing it explains. A card never repeats what the text or the code says. **Leave one for a decision, a risk or a surprise; most code needs none.** Mode `pair` also asks for the cards in the table below; `batch` and `loop` ask for none. Design: the session's `design/cards.md`, if any.

## The call

One `note` call per moment, with every card of that moment (each call re-reads the conversation). Shell: `agent_turn.py note --json @cards.json`.

```json
{"notes": [
  {"in": "session", "file": "design/load.md", "heading": "Failures", "kind": "risk", "who": "session-design",
   "title": "Zero rows is a failure", "text": "An empty extract raises EmptyExtract; without it the job reports success on an empty table.",
   "links": ["n2", "P2-S5#n1"]}
]}
```

- `in: session` + `file` from the session folder + `heading` (or `line`). Code: leave `in` out, give `file` and `line`. Re-read the line numbers just before the `note` call: every edit moves them.
- `kind`: `why` (why a step exists) · `decision` (a choice, `who: user` when the user made it) · `core` (the main idea) · `risk` (a guess, a gap, something left out) · `data` (a shape or a limit) · `yours` (a `pair` item the user writes) · `note` (safe to skim).
- `links`: the card this one leads to: `n3` in this step, `P2-S5#n1` in another. Link the chain plan → design → decision → code.
- Cards go in the step in focus. A rewrite keeps its `id`; `remove: ["n4"]` drops one. The answer lists the cards it wrote with their ids (`cards: n4 a.py:12 "title"`), so a card that goes stale can be rewritten or removed.

## When, and how many (mode `pair`)

| skill | moment | cards |
|---|---|---|
| session-plan | plan approved | one `why` per step, on its Plan.md line (`line`, not a heading) |
| session-design | design written | `core`, `risk`, `data` on the design/ headings it wrote, about 1-3 per heading; one `decision` per SPEC answer on Implementation.md's `SPEC` heading; one `yours` per `pair` item |
| session-executor | REVIEW | code cards on lines it wrote, about 3-8 per step (cap 20 per batch), plus `brief`, `order`, `check`; a `risk` for each gap the bug check found |

Fewer is better: a heading whose text is already short needs no card.

## Good and bad

Good: `risk` "No retry on a 429" — "A throttled source fails its entity at once. Guessed fine for a 15-minute schedule."
Bad: `core` "Loops over entities" — "This loop goes over each entity." It says what the code says.
