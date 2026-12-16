# The workflow in detail

The short version is in the [README](../README.md). This page holds the rest: a step from start to finish, the
files, the modes, what agent-turn checks and every page of the dashboard.

## One step, start to finish

This is mode `pair`, the default. `batch` and `loop` have fewer stops (see Modes below).

```
  PLAN          SPEC               BUILD                REVIEW              CLOSE
  a short   ->  the choices    ->  you design a     ->  small batches   ->  design archived,
  typed step    that touch         task, then say       with cards; you     journal line,
                several tasks      each move of it      say "commit"        step checked off
                                        |
                                        +-- a test fails -> session-debug
```

A step is `build` (the whole loop), `quick` (no design: a config line, a rename) or `spike`
(throwaway work that answers one question).

## The session files

Each session is a folder under `.claude/sessions/<name>/`:

| File | Holds |
|---|---|
| `Plan.md` | A short header (goal, repos, `**Mode:**`), then phases of short typed steps (`build`, `quick`, `spike`), with tasks under a bigger one (in `pair`, each says `(pair)` or `(agent)`), and markers: `[ ]` to do, `[~]` in focus (at most one), `[x]` done, `[-]` dropped. A step links its design with `design:`. Finished phases move to `PlanDone.md`. |
| `Requirements.md` | Optional: EARS acceptance criteria (`WHEN ... THE SYSTEM SHALL ...`, ids `R1.1`). Steps cite them with `covers: R1.1`. |
| `design/<topic>.md` | The feature design: how the feature works now, one file per topic. |
| `design/decisions.md` | Modes `batch` and `loop`: per phase, the choices you would notice, each with an example of both outcomes and the agent's pick. |
| `Implementation.md` | The SPEC of the step in focus (design answers, the `### Code` section with `pair` and `agent` items), a `Status:` line, and at REVIEW a short report with how to try it. Archived to `ImplementationDone.md` at CLOSE. |
| `Journal.md` | One line per step boundary, plus `decision` lines. Append-only. |
| `Session.md` | How the session runs: branch and review rules, open questions, notes. |
| `drafts/` | Anything longer than about 10 lines, with `[DECIDE]`/`[YOU]`/`[ASSUME]`/`[VERIFY]` markers you answer first. |
| `.state/` (in the sessions folder) | Runtime state, gitignored: `<session>/turn.json` (the last reported turn per conversation, from agent-turn), `<session>/read.json` (Review read ticks), `.dashboard.json`. |

Commit messages stay plain. The design record lives in `ImplementationDone.md`, not in commit bodies.

## Modes, one example each

`**Mode:** pair | batch | loop` in the `Plan.md` header sets who starts each change (no line means `pair`).
`batch` and `loop` never push, open an MR, deploy, switch branch or add steps. Full rules: [modes.md](../tools/agent-turn/topics/modes.md).

**pair** (default): you design the real logic, then say each move; the agent writes only that move and stops.

Before each `(pair)` task the agent shows you the code as it is now (a cognitune guide, or a short walk in chat), then asks
four things: how it should work, what can go wrong, what must never happen, and one test that would convince you. It asks
about the gaps instead of filling them, and gives its own view last. "draft 1.2" hands it the design of one task.

```
you>   parse_window: split the label on "+", first part is the cadence, second is delay hours, default 0
agent> [demo] P2/S1 build | PLAN ok > SPEC ok > BUILD*(move) > REVIEW > CLOSE
       [EXECUTOR] Wrote parse_window in src/windows.py (+14). It returns (cadence, delay_hours).
       Fact: "15min+" with an empty delay raises ValueError today.
       Next: say a move | explain | undo | options? | next item
```

**batch**: you say "go" once per phase, on a page with the choices you would notice. The agent builds the step's
tasks and commits each one. You review each finished step once, with a report and (if you want) a guide in cognitune.

```
you>   go
agent> [demo] P2/S1 build · batch | PLAN ok > SPEC ok > BUILD ok > REVIEW*(user_review) > CLOSE
       [EXECUTOR] Request 101 in a second now gets a 429. 3 tasks, 3 commits, 14 tests pass.
       Try it: npm start, then the loop in the report. Know this: counts are lost on restart.
       Next: approved | change <what> | show only 1.2
```

**loop**: for `/loop` runs with no one at the keyboard. No stops inside the plan.

```
you>   /loop build the plan
agent> [demo] P3/S1 build · loop | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE
       [EXECUTOR] P3/S1 closed (mode loop), committed a1b2c3d. Taking P3/S2.
       ...
       [EXECUTOR] Stopped: P3/S4 is a spike. 3 steps closed, all local commits, nothing pushed.
```

When a phase ends (`pair` and `batch`), the agent suggests a fresh chat for the next one and gives you the line to paste. The
files hold the plan, the decisions and the journal, so nothing is lost and the new chat does not re-read the old one.

## agent-turn keeps the agent in the flow

Skills are text, and an agent can forget text. agent-turn turns the flow into state. The agent reports
through three tools, and the answer tells it what the stage asks for next:

| Tool | The agent calls it | What comes back or happens |
|---|---|---|
| `update_plan` | when work starts, and at each stage change | the rules for this stage: what is required now, which events may follow |
| `note` | when it wrote code or a design | the cards, tied to their lines |
| `wrap_up` | before a reply that waits on you | a one-line recap and your next options, as buttons |

```
  skills  --update_plan, note, wrap_up-->  agent-turn  --turn.json, cards-->  session-ui
     ^                                         |
     +------ what this stage requires next ----+
```

What it does with that state:

- **Shows where you are, every turn:** `[demo] P2/S1 build | PLAN ok > SPEC ok > BUILD*(move) > REVIEW > CLOSE`.
- **Checks the files.** When the agent says BUILD and the files say SPEC, you see both.
- **Holds a source edit** in mode `pair` while the step has no answered design.
- **Refuses a commit at REVIEW** in mode `pair` while a staged file has no note.
- **Refuses a push or a pull request** that your last message did not ask for (setting `push.guard`).
- **Holds the first source edit** of a chat that never reported a plan, once.
- **Refuses to finish** a step with an open task, or to close one in `batch` before its review.
- **Says so** when a turn reported no plan.

In Claude Code it is a plugin: a status line, a pane beside the chat and an end-of-turn box. For
Codex and Copilot it is an MCP server with command hooks, which carry the notes rules and the edit hold.
Without either, the skills run the same script in the shell. All of them write the same state, so a session
started in one agent goes on in another. The holds fail open: on any doubt the call runs. More in
[its README](../skills/agent-turn/README.md).

The stage rules are one small script without state, [`workflow_next.py`](../tools/agent-turn/workflow_next.py):

```bash
python3 ~/.claude/tools/agent-turn/workflow_next.py '{"type": "build", "stage": "BUILD", "event": "move_done", "mode": "pair"}'
```

## session-ui: see the session

A local dashboard over the same files. Nothing leaves your machine. Try it with `session-ui --demo`.

**Now** answers "what is happening, and is it my turn?" While the agent works, it shows the task it is on.

![Now, while the agent works](../packages/session-ui/docs/working-dark.png)

**Cards** walk you through a change in the agent's order, each one beside the line it is about. "Open in
VS Code" goes to that line, also when it has moved since.

![The trail of cards beside the code](../packages/session-ui/docs/cards-light.png)

**Plan** is the whole feature as a table. Each step opens its work and its design section.

![Plan](../packages/session-ui/docs/plan-dark.png)

**Design** and **Implementation** show the documents whole, with the cards under the lines they explain.

| | |
|---|---|
| ![Design](../packages/session-ui/docs/design-light.png) | ![Implementation](../packages/session-ui/docs/implementation-dark.png) |

"Turn and cards" opens a side pane on any page. **Turn** has the step's progress, what to say next, its cards
one at a time (← →) and the files it touches. **Cards** lists every card as the agent posted it, with labels to filter.

| | |
|---|---|
| ![The side pane's Turn tab](../packages/session-ui/docs/pane-light.png) | ![The side pane's Cards tab](../packages/session-ui/docs/pane-cards-dark.png) |

**Requirements** shows which steps cover each criterion. **Checks** lists what drifted, with a prompt that fixes it.

| | |
|---|---|
| ![Requirements](../packages/session-ui/docs/requirements-light.png) | ![Checks](../packages/session-ui/docs/alignment-dark.png) |

**Turns** answers three questions: what the agent needs from you, what it did, and what changed and why. **Cards** has every note the agent left, beside the code it explains. Every tab has an Alt shortcut (`Alt P` is Plan, `Alt N C` is Now's cards). **Journal** is the history. Ctrl/Cmd+K searches every session.

| | |
|---|---|
| ![Turns](../packages/session-ui/docs/turn-light.png) | ![Cards](../packages/session-ui/docs/cards-page-dark.png) |
| ![Journal](../packages/session-ui/docs/journal-dark.png) | ![Search](../packages/session-ui/docs/palette-light.png) |

```bash
session-ui --root <workspace> --session <name>          # http://localhost:8765
session-ui --demo                                       # two made-up sessions in a temp folder
session-ui check --root <workspace> --session <name>    # requirement coverage, exit 1 on gaps
session-ui check --drift [--strict] --root <workspace> --session <name>   # plan/journal shape drift
```

Without `--root` it uses the current folder or the nearest parent with `.claude/sessions/`. `/session-ui`
starts it from the chat. You can answer draft questions and leave a `[COMMENT: ...]` on selected text; the
agent reads it from the journal. The dashboard writes only those lines and moves to the archive. It
binds to localhost, checks Host and Origin, and refuses symlinks and paths outside the session.
