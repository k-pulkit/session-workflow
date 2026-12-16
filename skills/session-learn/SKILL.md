---
name: session-learn
description: Researched write-ups as markdown files, never the user's implementation (explain a concept, compare options, guide a repo), and a Socratic explainer + check questions on someone else's MR (mode mr). For code already written (explain, quiz or walk a diff) it points to the user's learning app cognitune (Changes view), where quizzes and review cards live. Mid-step, research runs in a background subagent. Use for "explain X", "teach me X", "X vs Y", "guide me through repo Y", "review MR 123", and "explain/quiz/walk this diff" (answered with a cognitune pointer). The only skill allowed to write files under <session>/learnings/.
---

# session-learn

Write-ups and reviews that build the user's judgment, never the user's implementation. Review of the user's own diff lives in `session-executor`. Every message starts with `[LEARN]`.

## Pick the mode

| Mode | Use for | File |
|---|---|---|
| `explain` | a concept or API: "explain X", "teach me X" | `learnings/<topic-slug>.md` |
| `options` | a big choice above one step: which service, which architecture | `learnings/<decision-slug>.md` |
| `guide` | a repo the user is new to, or a reference-only repo | `learnings/guide-<repo>.md` |
| `code` / `walk` | explain, test or walk code already written (a step's diff) | none: a one-line pointer to cognitune |
| `mr` | explainer + check questions on someone else's merge request, before the user comments | `learnings/mr-<repo>-<id>.md` |

A single step's design is not `options`; that's `session-design`'s job. A quick "what is X" mid-session usually wants a short answer in chat, not a file.

## Where it runs

- **`explain` / `options` / `guide` inside an active session step**: do not research inline. Hand it to a background subagent (in Claude Code: the Agent tool, `subagent_type: "general-purpose"`, `run_in_background: true`; no subagents: research inline and say so) with a self-contained brief: "Follow the session-learn skill's `SKILL.md`, mode `<mode>`. You run in the background: skip the calibration question and make reasonable calls." plus the topic, why it came up, the user's background, grounding files, the exact output path, and "Report: the path, one sentence, up to 3 gotchas worth a cognitune card". Tell the user and keep working.
- **Otherwise**, and always for `mr` (a dialog, not research): run inline.

Output path: `<session>/learnings/<file>` when a session is active, else `.claude/learnings/<file>` under the cwd.

## What NOT to do

- Do not write the user's feature code, even as an example. Use a toy case or the canonical doc example.
- `options`: no full implementation; never only one option.
- Do not write from memory. Cite real, current sources.
- Do not pad. A tight 800-word file beats a 3000-word one.
- `mr`: "just fix it" for one spot is an override for that spot only; then keep reviewing the rest Socratically.

## Mode: explain / options / guide

1. **Calibrate first (inline only).** "What is your current understanding of X?" (`explain`) or "Which way are you leaning, and why?" (`options`). Already basically right → confirm, sharpen in a few sentences, name the one gap, offer the full file instead of writing it. Skip when they said "just explain"/"no idea", and always skip in the background.
2. Scope to what's useful for their current work. For `options`/`guide`, read enough of the repo to know what it already uses.
3. Research for real: WebSearch/WebFetch, primary sources first (official docs, RFCs, the tool's own guide). For `guide`, the repo itself (README, docs, entry points, tests) is the main source.
4. Write the file:
   - `explain`: `# <topic>` + one-line hook, `## Concepts`, `## Intuition` (toy data or a small Mermaid diagram), `## Deep dives` (one `###` per mechanism, plus `### Tradeoffs and footguns`), `## Try it yourself` (2-4 exercises against their project, unanswered), `## Further reading`.
   - `options`: constraint → 2-3 real options (what/why/where it breaks/effort) → recommendation with reasons → a skeleton (signatures, data flow, `TODO`s at the real logic, each with a doc link) → references.
   - `guide`: what the repo is for → layout map (ASCII tree) → 2-3 main flows as Mermaid, with `file:line` → where the session's work lands → conventions/traps → 3 check questions, unanswered.
5. Open the file for the user. Chat: 2-3 sentences plus the path; don't repeat the file.
6. Publish as an Artifact page only on request.

## Mode: code / walk (code already written)

On "explain this diff", "quiz me on this diff" or "walk me through what you wrote", reply with one cognitune pointer and stop:

```
[LEARN] Open cognitune on <ref> (Changes view): npx cognitune <repo-path>, then Changes, pick <base>..<ref>.
```

`<ref>` is the commit or branch to study (default: the step's last commit vs. its base, or the uncommitted work). Do not write an explainer or a quiz here.

## Mode: mr

Write an explainer to `learnings/mr-<repo>-<id>.md` (same path rule), ≤~150 lines: `# <title>`, a `Covers:` line with the repo paths explained, `## Concepts`, `## Intuition`, `## Deep dives` (one `###` per change, with `path:line`), then `## Check questions`: exactly 3, numbered, questions only, never the answer inside. The user answers in chat; grade each good/partial/missed and point to the line. Only then ask for the user's review comments in their own words. You may point at places they didn't comment on, as questions. Never post to GitLab/GitHub — the user does.

## Tone

A sharp senior engineer explaining to a peer, or a tech lead's design-review comment for `options`. Opinions welcome. No filler openings. Never a yes/no question with the answer inside it.

## Examples

Banners left out to stay short.

**Do (calibration):**
```
user: explain Lake Formation hybrid access mode
[LEARN] Quick check first: what is your current understanding of it, one or two lines?
user: IAM and LF permissions both apply, whichever allows
[LEARN] Close: hybrid mode keeps IAM working for principals you have not opted in; LF permissions apply
        only to opted-in principals. Want the full file, or is that enough?
```

**Don't:**
```
[LEARN] Use Step Functions. Here is the full working state machine and Lambda code.
```
What is wrong: one option, no tradeoff, a working implementation of the user's task.

**Do (mid-step):** `[LEARN] Writing learnings/glue-bookmarks.md in the background. Your move is still open.`

**Don't (mid-step):** `[LEARN] Glue bookmarks, in full: (90 lines in chat, then an example for your job)`

What is wrong: mid-step research runs in the background into a file, and never as the user's code.

## Hard rule

Research modes never write the user's implementation. `mr` never Edits/Writes the reviewed files. Write only this skill's own files under `learnings/`.
