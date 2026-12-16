# Finding the session

If the calling skill passed a resolved session path, use it. Otherwise:

1. Look for `.claude/sessions/` in the cwd (the session's project root, not a folder a shell `cd` moved to). None there → walk up the parent folders (stop before `$HOME` and `/`); the nearest one with `.claude/sessions/` is the workspace (go to 3).
2. Cwd is a git repo with its own `.claude/sessions/`: use `.claude/sessions/<branch>/` (a branch with a slash gives a nested folder; the session name is the full branch name). No such folder, but exactly one session whose `**Repos:**` line says `(branch <branch>)` → use that one. Otherwise list the session folders and ask the user (a picker if your agent has one): use one, give a path, or create one (session-plan).
3. Multi-repo workspace (repos as subfolders): sessions are flat, named by feature. Opened from a repo inside it, the candidates are the sessions whose `Plan.md` `**Repos:**`/`**Repo:**` line names that repo's path from the workspace (`frameworks/acme-frameworks`, a whole path, not part of a longer one), plus a folder named after the branch. One → use it. Several → ask which (per conversation). None → offer to create one there.
4. No `.claude/sessions/` in the cwd or above → ask: give a path, or create one.
5. In a multi-repo workspace every step names its target repo; code changes happen there, session files in the workspace's session folder. A new session started from inside such a repo goes in the workspace (flat, feature-named), not in a new `.claude/sessions/` in the repo, unless the user asks.
