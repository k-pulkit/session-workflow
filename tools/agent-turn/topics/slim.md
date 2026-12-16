# Slim the plan

For a `Plan.md` that has grown past the plan shape ("slim the plan", or `check --drift` / Alignment flags `step-size`, `header-size` or `plan-section`). It moves content; it never loses any.

1. Run `check --drift` and list the shape issues.
2. Draft `drafts/Plan.slim.draft.md`, with the usual header and markers:
   - The new Plan.md: each step one short line in the step shape, with a `design:` link; the header only goal, repos, mode. Every step's marker, number, type, outcome and `covers:` ids stay exactly as they are.
   - Below it, what moves where: step detail to `design/<topic>.md` (as new or rewritten sections, written as how the feature works now); rules, notes, open questions and later-phase ideas to `Session.md`; dated decisions and history as `decision` journal lines (listed, not appended yet).
   - `[DECIDE]` for a topic split or a home that is not clear; `[VERIFY]` for anything that may be out of date.
   - **No-loss check:** under "what moves where", list every sentence removed from Plan.md and its new home (file and heading). A sentence with no home is a `[DECIDE]`.
   - A dated rule splits as in topic `files`. Each moved decision gets today's stamp and its original date in the text (`decision: (user) X (2026-11-12).`); skip any already journaled.
   - **Loose design documents** (a spec, a handover, a comparison, an approved design draft, a "start here" file, named by the user or by session-flow's align draft): what is still true goes into `design/` topics, standing rules and open questions into `Session.md`, each source listed with what it fed. Never move the source file yourself: its archive move is a hand-off to session-flow's tidy, after this slim is applied.
   - Issues a move cannot fix (two `[~]`, an untyped step, a finished phase, a broken `design:` link): one `[DECIDE]` each; on approval apply them as topic `plan-edits` says, and name them in the `note` line (step 4).
3. Open the draft for the user and stop for review.
4. On approval, first copy each owned file the slim rewrites unchanged to `archive/<YYYY-MM-DD>/<name>.pre-slim.md` (exists → `-2`, `-3`; never overwrite): the no-loss "before". Then write `Session.md` and `Plan.md`, have session-design write the `design/` sections from the same approved draft, append the `decision` lines, one `note` line (the archived copies, any marker fixes), then one `plan` line ("Plan slimmed: 15 steps shortened, 3 design topics, …"). Run the check again and report what it still flags. Old journal lines that fail the format stay (append-only): list them once as known; they don't count against the slim.
