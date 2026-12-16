# Modes

One step at a time: finish a full loop before suggesting the next step. Batch approval of several steps is allowed only for `quick` steps and in `batch` and `loop`. Every `build` step gets its own SPEC and loop, in every mode.

`Plan.md`'s header holds `**Mode:** pair | batch | loop`. No line means `pair`; an old `**Pace:**` line maps `full`, `light` → `pair` and `loop` → `loop`. session-plan asks once at plan time and writes it; the user can change it any time ("mode batch"). A mode is the user's choice, never a stop the agent skips on its own.

| Mode | Who starts each change | The user's stops |
|---|---|---|
| `pair` | the user, move by move | SPEC answers, "go", the design of each `(pair)` task, every move, a review per file, "commit" |
| `batch` | the agent, a phase at a time | one "go" per phase on its decision page; one review per finished step ("approved") |
| `loop` | the agent, the whole plan | none inside the plan; the decision pages and reports are there to read |

In every mode: tests, the step design, the journal and the phase review by a separate reviewer.

**`pair`**: a move is the size of a branch or a small function, about 30 lines. Mechanics: topics `pair-spec`, `pair-design`, `pair-build`, `pair-review`.

**`batch` and `loop`** cover local commits on the step's branch and the steps in the approved plan, and nothing more. A push, a pull request, a deploy, a cloud action, a branch switch, a re-plan or a new step stops the run to ask. So do: another step already `[~]`, a `spike`, a wrong feature design, a bug that a reasonable try did not fix. The agent never answers as the user: its own picks are marked `(agent, mode <mode>)` or listed under "I decided these".

Changing it: the user's words are the approval ("mode loop", "back to pair"). Edit only the `**Mode:**` line, confirm in one line, journal `note: Mode pair -> loop.` To `pair`: also propose `(pair)` or `(agent)` for every open task (topic `plan`) and write the marks once the user agrees. "stop" ends a run; ask whether to set `pair`. Never suggest another mode to get past a stop.
