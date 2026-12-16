# What it costs

The first two tables were measured before 0.7, with the older and longer skill texts. The
[last section](#the-shorter-skills-of-07) compares those with the skills of 0.7.

The workflow spends tokens on purpose. To see how many, and on what, the same task was run with and
without it: turn a small SQLite job queue into one that several processes share (leases, retries, dead
jobs, migration of old files, a command line), then, in a new conversation, add rate limits. Claude
Sonnet 5.5, 3 runs per side, scored by 36 hidden tests.

| Mean of 3 runs, both tasks | Without | Skills, light | Skills, in full |
|---|---:|---:|---:|
| Hidden tests passed | 36 of 36 | 36 of 36 | 36 of 36 |
| Tests the agent wrote itself | 18 | 31 | 49 |
| Output tokens | 13,900 | 20,900 (1.5x) | 76,700 (5.5x) |
| New input tokens | 33,000 | 81,000 | 202,000 |
| Input read from cache | 0.25 million | 0.54 million | 6.5 million |
| Cost | $0.30 | $0.59 (2x) | $2.20 (7.4x) |
| Time | 1.5 min | 2.3 min | 10.3 min |

*Light*: the agent was told to use the workflow and chose how much of it the task needed. *In full*: it was
told to follow every part, with a design, cards and a journal line for each step.

Where the output went:

| Output tokens | Without | Light | In full |
|---|---:|---:|---:|
| Code and tests | 9,000 | 12,500 | 24,000 |
| Thinking | 2,200 | 3,700 | 13,500 |
| Step designs (`Implementation.md`) | | 300 | 10,000 |
| Cards | | 0 | 8,200 |
| Commands | 1,400 | 1,300 | 6,700 |
| Design topics (`design/`) | | 400 | 3,200 |
| Stage reports (`update_plan`, `wrap_up`) | | under 100 | 3,200 |
| Plan (`Plan.md`, `PlanDone.md`) | | 600 | 3,200 |
| Replies | 1,300 | 1,500 | 2,900 |
| Journal | | 400 | 1,400 |
| Session setup | | 200 | 400 |

Of the 63,000 extra output tokens in full, about 30,000 are the session's documents, cards and reports. The
rest is more tests, more commands and more thinking. On the input side the skill texts are
about 26,000 tokens; most of the rest is the conversation read again from the cache on each of some 160 turns, against 13 without.

**What this does and does not show.** Every run passed every hidden test, so on this task the workflow did not
make the result more correct. It cost more and left more behind: a design, the reasons, and more tests. All runs
were in mode `loop`, with no person in them, so they say nothing about what the workflow is for: whether
*you* understand the code afterwards. For a task an agent gets right in one go, skip the workflow or use a
`quick` step.

The totals are the ones Claude Code reports. The split by part is an estimate from the length of what was
written. Three runs are few: output in full ranged from 67,000 to 92,000. Runs were made side by side, which affects the times.
The task, the hidden tests, the runner and the numbers are in [bench/](../bench):

```bash
python3 bench/run.py --out /tmp/bench          # spends real tokens; --light for the light side
python3 bench/tokens.py /tmp/bench
```

## The shorter skills of 0.7

The same two tasks and the same model, mode `loop`, 3 runs each, with a prompt that does not say how much of the workflow to
use (so the numbers do not compare one to one with the tables above).

| Mean of 3 runs | 0.6 skills | Shorter skills | 0.7: shorter skills and a commit per task |
|---|---:|---:|---:|
| Hidden tests passed | 36 of 36 | 36 of 36 | 36 of 36 |
| Skill text read (tokens) | 26,600 | 13,500 | 13,800 |
| Output tokens | 36,700 | 36,100 | 50,800 |
| Input read from cache | 2.2 million | 1.6 million | 3.0 million |
| Turns | 55 | 55 | 91 |
| Commits | 4 | 3 | 12 |
| Cost | $1.09 (0.91-1.28) | $0.96 (0.77-1.08) | $1.37 (1.33-1.40) |
| Time | 4.4 min | 4.3 min | 6.4 min |

The shorter texts halve what the agent reads. Holding it to one commit per task then costs more than that saves: more turns,
and each turn reads the conversation again. What it buys is a history you can read one behavior at a time. Three runs
are few, and the cost ranges of the first two columns overlap. Modes `batch` and `pair` were not measured.

Since 0.7.1, mode `loop` makes one commit per step again. That should bring its cost down, but it was not measured.
