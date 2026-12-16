# session-workflow

**Build features with an AI agent, and still understand your own code afterwards.**

An agent that writes everything is fast, until you have to explain, debug or change what it wrote. These skills
give the work a shape: you split the feature, you make the choices that matter, and you review finished steps
instead of one giant diff. The agent does the typing, the tests and the paperwork.

Works in Claude Code, Codex, Cursor and GitHub Copilot.

![The dashboard: the step in progress, its tasks, and what the agent needs from you](packages/session-ui/docs/now-light.png)

## What you get

- **A plan you can read.** Phases, steps and small tasks in one Markdown file in your repo.
- **Decisions before code.** The agent brings you the choices you would notice, each with an example of both outcomes.
- **One review per finished step**, with a short report and how to try it. In `batch`, each task is its own commit.
- **A memory.** Close the chat, come back next week, say "where are we?".
- **An agent that stays in line.** A push you did not ask for is refused.
- **A local dashboard** over all of it. Nothing leaves your machine.

## Start in five minutes

You need Python 3.9 or newer and git. The dashboard also needs Node 20 or newer.

**1. Install** the latest release, v1.1.2, with [uv](https://docs.astral.sh/uv/getting-started/installation/):

```bash
uv tool install --python 3.12 https://github.com/k-pulkit/session-workflow/releases/download/v1.1.2/session_workflow-1.1.2-py3-none-any.whl
session-workflow install --targets all --dashboard
```

`--python` picks the Python version the command runs on (3.9 or newer); uv downloads it if you do not have it.
No uv? Use `pip install` with the same address instead of the first line.

This installs for every agent, with the dashboard. To install less, change the options:

| Option | What you get |
|---|---|
| `--targets all` | Claude Code, Codex, Cursor and GitHub Copilot |
| `--targets claude` | one agent: `claude`, `codex`, `cursor` or `copilot` (`claude` when you leave `--targets` out) |
| `--targets claude,codex` | any mix, separated by commas |
| `--dashboard` | the `session-ui` dashboard too (needs Node 20 or newer) |
| `--no-dashboard` | no dashboard; with neither option, the installer asks |
| `--dry-run` | shows what would change, installs nothing |

Then start a new chat. The installer zips every file before it overwrites it, and stops if you edited an installed one.

**Update or reinstall** with the same two steps. For a newer version, use its address from the
[Releases page](https://github.com/k-pulkit/session-workflow/releases/latest):

```bash
uv tool install --reinstall --python 3.12 https://github.com/k-pulkit/session-workflow/releases/download/v1.1.2/session_workflow-1.1.2-py3-none-any.whl
session-workflow install --targets all --dashboard
```

A dashboard you already have is updated too, also one from an older clone. Stop `session-ui` and start it again to see it.

With pip, the first line is `pip install --force-reinstall` and the address. Installed skill files are always replaced;
one you edited is zipped first (`~/.claude/backups/`, `~/.agents/backups/`).

<details>
<summary>Other ways to install</summary>

- **Check the download first:** `pip install --require-hashes -r https://github.com/k-pulkit/session-workflow/releases/download/v1.1.2/requirements.lock` pins every package by its hash.
- **From a clone:** `git clone --branch v1.1.2 https://github.com/k-pulkit/session-workflow`, then `python3 scripts/install.py --targets all --dashboard` in it.
- **Without Python packages:** the zip on the [Releases page](https://github.com/k-pulkit/session-workflow/releases/latest) has the same installer.
- **`session-workflow` not found** after `uv tool install`: run `uv tool update-shell`, then open a new terminal.

</details>

**2. Look around first** (optional). This opens the dashboard on a made-up project:

```bash
session-ui --demo
```

**3. Start your first session.** Open your agent in a git repo, in a new chat, and say what you want:

```
you>   plan this feature: limit each API client to 100 requests a minute

agent> How would you split this? Rough phases are enough.

you>   first the limit in memory, then make it survive a restart
```

You get a draft plan. Change what you like, then say **approved**.

**4. Build it.** Say **design step 1**. The agent asks the two or three questions the step needs answered. Answer them, then
say **go**. From here the agent ends each stop with what you can say next:

```
Next: approved | change <what> | show only 1.2
```

Lost? Say **where are we?** at any time.

## How it works

A feature is split three ways:

| | What it is | Example |
|---|---|---|
| **Phase** | something you can try or ship | Limit in memory |
| **Step** | what you review, once, as a whole | Token bucket per client |
| **Task** | one behavior, with its tests | An empty bucket says how long to wait |

In the repo that is a plain file, `Plan.md`:

```markdown
## Phase 1 — Limit in memory
- [~] Step 1 [build]: token bucket per client — why: the rule everything else uses
  - [x] 1.1 a bucket gives a token and refills with time
  - [~] 1.2 an empty bucket says how long to wait
  - [ ] 1.3 one bucket per client id
```

Each step then goes through the same five stages:

```
  PLAN  ->  SPEC  ->  BUILD  ->  REVIEW  ->  CLOSE
  split     decide    code and   you read    checked off,
  the work  the how   tests      the step    written down
```

Small things skip the ceremony: a `quick` step (a rename, a config line) has no design, and a `spike` is throwaway work
that answers one question.

### Choose how much you steer

| Mode | You | Good for |
|---|---|---|
| **pair** (default) | design the real logic yourself, after a guide to the code around it, and say each move; the agent writes only that move | code you must know by heart, learning |
| **batch** | say "go" once per phase, then review each finished step | most feature work |
| **loop** | read the results afterwards | well-understood work, with nobody at the keyboard |

Say "mode batch" to switch, any time. `batch` and `loop` are not allowed to push, open a pull request, deploy or
add steps on their own.

## See it

**The plan**, with the step in focus, its tasks and which requirements are covered.

![The plan as a table](packages/session-ui/docs/plan-dark.png)

**Cards** are the agent's short notes: why a line is there, a risk, a decision of yours. Each one sits beside its line,
and "Open in VS Code" takes you there.

![A card beside the code it explains](packages/session-ui/docs/cards-page-light.png)

**Turns** answers three questions after each reply: what does it need from me, what did it do, what changed and why?

![The last turn as three questions](packages/session-ui/docs/turn-dark.png)

| The design, with its decisions | What drifted from the plan, and a prompt to fix it |
|---|---|
| ![Design](packages/session-ui/docs/design-light.png) | ![Checks](packages/session-ui/docs/alignment-dark.png) |

Open it on your own project with `session-ui`, or type `/session-ui` in the chat.

## Things to say

| You want to | Say |
|---|---|
| start something | "plan this feature: ..." |
| carry on after a break | "where are we?" |
| start the next step | "design the next step", then "go" |
| accept a finished step | "approved" (in `pair`: "commit") |
| change something | "change ..." |
| find a bug together | "help me debug ..." |
| understand something | "explain ...", "X vs Y" |
| drop or add work | "drop step 3", "revise the plan" |
| clean up an old session | "tidy the session" |

## Is it worth the tokens?

It costs more than just asking, so use it where understanding matters. On a small test project, all runs passed
the same 36 hidden tests with and without the workflow. The workflow did not make the code more correct there. What it added was
a design, the reasons behind it and more tests.

| Mean of 3 runs, mode `loop`, Claude Sonnet 5.5 | Just asking | With the workflow |
|---|---:|---:|
| Hidden tests passed | 36 of 36 | 36 of 36 |
| Cost | $0.30 | $1.37 |
| Time | 1.5 min | 6.4 min |

These runs made one commit per task. `loop` now makes one per step, which should cost less; that is not measured yet.

For something an agent gets right in one go, skip it. All numbers, how they were measured and what they do not show:
[docs/cost.md](docs/cost.md).

## What is inside

Three parts, each useful without the next:

1. **The skills** say how the work goes.

   | Skill | What it does |
   |---|---|
   | `session-plan` | starts or resumes a session and splits the feature |
   | `session-design` | brings the open questions, then writes the design from your answers |
   | `session-executor` | builds, tests and closes a step; the only one that edits source |
   | `session-notes` | leaves the cards |
   | `session-debug` | collects the evidence when a test fails; you name the cause |
   | `session-learn` | explains a concept, compares options, guides you through a repo |
   | `session-flow` | finds where you are, lists what drifted, tidies up |

2. **agent-turn** holds the agent to it. The agent reports its stage, gets back the instructions for that stage only,
   and is refused when it skips one. A plugin in Claude Code, an MCP server with hooks in Codex and Copilot, a script anywhere else.
3. **session-ui** is the dashboard.

Everything is plain Markdown under `.claude/sessions/<name>/`, so a session started in one agent goes on in another.

## Read more

- [The workflow in detail](docs/workflow.md): the files, the modes with examples, every check and every page
- [Installing](docs/install.md): what is written where, for each agent, and how to make a release
- [What it costs](docs/cost.md): the measurements
- [Principles](tools/agent-turn/topics/principles.md): the studies behind the design
- [agent-turn](skills/agent-turn/README.md): the plugin

## Develop

```bash
python3 -m unittest discover -s scripts                  # installer and release
python3 -m unittest discover -s tools/agent-turn         # stage rules, agent-turn, hooks
cd packages/session-ui && npm ci && npm test             # dashboard
npm run build && npm run links && npm run shots          # follow every link in a browser; retake the pictures
```

Edit in the repo, then run the installer again. The pictures come from a made-up workspace, `packages/session-ui/demo.mjs`.

## License

MIT. Bundles [Mermaid](https://github.com/mermaid-js/mermaid) (MIT) to draw diagrams offline.
