# Spike: a Claude Code mod for the session workflow

Claude Code 2.1.331/2.1.332, 2026-11-26. A throwaway "hello" mod (status line
from `session.start`, an end-of-turn note from `turn.complete`, one
`$.process.run` of python3) was used to find out how mods load and what shows.

## Loading

| Method | Result |
| --- | --- |
| `claude -p --plugin-dir <dir>` | Works. Loads as `<name>@inline`; hooks run. |
| `~/.claude/skills/<name>/` holding `.claude-plugin/plugin.json` | Works. Tested with `CLAUDE_CONFIG_DIR=<tmp>` so `~/.claude` was not touched: loads as `<name>@skills-dir`, watched for edits, no `SKILL.md` needed. This is what `claude plugin init` scaffolds. |
| `<project>/.claude/skills/<name>/` | Did not load under `claude -p` (no trust prompt there). Not used. |
| `CLAUDE_CODE_PLUGIN_DIRS` | Documented for Desktop / SDK hosts (process env or the `env` block of `~/.claude/settings.json`). Not tested. |

So a mod can live in `skills/agent-turn/` and `scripts/install.py` (which
copies `skills/session-*` to `~/.claude/skills/`) installs it with no extra
step. Every surface that runs a local Claude Code with the user's config dir
(terminal, VS Code extension, Desktop's local Code sessions) should load it
from there; only the terminal and headless runs were seen.

## Testing without a UI

- `claude plugin validate <dir>`: static check of manifest and module.
- `claude plugin test <dir>`: runs `*.test.ts` against the real engine with a
  mock below the plugin (`mock.store(on)`, `on('process.run', ...)`,
  `on('ui.status', ...)`). Every `$` call the mod makes needs a stub, or the
  hook is skipped ("no implementation for store.set").
- Headless `claude -p --output-format stream-json --verbose`: `$.ui.status`
  arrives as `{"type":"system","subtype":"ui_status"}` and the
  `turn.complete` text as `{"subtype":"informational"}`. `--debug-file`
  logs every hook and `$` call.

## What renders where (from the API types; only headless seen live)

| Piece | terminal | desktop | vscode | mobile |
| --- | --- | --- | --- | --- |
| `turn.complete` `{ text }` under the answer (model never reads it); one line only, `\n` arrives as U+FFFD | yes | yes | yes | yes |
| `$.ui.place` row drawn by a `Placed` render hook (display only, multi-line box) | yes | yes | yes | yes |
| `$.ui.status` line | yes | sent to host | sent to host | sent to host |
| `$.ui.toast` | yes | yes | yes | yes |
| Pane (`$.ui.open` + `ui.render` Pane) | docked in fullscreen at 110+ cols, inline otherwise; unasked open waits below 144 cols | dock or widget | yes | yes |
| AbovePrompt row | yes | yes | yes | yes |
| `StatusLine` render site | terminal only | - | - | - |

No file watcher on `$.fs`: poll `$.fs.stat(...).mtimeMs` with `$.clock.every`.
`TodoWrite` is in this build's tool table; `TaskCreate`/`TaskUpdate` are not
typed (compare with `String(e.tool)`). Headless sessions list neither.
