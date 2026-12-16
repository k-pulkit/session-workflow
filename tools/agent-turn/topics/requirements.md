# Requirements and the analyze pass

Opt-in (offered while planning). Draft in `drafts/Requirements.draft.md`, run the analyze pass (below), loop until approved, then write `Requirements.md`, open it for the user, add its index line, and append a `plan` journal line ("Requirements approved: 3 requirements / 8 criteria.").

```markdown
# Requirements — landing-pipeline

## R1 — Land partner files
As a data engineer, I want partner files landed by date, so that the Glue job finds them.
- R1.1 WHEN a file arrives in the landing prefix THE SYSTEM SHALL copy it to `raw/<yyyy>/<mm>/<dd>/`.
- R1.2 WHEN a file has zero bytes THE SYSTEM SHALL move it to `quarantine/` and log a warning.

## R2 — Load into Glue
- R2.1 WHEN the 15-minute schedule fires THE SYSTEM SHALL load every new file in `raw/` once.
```

Rules: one `## R<n> — <title>` per requirement, an optional one-line user story, then one list item per criterion, starting with its id. Ids never change once approved; a dropped criterion keeps its id and says `(dropped: <why>)`. Ask the user for the requirements first ("What must be true when this is done?"), then draft from their answer.

## The analyze pass

Run on `Requirements.draft.md` and `Plan.draft.md` before asking for approval. One `[DECIDE]` per issue, next to its line, naming the issue, 2-3 options and your pick. Look for:
- **Vague terms** with no number or test: "fast", "large", "soon", "user-friendly".
- **Conflicts**: two criteria (or a criterion and a step) that cannot both hold.
- **Untestable criteria**: no observable result to check.
- **Missing edge and error cases**: an input, a failure or an empty case no criterion names.
- Plan only: a criterion no step covers, a step citing an id that does not exist.

No issue found → say so in the chat reply. Keep it short: a handful of real issues, not a lint report.
