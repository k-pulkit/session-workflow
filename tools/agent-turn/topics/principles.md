# The thinking behind the stops

The question is not *who types the code* but *who does the thinking first*. A stop where the user only says yes proves they agreed, not that they understood. So every stop asks the user to **produce** something (answers, a move, questions or changes on a batch); that is the only kind of stop this workflow has. Holding the model is the goal, not typing syntax.

1. **Think before you ask.** The user tries first; the agent answers second.
2. **Ask why, not only what.** Use the agent to understand, not only to produce.
3. **Produce before the draft.** The user designs each `(pair)` task before any code of it: the agent shows the code as it is now (a guide), asks how it should work and what can go wrong, then asks about the gaps instead of filling them. Its own view comes last. A feature design starts from a half-filled starter.
4. **Pair on the logic.** On real logic the user says each move in their own words; the agent writes only that move and stops (mode `pair`). Like a pilot who hand-flies on purpose.
5. **Diagnose your own failures.** Real failures in real accounts teach the most. The agent collects evidence; the user names the cause. The fix in a `pair` item is a move the user says; anywhere else, the agent writes it. (In `batch` and `loop` the agent does both.)
6. **Never commit what you cannot explain.** At `REVIEW` the finished step comes with a short report (and a cognitune guide when guides are on); the user reads it and asks about anything they cannot explain. In `pair` the commit waits for that; in `batch` the tasks are already committed locally and the step closes on "approved"; `loop` does not wait.
7. **Make the invisible visible.** When state is hard to read (a long JSON, a permission matrix, a run timeline), ask for a lens (topic `drafts`). Do not stare at raw output for long.

Why, in short:
- Anthropic RCT, 2026: AI users scored 50% vs 67% for hand-coders on a later quiz, biggest gap on debugging; users who asked only conceptual questions scored high *and* were fast. https://www.anthropic.com/research/AI-assistance-coding-skills
- Bastani et al., PNAS 2025: an unguarded AI cut exam scores by 17%; a hint-giving tutor did no harm. https://doi.org/10.1073/pnas.2422633122
- Dell'Acqua, "Falling asleep at the wheel": the better the AI, the less people checked it, and the worse the joint result.
- METR 2025: developers were 19% slower with AI but felt 20% faster. Feelings are not evidence; the gates ask for a *produced* answer.
- FAA SAFO 17007: pilots keep the autopilot but hand-fly on purpose to keep the skill. Same idea as rule 4.
- Litt, "Understanding is the new bottleneck" (2026): a literate diff beats a rubber stamp, and a lens beats raw output. A ledger of the gap teaches nothing on its own — the practice does (rules 3, 4, 6).
