# Installing

The short version is in the [README](../README.md#start-in-five-minutes). This page holds the detail.

```bash
python3 scripts/install.py --dry-run          # show what would change, write nothing
python3 scripts/install.py                    # Claude Code (target claude, the default)
python3 scripts/install.py --targets claude,codex            # only these agents
python3 scripts/install.py --targets all --dashboard         # Claude Code, Codex, Cursor and GitHub Copilot, and the dashboard
python3 scripts/install.py --targets ~/some/skills-folder    # any other skills folder
```

`--targets` takes a comma list of `claude`, `codex`, `cursor`, `copilot`, `all` and folders (written as a path). `agents` means the
last three agents, and `--target` is the same option. Each part is done only when
something changed, so a second run with nothing new writes nothing.

## From the wheel

Each release has a wheel, and a `requirements.lock` that holds the wheel's address and click, each with its sha256. The commands are in the
[README](../README.md#start-in-five-minutes). The wheel needs one other package, [click](https://click.palletsprojects.com). Its one command,
`session-workflow install`, takes every option of `install.py`: it unpacks the files into
`~/.session-workflow/app` and runs the installer there. The dashboard is linked to that folder, so the Python
package can go once the install is done. An update replaces the files in that folder and leaves anything else in it alone.

`pip install` alone changes nothing in your agent: run `session-workflow install` after it. `pip uninstall` removes only the command.

To run it once without keeping the command: `uvx --from <the wheel's address> session-workflow install`.

## From the zip

For someone without access to the repo. Each `v*` tag builds a zip, after the tests pass, and
attaches it to the tag's GitHub Release, beside the wheel: `session-workflow-<version>.zip`. It holds the skills, the
tools, `install.py` and a built dashboard. Download it from the Releases page, then:

```bash
unzip session-workflow-v1.1.3.zip && cd session-workflow-v1.1.3
python3 scripts/install.py --dry-run          # same options as above
python3 scripts/install.py                    # the dashboard too: it is already built (Node 20+)
```

To make a release, set the version in `packages/session-ui/package.json` and the README (a test compares them), then push a tag: `git tag v1.1.3 && git push origin v1.1.3`. The repo's Actions need
write permission (Settings, Actions, General, Workflow permissions) to create the release. To build
the same zip locally: `python3 scripts/release.py` (after `npm run build` in `packages/session-ui`);
it writes `dist/session-workflow-<version>.zip` (and, with `--version v1.1.3`, the wheel and its lock) and stops if a packed file holds a home path or an
email address.

## What each target does

**Claude Code** (`claude`). Copies `skills/session-*` and the agent-turn plugin into `~/.claude/skills/`,
and `tools/agent-turn` and `tools/session-ui` into `~/.claude/tools/`. Writes a short block into
`~/.claude/CLAUDE.md` between `<!-- session-workflow:start -->` and `<!-- session-workflow:end -->`:
a pointer to session-core and the few rules that must hold on every turn. Your other sections stay.
Adds an allow rule to `~/.claude/settings.json` so an `agent_turn.py` call needs no permission prompt.
The plugin loads as `agent-turn@skills-dir`; `/agent-turn status` checks it.

**Codex, Cursor, Copilot** (`codex`, `cursor`, `copilot`, or `agents` for all three). Each copies the session skills into `~/.agents/skills/`, the user
skill folder all three read. The agent-turn scripts are not copied into the skills: there is one
copy per machine, `~/.claude/tools/agent-turn/` when Claude Code is installed, else
`~/.agents/tools/agent-turn/`, and the skills, the MCP server and the hooks all use it. With Claude's
folder as the copy, a run without `claude` does not refresh it; it warns when it is older than the repo.
Then it registers the agent-turn MCP server with the agents you chose:

- Codex: `[mcp_servers.agent-turn]` in `~/.codex/config.toml`.
- GitHub Copilot CLI: `mcpServers.agent-turn` in `~/.copilot/mcp-config.json`.
- Copilot Chat in VS Code: `servers.agent-turn` in VS Code's user `mcp.json` (macOS
  `~/Library/Application Support/Code/User/`, Linux `~/.config/Code/User/`, Windows `%APPDATA%\Code\User\`;
  Insiders too when installed). A file with comments is left alone: add the server by hand there.

It also registers the notes rules of the Claude Code plugin as command hooks
(`hook.py` in the agent-turn tools folder): a reminder after an edit to a file with no note (BUILD, REVIEW),
including files a shell command changed (found by comparing `git status` before and after it), a
refused `git commit` at REVIEW while staged files lack notes, and, when a turn ends with unnoted
changes, a warning carried to the next prompt.

- Codex: `~/.codex/hooks.json` (PostToolUse, PreToolUse, Stop, UserPromptSubmit). Codex runs new hooks
  only after you trust them once in `/hooks`.
- GitHub Copilot CLI: `~/.copilot/hooks/agent-turn.json` (postToolUse, preToolUse, agentStop,
  userPromptSubmitted).

Neither CLI was at hand when the hooks were built. To check the first real run, start the agent with
`AGENT_TURN_HOOK_LOG=1`: the hook then appends each input's shape (mode, tool name, key names, never
values) to `<sessions>/.state/hook-inputs.log`. On any doubt the hook lets the call run, and the
registered command ends in `|| true`, so a missing hook.py never refuses a tool call.

Each only when that agent's folder exists; other keys in the file are kept. Cursor gets the skills
only: add the server by hand in Cursor's MCP settings (`python3 <agent-turn tools folder>/agent_turn_mcp.py`).

**Any folder.** The session skills only. For these agents and a folder, the installer writes the absolute
path of the installed session-core scripts into the skill text, since a skill cannot reach another
skill's `scripts/` by a relative path.

**Safety.** The installer never deletes anything, with one exception: script copies an older install
put in a skill's `session-core/scripts/` (listed in its manifest) are zipped into `backups/`, then removed. It zips every file it is about to overwrite into a
`backups/` folder first (`~/.claude/backups/`, `~/.agents/backups/`). Its own files are always replaced, also
one you edited: the output marks it `replace`, and your version is in that zip. In `CLAUDE.md` and `settings.json`
only its own part changes. To keep a change, make it in the repo and rerun the installer.

**Cursor double load.** Cursor reads both `~/.claude/skills` and `~/.agents/skills`. With both targets
installed it lists each session skill twice; the installer warns about this.

**Not done yet.** The Codex and Copilot hooks carry only the notes rules (no plan mirror, no "turn
ended" stamp).

**Tool approval.** Codex's server entry gets `default_tools_approval_mode = "approve"`, so agent-turn
calls run with no prompt. Copilot CLI has no file setting for it: start it with
`--allow-tool=agent-turn`, or answer the first agent-turn prompt with "Yes, and don't ask again"
(the installer prints this tip).

**Dashboard** (`--dashboard`, or yes to the question; never published to npm). In a clone it runs
`npm install` when `package.json` or `package-lock.json` changed, `npm run build` when the build inputs changed (a hash in
`dist/.session-workflow-build`), and `npm link` when `session-ui` does not already point at
`packages/session-ui`; from a release, `npm ci --omit=dev` and the link, never a build. Where
`session-ui` already links here, a rerun updates it without asking. Where it runs another copy
(an older install or a clone), the installer says so and moves it here. Without Node 20 it warns and the
rest installs; a failed `npm link` (no write access to npm's global folder) prints the command to run.

Installer and release tests: `python3 -m unittest discover -s scripts`.
