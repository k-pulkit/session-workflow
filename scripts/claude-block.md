# Session workflow

Non-trivial feature work uses the session skills. Before any of them, and whenever a session is active, read `~/.claude/skills/session-core/SKILL.md` (banner, stages, stops, files). Always:

- No write to session files or source before the user approves that content. Only mode `batch` or `loop` waives this, and never for a push, MR, deploy, AWS action, branch switch or re-plan.
- A reply that waits on the user ends with `Next: <option> | <option>`.
