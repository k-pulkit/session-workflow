# Creating or resuming a session

Find the session first (topic `resolve`). If none exists:

The user asking to start a session is the approval for these empty files; the plan still needs its own.

0. **Where**: the workspace those steps found. From inside a repo with no `.claude/sessions/` of its own but a workspace above it, create the session in the workspace (multi-repo, below), with that repo on its `**Repos:**` line; a new `.claude/sessions/` in the repo only if the user asks.
1. **Single-repo**: one session = one branch. On `main`/`master`, ask the user (a picker if your agent has one) for a branch type (feature/fix/release/chore) and a short kebab-case name, then `git checkout -b <type>/<name>`; that becomes the session name. The user wants to stay on `main`: name the session after the feature in kebab-case and write `**Repos:** . (branch main)`. (Otherwise the full branch name, so the folder nests: `.claude/sessions/feature/top-words/`).
2. **Multi-repo workspace**: ask for a kebab-case feature name and the repo(s)/branch(es) it touches.
3. **Resume check**: if the folder already exists, report what's there (phases/steps done, open) and stop; never overwrite. If `check --drift` reports untyped or old-typed steps, offer once to retype them (topic `plan-edits`); a "no" is final for this session.
4. Otherwise create the folder and:
   - `Journal.md`: `# Journal — <session-name>` + blank line.
   - `Plan.md`: `# Plan — <session-name>`, a `**Repos:**` line (repo paths and branches; skip it only when the session name is the branch), then `_No plan yet — run session-plan._` (replaced on the first write).
   - `Session.md`: `# Session — <session-name>`, then the headings `## How we work`, `## Open questions`, `## Notes`, `## Later`, each with `_None yet._`.
   - `Implementation.md` and `ImplementationDone.md`: the empty scaffolds in topic `files`.
   - No `design/` folder until its first topic.
   - Append an entry to the root index `.claude/CLAUDE.md` (create it with a short header if missing), in this exact shape:
     ```markdown
     ### <session-name>
     Repo: `<repo-path>` (branch `<branch-name>`)
     - [Journal.md](sessions/<session-name>/Journal.md)
     - [Plan.md](sessions/<session-name>/Plan.md)
     - [Session.md](sessions/<session-name>/Session.md)
     - [Implementation.md](sessions/<session-name>/Implementation.md)
     - [ImplementationDone.md](sessions/<session-name>/ImplementationDone.md)
     - `reference.md` may also appear on a `build` step with `pair` items.
     ```
     Drop the `Repo:` line only when the session name matches the branch. Never touch other sessions' entries. Add a link line only once its file exists: `Requirements.md` right after `Plan.md`, `- [design/](sessions/<session-name>/design/)` right after `Session.md`.
   - Git: the tools ignore only their runtime folder (`.state/`). Ask nothing: leave `.claude/` out of feature commits (`git add <files>`, never `-A`) unless the repo already tracks it.
5. **Codebase guide offer.** If the session names reference-only repos, or one the user hasn't worked in, offer once to run `session-learn` in guide mode (background) for each.
6. Report the structure in a couple of lines, then move to planning (below) if the user wants it now.
