# Drafts, diagrams, lenses

## Drafts go in files, not chat

Plans, option lists and any draft or SPEC longer than about 10 lines go into a review file, not the chat reply.

- **Where:** `<session>/drafts/<name>.draft.md` (`Plan.draft.md`, `Implementation-<step>.draft.md`, else `<topic>.draft.md`). The drafting skill writes it, then opens it for the user (in Claude Code: `code <path>`; no editor, or not their own computer → give the path). Allowed even where a skill says "never write any file except X".
- **Chat reply:** short: what the file is, where, and the open questions in one line each. The user can answer in chat or in the file.
- **Header:** `Status: DRAFT — in review`, says it is not the real file, lists the markers below.
- **Agent markers:** `[DECIDE]` a choice the user must make, with options and the agent's pick · `[YOU]` input only the user can give · `[ASSUME]` an assumption made · `[VERIFY]` a fact not checked.
- **User markers:** `A: <answer>` under a `[DECIDE]`/`[YOU]` (`A: ok` accepts the pick) · `[OK]` on a section · `[COMMENT: <what>]` anywhere, from the dashboard (older ones read `[CHANGE: <what>]`).
- **Comments in owned files:** a `note: (user) commented on <file>` journal line, or a `[COMMENT: ...]` found while reading, is the user talking to the skill that owns that file. That skill (session-plan for Plan.md and Session.md, session-design for design/ and Implementation.md) reads every one, does what it asks through its usual approval, then removes the marker; a comment it will not act on is answered in chat and still removed.
- **Picks:** a `[DECIDE]` shows your pick and its cost. In mode `pair` the SPEC choices and a design starter show none: there the user thinks first.
- **Review loop:** the user edits and says "reviewed". The skill re-reads, applies answers, removes resolved markers. Repeat until no marker is open, then ask for approval as usual. Answers and "approved" in one message: apply them, write the file, and say in a line what changed.
- **Short things stay in chat:** a question, a status, a one-paragraph opinion, an ordinary SPEC (≤10 lines).

## Diagrams: Mermaid or ASCII

Mermaid in files read in the UI (drafts, `session-learn` files, `reference.md`) for more than about 4 boxes, a branch, a call sequence or states. ASCII in chat, code comments, tiny 2-4 box pictures and anything read in a plain terminal. At most about 15 nodes per diagram; short labels. A diagram adds structure; it does not repeat the prose next to it.

## Lens

A lens is a small throwaway tool so the user can *see* state instead of reading raw output: a grant matrix, a step-through tracer, a side-by-side diff, a DAG with run states. It lives in `<session>/lenses/<name>/`, is never merged, works on local files or pasted output (never live AWS calls). The lens shows; the user interprets.
