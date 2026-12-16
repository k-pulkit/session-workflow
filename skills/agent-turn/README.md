# agent-turn

A Claude Code mod (a plugin of function hooks) that shows where the session
workflow stands, beside the chat, every turn. The agent says what it is doing
through two tools the mod registers, `update_plan` and `wrap_up`; the mod
shows what it said, with the session files (`Plan.md`, `Implementation.md`)
as the second source. It was named session-turn before 2026-12-09, when it
guessed the state from files and tool calls alone.

## The two tools

| Tool | Arguments | When the agent calls it |
| --- | --- | --- |
| `update_plan` | `items[]`, `now`, `done[]`, `advance`, `done_all`, `step` (`P2/S3`), `stage`, `event`, `session?` | when work starts (items, step, stage) and when an item finishes (`advance: true`) |
| `wrap_up` | `recap`, `next[]`, `tests?`, `session?` | before a reply that waits on the user |

Each handler runs `python3 tools/agent-turn/agent_turn.py plan|wrap ...` (found
at `../../tools/agent-turn/` from this folder, else `~/.claude/tools/agent-turn/`)
in the project root, with `--conversation <the chat id>` and `--session`: the
call's `session`, else the session the mod shows. So the rules and the
`<sessions>/.state/<session>/turn.json` write are the same code every other agent uses. The mod
then reads `turn.json` once, keeps the state in `$.state` for this conversation
(a reload brings it back) and redraws. A non-zero exit is the tool's error text
(for example the candidates when no single session is found); nothing is drawn
and the agent goes on. A subagent's call is refused. A shell call of
`agent_turn.py` (the fallback in the skill text) is read from its first output
line, `agent-turn <absolute session path>`, then `turn.json`.

The pane shows the task list with ticks (`This turn 1/3`), the wrap-up recap
and test text, and the Next buttons. When the next turn starts, the list is
dimmed as `Previous turn` until that turn's first `update_plan`. When the
agent's `step` or `stage` differs from Plan.md's `[~]` step or the
`Implementation.md` status, the banner shows the agent's value and a chip:
`[demo] P2/S1 BUILD | files say P1/S5`.

## What it shows

| Piece | Where | Content |
| --- | --- | --- |
| Status line | under the prompt | the progress banner from AGENTS.md: `[demo] P2/S1 build · light \| PLAN ok > SPEC ok > BUILD*(hole_filled) > REVIEW > CLOSE` |
| Session pane | beside the chat (terminal fullscreen, Desktop, VS Code) | drawn as a panel, top to bottom: a header (the session name in bold, a pace chip — `full` accent, `light` success, `loop` warning — and the step repo's `repo@branch` dim; an `OFF-FLOW` warning chip with its text while the model's last reply banner says OFF-FLOW); the stage stepper `✓ SPEC ─ ● BUILD ─ ○ REVIEW ─ ○ CLOSE · hole_filled` (done in the success color, current in the accent, not started and skipped (`–`) dim, then what the current stage waits on; with no step in focus, the banner); a rounded step card (`P2/S1` and the step type, the title, its `design:` link dim, `Status`, the Code-section note in the warning color, the checklist with a bar `████░░░░ 3/6`, each item `✓` success or `○` dim, its path in the default color and its note dim); the evidence (`7 files +312 −88` with the plus in success and the minus in error, the last commit sha and age dim, the last test `✓ vitest pass` in success or `✗ pytest FAIL` in error with its summary and age); `Next` with the required item and the Next buttons (the first primary); the current phase with a bar, its open steps (`●` focus, `○` to do) and the done and dropped steps folded into one dim count; the last owned hole (dim, the warning color past 14 days) and an `Open in dashboard` link (`<address>/s/<session>/now`, shown only while `.claude/sessions/.state/.dashboard.json` names a running dashboard; otherwise a hint with the command that starts one); and the model's own to-dos with a bar (from its `TodoWrite` / `TaskCreate` / `TaskUpdate` calls). Colors are theme color names (`success`, `error`, `warning`, `suggestion`), so they follow any light or dark theme; bars sit on the monospaced face. A session picker (a button per session with its repo, progress and last change, `●` on the one shown) is open when no session is chosen, else behind "Switch session". Every line is cut to the pane's width (`bodyColumns`); under 40 columns the pane drops the card, bars and chips and draws plain rows (`P2/S1 build  SPEC ✓  BUILD ●  REVIEW ○  CLOSE ○`, `[x]`/`[ ]` items). Inline (above the prompt) it draws no blank rows between sections. A Desktop widget shows 3 plain rows: the banner, the step, and the checklist count or the to-do in progress. |
| Step checklist | pane (under the focus step), end-of-turn box (`Checklist 3/6`), `/agent-turn status`, the model context's `Open:` line | the in-focus `Implementation.md` entry's `### Code` items: each bullet whose first backticked text is a path (`path`, `path:line`, `path::symbol`) and the one `Tests:` line. Paths are compared repo-relative: an item written as an absolute path or from the workspace root (`<repo>/src/a.ts`) is cut to that, and a changed file at the repo top (`package.json`) never ticks a nested item of the same name. A file item ticks when the step repo (the entry's `Repo:` line under the workspace, else Plan.md's first repo, else the project root) shows the path in `git diff --no-renames HEAD` (a rename counts as both paths), in its untracked files, or in a commit on HEAD since the step started (one minute after the newest `code`/`spike`/`plan` line of `Journal.md`). The tests item ticks when this conversation's last test run passed after that start; the run is kept in the mod's state, so a reload keeps it. |
| Next buttons | end-of-turn box and pane (not the Desktop widget), with or without a session | `wrap_up`'s `next` options when it was called this turn, else the options of the reply's last line `Next: a \| b \| c` (at most 5, each cut to 60 characters), else the next events `workflow_next.py` allows, in the words the user types (`go`, `filled`, `fill it`, `show the batch`, `commit`, `skip review`...). A press fills the prompt box (`$.prompt.fill`); nothing is sent. A reply's options make a box even on a turn that changed nothing, and are dropped when the next turn starts. In `claude -p` the reply's options join the one-line note as `Options: a · b`. |
| Band above the prompt | where no pane is drawn | one line: banner and to-do progress |
| End-of-turn box | a placed row under the answer | a compact card in the pane's colors: the banner, files changed this turn, tests run (pass in success, FAIL in error), the subagents' line, the checklist with a bar, and the next required item, then the Next buttons. Under 40 columns, plain lines with no border or bar. In `claude -p` (no surface) the same lines come as one `turn.complete` note joined by ` \| `. Skipped on turns outside a session that changed nothing. A turn that ends with no answer (aborted, error or refusal) still refreshes and draws a small box: `Interrupted`, the files changed so far, no buttons; the mod then runs `agent_turn.py interrupt` for this conversation's session. |
| Model context | the conversation's first message (`prompt.context`) | a `sessionState` block of 3-4 lines, under 400 characters: the banner, the step in focus with its `design:` link, and the next required item. The engine asks for it once per conversation and again after a compaction or `/clear`, and sends it once: no extra request, no change to the system prompt. Nothing when the mod is off or no session resolves. The banner is never cut, so the stage stays readable. `prompt.context` names no agent, so a subagent's conversation gets the same read-only block; it only repeats what AGENTS.md and the session files say. |
| Pair-mode edit hold | the edit's result | in mode `pair`, the main agent's source edit while the in-focus build step is still at SPEC (no `Implementation.md` entry, or a `SPEC ...` status that is not "answered"; never in a turn whose prompt was just "go") is refused with a reason the model reads. Subagents and session files are not held. Codex and Copilot get the same through `hook.py pre`. |
| Toasts | top right | warn-only: a source edit while the step's `### Code` section is missing (mode `pair`). Subagent tool calls never count toward the to-dos or the box's own Changed and Tests lines; their edits and test runs are counted apart, as the box line `by subagents: 3 files, npm test 5 passed`, and a passing run ticks the checklist's tests item. |
| Note reminder | the model only (`tool.call` context) | after the main agent's successful edit of a file inside the step repo (not a lock, built or `.claude/` file) on a build step at BUILD or REVIEW in mode `pair` (notes required, step not waived): `agent-turn: no note on <path> yet. Call the note tool on it (why, risks, guesses) before you move on.` Once per file per turn; none when the notes file or a stored note this turn (the `noted:` line of the tool or shell `note`) names the file, compared repo-relative. |
| Commit refusal | the model only (`tool.call` deny) | the main agent's whole-index `git commit` at REVIEW on a build step in mode `pair`, in the folder a `cd` or `-C` names, else the step repo: a staged file (`git diff --cached --numstat`) with 5+ changed lines, not a lock, built or `.claude/` file, and no note refuses the call: `agent-turn: these staged files have no note: a, b. ...`. Fails open on any error, a partial commit (pathspec, `--only`), `--dry-run`, `--help` or an unclear folder; heredoc and quoted text are not read as commands; `waived` or `notes.required: false` turn it off. |
| Push hold | the model only (`tool.call` deny) | `git push`, `gh pr create` and the like are refused unless the user's last message asked for one; a background notice in between does not count as a message, and a "yes" after a held push does. `push.guard: false` turns it off. `hook.py` does the same in Codex and Copilot. |
| First-edit hold | the model only (`tool.call` deny) | the first source edit of a conversation that never called `update_plan`, on a step in focus, is refused once with how to get the instructions; the next one goes through. |
| Instructions | `update_plan`'s answer | the stage's topic (`tools/agent-turn/topics/*.md`) the first time a conversation reaches it; `help: "<topic>"` gives any topic. |
| Last-turn warning | the model only (`prompt.submit` context) | the end-of-turn "no plan" or "left no notes" warning (the latter only for files no note covers, never on a waived step) goes once with the next prompt (`agent-turn: the last turn reported no plan. ...`), then is cleared. |

The sessions folder is `<root>/.claude/sessions/`, where `<root>` is the
session's project root (`$.session.root()`: where Claude Code started, or
where `/cd` or a worktree move took it; a shell `cd` in a Bash command does
not move it, so a reload after the model cd'd into `packages/x` still looks
in the right place). It is re-read on every refresh. When the root has no
`.claude/sessions/`, the mod walks up the parent folders (stopping before
`$HOME` and `/`) to the nearest one that has: a multi-repo workspace. There
the candidates are only the sessions whose `Plan.md` `**Repos:**` /
`**Repo:**` line (or the bullets right under it) names this repo's path from
the workspace, as a whole path (`frameworks/acme-frameworks`, not
`frameworks/acme-frameworks-x` or `frameworks/acme-frameworks/packages/a`);
the repo is the git top folder of the root. A folder named after the branch,
a pick and a followed session count even if their `Plan.md` names no repo.
The step's repo (`Repo:` in `Implementation.md`) is then read from the
workspace. With no sessions folder in the root or above, the mod stays quiet.

The session is chosen per conversation, in this order:

1. The one picked in this conversation: `/agent-turn use <name or number>`,
   or a press in the Session pane's picker.
2. The session of the main agent's last `update_plan` / `wrap_up` call (or
   shell `agent_turn.py` call). Reading or editing a file in a session's
   folder never changes the shown session. The name is taken whole, so
   `feature/rate-limit` is never cut to `feature`.
3. In a git repo, the folder named after the branch (nested names such as
   `feature/x` work).
4. The only folder there is (in a workspace above the repo: the only session
   that names the repo, even when a branch is checked out).

With several folders and none of these, nothing is guessed: the status line
says `N sessions here — pick one: /agent-turn use, or the Session pane`
(in a workspace above the repo: `N sessions here target <repo> — ...`)
(in a git repo with no folder for the branch:
`no session for branch <b> — /agent-turn use <name>`). Picks live in the
conversation's state, not per cwd: in a multi-repo workspace every
conversation shares the cwd, and a per-cwd pin or a "newest `[~]`" guess
showed another tab's session. A pick to a folder that is gone is cleared
with one toast. The branch is re-read on every refresh. `Plan.md`, `Implementation.md` (or the old `Design.md`) and the sessions folder
are polled every 3 seconds (the mod API has no file watcher) and re-read at
every turn end. The stage comes from
`Implementation.md`'s `Status:` line, the required item from `workflow_next.py`
(found at `../../tools/agent-turn/` from this folder, so it works both in the
repo and installed in `~/.claude`).

## Commands

```
/agent-turn            same as status
/agent-turn status     print the banner, phase and to-dos
/agent-turn use        list the sessions (repo, progress, last change) and open the picker
/agent-turn list | ls  the same numbered list and picker
/agent-turn use <name|n> show that session in this conversation; a partial name
                         picks the one session it fits, or lists all it fits
/agent-turn use none   clear the pick
/agent-turn cd <path>  follow the sessions folder at or above <path> (relative to
                         the project root, absolute, or ~/...); a session folder
                         is picked too. `/agent-turn cd` alone goes back
/agent-turn pane       open the pane
/agent-turn off | on   stop or restart everything the mod shows
```

A command's printed text enters the conversation like any slash command's
output. The only other text that reaches the model is the `sessionState`
context block (see the table above).

## Loading

`scripts/install.py` copies `skills/session-*` and `skills/agent-turn` into `~/.claude/skills/`
(and `tools/agent-turn` into `~/.claude/tools/`), and
Claude Code loads a folder there that holds `.claude-plugin/plugin.json` as a
plugin (`agent-turn@skills-dir`) in every new session, watched for edits.
For a try without installing: `claude --plugin-dir skills/agent-turn`.
See `SPIKE.md` for what was tested. An older install keeps
`~/.claude/skills/session-turn/` (the installer deletes nothing and says so):
disable it with `/plugin` so only agent-turn draws the pane.

### Codex and Copilot CLI

The plugin is Claude Code's only. For Codex and GitHub Copilot CLI, `install.py --targets codex,copilot`
registers `tools/agent-turn/hook.py` (installed once, in `~/.claude/tools/agent-turn/` or, with no Claude Code install, `~/.agents/tools/agent-turn/`)
as command hooks with the same three notes rules and texts: a "no note on <file> yet" reminder after
an edit (BUILD, REVIEW), a denied `git commit` at REVIEW while staged files have no note, and a
warning carried from a turn's end to the next prompt (`<sessions>/.state/<session>/carry.txt`).
Codex gets `~/.codex/hooks.json` and asks you to trust the hooks once in `/hooks`; Copilot gets
`~/.copilot/hooks/agent-turn.json`. The hook fails open (no output, exit 0, and `|| true` on the
command) on any doubt. The input shapes were taken from the docs, not from a real run: with
`AGENT_TURN_HOOK_LOG=1` the hook appends each input's shape (mode, tool name, key names, no values)
to `<sessions>/.state/hook-inputs.log`, which is the way to check the first real run.

## Compared with Desktop's ccd_turn

| | ccd_turn (`update_plan`, `wrap_up`) | agent-turn |
| --- | --- | --- |
| Surfaces | Desktop only | terminal, VS Code, Desktop, headless note |
| How | model tool calls | the same two tool names, plus hooks on the session files |
| Cost | tool schema plus calls; `wrap_up` adds a round trip per turn | the same kind of cost: two tool schemas and the calls |
| Plan source | what the model says | what the model says, checked against the session files and `workflow_next.py` (drift chip) |

## Development

```
claude plugin validate skills/agent-turn
claude plugin test skills/agent-turn      # hooks/*.test.ts(x)
cd packages/session-ui && npm run build:mod  # refresh hooks/vendor/plan.js
```

Run these with a `claude` at least as new as the app's. An older one on the PATH
(for example Homebrew's) does not know every hook event the mod uses and fails
with "hooks module did not load: "tool.run" is not an event". The desktop app's
own binary is under `~/Library/Application Support/Claude/claude-code/<version>/*/claude.app/Contents/MacOS/claude`.

`hooks/core.ts` holds the pure logic (banner, stage, to-dos, box, gate, and the pane's look: sections of toned segments, bars, glyphs, cuts and the narrow fallback in `paneLook` / `boxLook`) and
`hooks/register.tsx` the hooks. `hooks/vendor/plan.js` is the Plan.md parser
from `packages/session-ui/src/shared/plan.ts`, bundled because a mod imports
only files inside its own folder; `npm test` there fails when the copy is
stale.
