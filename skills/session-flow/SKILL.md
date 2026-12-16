---
name: session-flow
description: "Re-anchors the main agent on the session workflow. Default mode is read-only — re-derives the current stage of the active session from Plan.md, Journal.md, git status and the rules `update_plan` returns, prints the progress banner, lists any drift (edits with no SPEC, a missed journal line, shape issues from `session-ui check --drift`), and names the next move and the skill that owns it. Also: help mode (which skill fits a situation, where a fact goes, read-only), tidy mode (background, archive-only cleanup of one session folder, after a zip snapshot), align mode (one reviewed run that brings an old or messy session folder to the current shape: Design.md renamed, markers, slim, tidy), and starts the local /session-ui dashboard. Use for \"/session-flow\", \"where are we\", \"back to the process\", \"/session-help\", \"which skill should I use\", \"where does this go\", \"/session-tidy\", \"tidy the session\", \"/session-align\", \"align the session\", \"migrate this session\", \"/session-ui\", \"open the UI\"."
---

# session-flow

The reset button, the skill picker, the folder tidy-up, the alignment run and the UI launcher. None of them moves a step's stage. Rules it checks against are in session-core. Every message starts with `[FLOW]` (`help` mode may run with no session, so no banner).

## Hard rule

**Read-only in `flow` and `help` modes.** Never Edit or Write anything there, and never invoke another skill on your own: name the next move, the user starts it. `tidy` mode writes only archive moves, its `MANIFEST.md`, its draft and one Journal `note`, after explicit approval and a zip snapshot; it never edits an owned file. `align` mode writes only its draft; after the user approves it, it renames an old `Design.md`/`DesignDone.md` pair (content unchanged; the one owned-file move it makes) and runs the approved hand-offs (the one case where this skill starts another skill), each with its own review. `ui` mode starts a process and writes nothing.

## Mode: flow (default, `/session-flow`)

1. **Resolve the session** (topic `resolve`). Use a name the user passed (`/session-flow landing-pipeline`).
2. **Read the state**, cheaply:
   ```bash
   S=.claude/sessions/<name>
   grep -nE '^\*\*(Repos|Mode|Pace|Guides)|^## |^ *- \[( |~|x|-)\]' $S/Plan.md
   grep -E '^## |^Repo:|^Status:' $S/Implementation.md 2>/dev/null || grep -E '^## |^Repo:|^Status:' $S/Design.md   # old name
   tail -n 6 $S/Journal.md
   ls $S/drafts 2>/dev/null
   git -C <each target repo> status --short; git -C <each target repo> diff --stat
   git -C <each target repo> log -1 --format='%h %cs %s'   # compare with the last journal line's date
   session-ui check --drift --root <root> --session <name>   # mechanical drift; exit 1 = found
   [ -f $S/Requirements.md ] && session-ui check --root <root> --session <name>   # uncovered / unknown ids
   curl -s "localhost:8765/api/alignment?s=<name>" 2>/dev/null   # if the dashboard runs: same checks + shape checks, each with owner and fix prompt
   ```
   If `command -v session-ui` finds nothing, do the journal/plan checks by eye and say so under drift.
3. **Derive the stage.** Pass the mode to every `workflow_next.py` call (an old Pace line: `full`, `light` → `pair`, `loop` → `loop`); a stop it waives is not drift. For a `build` step, trust `Implementation.md`'s `Status:` line over diffs. Fall back to the table when `Implementation.md` is empty or stale (its step is already `[x]`: a missed `CLOSE` reset, which is drift), and always for `quick`/`spike`.

   A step with tasks: the place in it is the task marked `[~]`, else the first open one ("P1/S2, task 3 of 4, review next").

   | Evidence | Stage |
   |---|---|
   | Plan.md has no steps | `PLAN*(approve)` |
   | No `[~]` step | `PLAN ok > pick a step` |
   | `[~]` `build` step, `Implementation.md` empty | `SPEC*` (questions asked, not yet answered) |
   | `[~]` `quick`/`spike` step, no `code`/`spike` line yet | `BUILD*` |
   | Uncommitted diff, no `code`/`spike` line, `Implementation.md` empty or ambiguous | `BUILD*` or `REVIEW*` — ask the user if unclear; don't guess |
   | `code`/`spike` line exists, step still `[~]` | `CLOSE*(check-off)` |
   | `code`/`spike` line exists, step `[x]` | `CLOSE ok` |

   Confirm a guess by calling `workflow_next.py` with the guessed `(type, stage)` and `event: "enter"`, and show its `required_now`, never a list from memory.
4. **Check for drift.** Report each true item, with evidence.
   - **From the tools**: every issue line `check --drift` prints (with its `file:line`), each uncovered or unknown requirement id, and each Alignment issue if the dashboard runs. Report them as the tool words them; never measure sizes yourself. Legacy journal lines (`info:`): mention once, never as drift, never ask to rewrite them.
   - **By judgement** (no tool checks these): source changes in a target repo with no SPEC for the step (and it's not `quick`); a step closed with a `note` line instead of a `code` line; a `code` line with no repo name or test result; a trailing counter (e.g. `[2/3]`) on a new journal line; a target-repo commit 2 or more days newer than the last journal line; a ticked task with no commit; in `batch` or `loop`, a closed step with no `### Report`, or a phase with no section in `design/decisions.md`; a `[x]` step in `PlanDone.md` with no `code` line; a `[~]` `build` step with no `Implementation.md` entry while its SPEC is no longer open in this chat; a stale `Implementation.md`; a finished phase still in `Plan.md` (when the dashboard is not running); any file or entry whose shape doesn't match what its owning skill documents: name it and point at `tidy` mode.
   No drift → say so.
5. **Report**, nothing more:
   ```
   [<session>] P2/S1 build | PLAN ok > SPEC ok > BUILD*(?) > REVIEW > CLOSE
   [FLOW] Step: Phase 2 / Step 1 [build]: per-entity JDBC extract (payments-pipeline)
   [FLOW] Drift: <items, or "No drift found.">
   [FLOW] Open: <drafts with unanswered markers — or "nothing">
   [FLOW] Next: <the one move> — <owning skill>.
   [FLOW] Rules in force: no writes without approval · user produces every stop · one step at a time.
   ```
6. Ask the user (a picker if your agent has one) whether to continue with the named skill, fix the drift first, or stop. Do nothing until answered.

### Fixing drift

Name the owning skill for each fix; never fix it yourself. For tool-found issues, Alignment (or `/api/alignment`) gives the owner and a ready-to-paste prompt. For the rest:
- Missing journal line (also: target-repo commits newer than the journal) → the boundary's owner appends it, after the user confirms the text.
- Unapproved source edits → show `git diff --stat`; the user picks keep-and-retro-approve or revert.
- A bad journal line → leave it (append-only); the owning skill appends a correct line if one is missing.
- A filled `Implementation.md` with no `Status:` → `session-design` if the step is live, else tidy mode archives it.
- Plan markers, types or shape → `session-plan` (more than one `[~]`: after the user names the real one; shape: "slim the plan").
- Drafts with open markers → the `/session-ui` deep link.

## Mode: help (`/session-help`)

1. **Suggest first** when there's anything to go on (text after `/session-help`, recent messages, the step in focus): 1-2 suggestions, one line each: the skill, why it fits, the exact words to say. A question about where a step stands goes to `flow` mode.
2. **Then the table below.** With `/session-help all`, also print "Called for you". Bare `/session-help` → table plus "Tell me what you want to do and I'll pick."
3. Keep it to the tables and ≤3 lines of your own (plus `http://localhost:8765/#help` if `/session-ui` runs). Don't restate the rules; point to session-core or a topic.

| Skill | Use when | Say |
|---|---|---|
| `session-plan` | Start/resume a feature; make or change phases, steps and tasks; slim a plan that grew too long; change the session mode; check a step off or drop it. | "start a session for X", "plan this", "slim the plan", "mode batch", "check off step 3", "drop step 4" |
| `session-design` | Write the feature design or the design of the step you picked, from a starter you fill in. | "design step 3", "write the design", "the design is wrong" |
| `session-executor` | Build a designed step; review your own diff. | "go", "build step 3", "review my code" |
| `session-debug` | Something failed and you want to find the cause. | "help me debug this" |
| `session-learn` | Understand a concept, compare options, get a repo guide, review an MR; for practice on written code it points you to cognitune. | "teach me X", "X vs Y", "review MR 123" |
| `/session-flow` | Lost track, or the agent drifted. | "where are we" |
| `/session-ui` | Dashboard; answer draft markers in the browser. | "open the UI" |
| `/session-tidy` | Session folder is messy: stray, orphan or leftover files. | "tidy the session" |
| `/session-align` | An old or messy session: bring the whole folder to the current shape (step-file names, plan, design/, Session.md, loose files). | "align the session" |
| `/session-help` | This table, and a pick for your situation. | "/session-help I want to ..." |

**Where does it go?** Answer from topic `files` (which file, and which skill writes it); a dated choice is a `decision` journal line.

**Called for you:**

| What runs | Started by | When |
|---|---|---|
| `session-debug` | session-executor | a test fails on a `build` step |
| Mark in focus / re-plan / check-off (`session-plan`) | session-design, session-executor | a step starts / a spike finished / a step closes, on your yes |
| Journal lines | plan, step, debug, tidy | every boundary (plan approved, step closed, a debug resolved outside a step, a tidy applied) |
| "Want a lens for this?" | step, debug | hard-to-read output |

## Mode: tidy (`/session-tidy`)

Load topic `tidy` (`update_plan` with `help: "tidy"`, or `<agent-turn>/topics/tidy.md`) and follow it. Two passes: a survey that proposes, then an apply of only what the user approved. Never delete: files move to `archive/`, after a zip snapshot. `Journal.md` and owned files are never edited.

## Mode: align (`/session-align`)

Load topic `align` and follow it. It drafts the hand-offs that bring an old folder to the current shape, in this order: rename an old `Design.md` pair, markers and types, slim the plan, offer tasks, tidy. Each one the user approves runs with its own review. **Offer tasks** only for open steps that are big enough to need them; closed steps are never changed.

## Mode: ui (`/session-ui`)

1. Root = the workspace that holds `.claude/sessions/`: the cwd, or the nearest parent with one (topic `resolve`). With no `--root`, `session-ui` finds it the same way.
2. `curl -s -o /dev/null -w '%{http_code}' localhost:8765/api/config` → `200` means already running, skip to 4.
3. Start it as a background process (in Claude Code: Bash, `run_in_background: true`): `session-ui --root <root> --port 8765 --session <session> --no-open` (`--session`: the asked-for or active session, omit if unknown; `--port 8766` if 8765 is taken). Only if `command -v session-ui` finds nothing: `python3 ~/.claude/tools/session-ui/session_ui.py --root <root> --port 8765 --session <session>`.
4. Give the link: `http://localhost:8765`, plus a deep link when a file is in focus: `http://localhost:8765/#s=<session>&p=<path>` (URL-encode both). Help page: `http://localhost:8765/#help`.
5. WSL browser can't load it → VS Code port forwarding (Ports panel → forward 8765), or `--host 0.0.0.0` on a trusted network only.

The dashboard writes only draft `A:` lines, `[COMMENT: ...]` comments (older ones `[CHANGE: ...]`) and archive-only moves. Comments can sit in owned files too (Plan.md, Session.md, Implementation.md, design/); each such one adds a `note: (user) commented on <file>` journal line. "Send to agent" lists new comments in `drafts/.pending-review.md`, so on "reviewed" read that file first, and hand each owned-file comment to the skill that owns the file. A marker answered there still goes through the drafting skill's review loop. What it shows: its help page.

### Turn panel (the agent-turn mod)

`skills/agent-turn/` (installed as `agent-turn@skills-dir`) draws the banner, a Session pane, an end-of-turn box and warn-only toasts from the agent's `update_plan` / `wrap_up` calls and the same files; a chip (`files say P1/S5`) marks where the two differ. It does not replace this skill's drift check. `/agent-turn status | use <name> | off | on`; details in its README.

## Examples

Banners left out to stay short.

**Do (drift found):**
```
[landing-pipeline] P2/S1 build | PLAN ok > SPEC ok > BUILD*(?) > REVIEW > CLOSE
[FLOW] Step: Phase 2 / Step 1 [build]: per-entity JDBC extract (payments-pipeline)
[FLOW] Drift: glue/extract.py has 48 changed lines including extract_and_load() (a `pair` item), and no
       moves in chat. Looks like the agent wrote it.
[FLOW] The owner is session-executor.
Next: keep it as agent-built | revert it and pair
```
**Don't:**
```
[landing-pipeline] P2/S2 build | PLAN ok > SPEC ok > BUILD > REVIEW*(batch_ready) > CLOSE
[FLOW] You're at REVIEW on step 2. Say "commit" when ready.
```
What is wrong: the banner came from memory. The files say Step 1, BUILD. Read them first.
