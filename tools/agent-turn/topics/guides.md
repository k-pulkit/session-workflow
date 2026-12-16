# Cognitune guides

cognitune is a free app on the user's computer that shows notes inside the code (https://github.com/k-pulkit/cognitune). `**Guides:** cognitune` in Plan.md's header turns guides on; `off` or no line means off. The user can change it any time ("guides off"): edit the line, journal a `note`.

- **One guide per step, at REVIEW**, with the `cognitune-guide` skill, on the diff of the whole step (from the commit before its first task to the last). One part per task, in reading order. Written for a reader new to the code: what changes for the user, why this way, where to look hard. Pass its link as `guide` on `batch_ready`.
- `pair` commits per batch after the review: there each staged batch gets its guide (`"head": "STAGED"`).
- `pair`, before the user designs a `(pair)` task: a guide on the code as it is now, no diff (topic `pair-design`). It explains, it never hints at the solution. `batch`, `loop`: only when the user asks.
- "skip guide" → `guide: "skip"` for this step.
- The skill is missing or old, or the app is not running: `update_plan` says so once, with the fix. Tell the user, then go on; the report is enough.
- The user says "go on without guides": set `**Guides:** off`.
- Cards and the guide do not repeat each other.
