// Writes a synthetic workspace with two made-up sessions (a pipeline at review, and an off-shape one), for screenshots and manual testing.
// Nothing here is real project content. Usage: node demo.mjs [dir]  (default: a new OS temp dir)
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const LANDING = {
  "Plan.md": `# Plan — landing-pipeline

**Goal:** land partner files by date and load them into the warehouse every 15 minutes.
**Repos:** \`.\` (branch \`feature/landing\`)
**Mode:** pair

## Phase 2 — Load into the warehouse

- [x] Step 1 [build]: Schedule the 15-minute trigger — why build: wiring with one config choice. covers: R2.1. Outcome 2026-11-18: 3f2a91c, cron in infra config.
- [~] Step 2 [build]: Per-entity extract with a row-count guard — why build: the guard decides what reaches the warehouse. design: [extract § Row-count guard](design/extract.md#row-count-guard). covers: R2.1, R2.2
  - [x] 2.1 (pair) read one entity and write it to the warehouse
  - [x] 2.2 (agent) one failed entity does not stop the others
  - [x] 2.3 (pair) refuse a load with too few rows
  - [x] 2.4 (agent) fail the run at the end, naming each failed entity
- [ ] Step 3 [build]: Write load metrics to the run table — why build: plain wiring, no new logic. design: [load § Run table](design/load.md#run-table). covers: R2.3
  - [ ] 3.1 (agent) one row per entity: rows, seconds, result
  - [ ] 3.2 (pair) a failed write never fails the load
- [ ] Step 4 [quick]: Document the run book in README — why quick: docs only, no behaviour change.

## Phase 3 — Hardening

- [ ] Step 1 [spike]: Try bookmarks instead of the manifest table — why spike: unclear if it removes the manifest.
- [ ] Step 2 [build]: Quarantine replay command — why build: idempotency rules. design: [load § Replay](design/load.md#replay). covers: R1.2, R3.1
  - [ ] 2.1 (agent) replay one file by name
  - [ ] 2.2 (pair) a second replay of the same file does nothing
- [-] Step 3 [build]: Slack alert on failure — why build: wiring. Outcome 2026-11-20: dropped, the team uses the existing pager rule.
`,
  "PlanDone.md": `# PlanDone — landing-pipeline

Append-only archive of finished phases.

## Phase 1 — Land partner files

- [x] Step 1 [quick]: Create the landing bucket and prefixes — why quick: config only. Outcome 2026-11-12: a81c0d2.
- [x] Step 2 [build]: Copy new files to raw/yyyy/mm/dd — why build: date partition logic. covers: R1.1. Outcome 2026-11-14: 5be07f4, 6/6 tests.
- [x] Step 3 [build]: Move zero-byte files to quarantine — why build: one branch, tested. covers: R1.2. Outcome 2026-11-15: 0c9d3e1.
`,
  "Requirements.md": `# Requirements — landing-pipeline

## R1 — Land partner files
As a data engineer, I want partner files landed by date, so that the load job finds them.
- R1.1 WHEN a file arrives in the landing prefix THE SYSTEM SHALL copy it to \`raw/<yyyy>/<mm>/<dd>/\`.
- R1.2 WHEN a file has zero bytes THE SYSTEM SHALL move it to \`quarantine/\` and log a warning.

## R2 — Load into the warehouse
As an analyst, I want new data within 15 minutes, so that dashboards stay fresh.
- R2.1 WHEN the 15-minute schedule fires THE SYSTEM SHALL load every new file in \`raw/\` exactly once.
- R2.2 IF one entity fails THE SYSTEM SHALL load the others and fail the run at the end.
- R2.3 WHEN a run ends THE SYSTEM SHALL write row counts per entity to the run table.

## R3 — Operate
- R3.1 WHEN an operator replays the quarantine THE SYSTEM SHALL load each file at most once.
- R3.2 WHILE a load runs THE SYSTEM SHALL refuse a second run for the same window.
`,
  "Implementation.md": `# Implementation (in progress) — landing-pipeline

## Phase 2 / Step 2 [build] — Per-entity extract with a row-count guard
Repo: .
Status: REVIEW

### SPEC
1. One entity fails at 02:00: stop, or go on? → Go on with the others, fail the run at the end (R2.2).
2. An entity returns no rows, and had rows yesterday? → Fail that entity: an empty extract is almost always an outage.
3. What is "too few" rows? → Under half of the last 7 days' median.

### Approach
\`main\` runs each entity on its own and collects the failures. \`extract_entity\` reads, asks \`too_few\`, then writes. The guard sits before the write, so a bad extract never reaches the staging table.

### Code
- \`jobs/extract.py\` \`extract_entity\` (pair): read, guard, write; returns the row count.
- \`jobs/extract.py\` \`main\` (agent): the loop over entities and the exit code.
- \`jobs/guard.py\` \`too_few\` (pair): the median rule.

### Edge cases
- No history in the first 7 days → load, no guard.
- Two entities fail → both are named in the last log line.

### Tests
- 100 rows a day, then 40 → \`TooFewRows\` (R2.2).
- orders fails, refunds works → refunds is loaded, exit code 1 (R2.2).

### BUILD notes
- 5 moves paired: the guard came before the write after the second one.
- 6/6 tests pass.
`,
  "ImplementationDone.md": `# Implementation — finalized

_Approved-and-implemented designs are archived here as steps complete._

## 2026-11-14 — Phase 1 / Step 2 [build] — Copy new files to raw/yyyy/mm/dd
Repo: acme/data/landing-pipeline
Status: REVIEW, last batch committed

### SPEC
1. Partition by arrival time or by the date in the file name? → Arrival time, UTC; file names are not reliable.

### Code
- \`jobs/land.py\` \`partition_key\` (pair): the date folder of one event.

### BUILD notes
- Bug review: a file at 23:59:59.9 UTC landed in the next day's folder; fixed by truncating, test added.

### REVIEW note
Reviewed in one batch: land.py and its test; the date folder comes from the event time.

## 2026-11-18 — Phase 2 / Step 1 [build] — Schedule the 15-minute trigger
Repo: acme/data/landing-pipeline
Status: REVIEW, last batch committed

### SPEC
1. Cron in infra config, or a scheduler rule in code? → Infra config, next to the job definition.

### Code
- \`infra/schedule.yaml\` (agent): the 15-minute rule.

### BUILD notes
- Bug review: none found.
`,
  "Journal.md": `# Journal — landing-pipeline

- [2026-11-10 15:20] decision: (user) land by arrival date; file names are not reliable.
- [2026-11-11 09:15] plan: Plan approved: 3 phases / 10 steps.
- [2026-11-12 10:05] code: Phase 1/Step 1 [quick] done: bucket and prefixes created; proof: listing shows raw/ and quarantine/.
- [2026-11-14 16:40] code: Phase 1/Step 2 [build] done: date partitions; 6/6 tests; paired (4 moves).
- [2026-11-15 11:20] code: Phase 1/Step 3 [build] done: zero-byte files to quarantine; 4/4 tests.
- [2026-11-15 11:25] plan: Requirements approved: 3 requirements / 7 criteria.
- [2026-11-18 09:30] code: Phase 2/Step 1 [build] done: 15-minute schedule; 3/3 tests.
- [2026-11-19 14:10] bugfix: first scheduled run failed on a missing role; user diagnosed, policy added.
- [2026-11-20 09:00] note: Phase 3/Step 3 dropped: the existing pager rule covers it.
- [2026-11-20 09:40] decision: (user) under half of the 7-day median is "too few" rows.
- [2026-11-20 09:41] decision: (user) one failed entity does not stop the others; the run fails at the end.
`,
  "learnings/bookmarks-vs-manifest.md": `# Bookmarks vs a manifest table

A short comparison written for the Phase 3 spike.

## Concepts

A **bookmark** remembers the last file a job processed. A **manifest table** lists every file and its state.

| | Bookmark | Manifest |
|---|---|---|
| Replay one file | hard | easy |
| Extra table | no | yes |
`,
  "Session.md": `# Session — landing-pipeline

How this session runs. Owned by session-plan.

## How we work
- One merge request per phase, reviewed by the data team lead.
- Never run a backfill against the shared warehouse from a laptop: use the staging account.
- Tests run against a local Postgres in Docker.

## Open questions
- Do partners ever resend a file with the same name? (asked the partner team, 2026-11-19)
- Should the guard threshold differ per entity?

## Notes
- 2026-11-18 sync with the warehouse team: they want load metrics in the existing run table, not a new one.
- Ideas for later phases: a replay command for quarantined files; per-partner SLAs.
`,
  "design/extract.md": `# Extract

How one 15-minute run moves partner rows from raw files into the warehouse staging tables.

## Overview

\`\`\`mermaid
flowchart LR
  T[15-min trigger] --> L[List new files]
  L --> E[Extract per entity]
  E --> G{Row-count guard}
  G -- ok --> S[Staging table]
  G -- too few rows --> Q[Quarantine]
\`\`\`

Each entity (orders, refunds, customers) runs on its own, so one bad file does not stop the others.

## Row-count guard

A file whose row count is below 50% of the trailing 7-day median for its entity goes to quarantine instead of staging. The run still succeeds for the other entities and raises at the end when any entity was quarantined.

| Case | Result |
|---|---|
| No history yet (first 7 days) | load, no guard |
| Zero rows | quarantine |
| Below 50% of the median | quarantine |

## Retries

A failed read is retried 3 times with 10 s, 30 s and 90 s waits, then the entity fails for this run.
`,
  "design/load.md": `# Load

## Run table

Every run writes one row per entity to \`ops.load_runs\`: run id, entity, rows read, rows loaded, quarantined (yes/no), started and finished times.

## Replay

A replay reads the quarantine list and loads each file once; a file already in \`ops.load_runs\` is skipped.

## Errors

A failed insert into the run table logs a warning and does not fail the load.
`,
  "drafts/Plan.draft.md": `Status: DRAFT — in review (not the real Plan.md)

## Phase 4 — Backfill

- [ ] Step 1 [build]: Backfill command for a date range
  [DECIDE] Run per day or per range? Options: per day (simple), per range (fewer jobs). Pick: per day.
`,
};

const DOCS = {
  "Plan.md": `# Plan — docs-refresh

## Phase 1 — Restructure

- [x] Step 1 [quick]: Move guides under docs/guides — why quick: moves only. Outcome 2026-10-02: done.
- [~] Step 2 [build]: Link checker in CI — why build: new script.
- [~] Step 3: Rewrite the getting-started page
- [ ] Step 4 [learn]: Diagrams for the data flow — covers: R9.1
- [ ] Step 5 [build]: Search page — why build: new page. The search box sits in the header and opens a results page with one section per guide; results are ranked by title match first, then body match, and the page keeps the last query in the URL so a link can be shared; decided on 2026-10-03 with the docs team that the index is built at deploy time, not in the browser, because the guides are too big to ship; the old search script from the wiki is dropped.

## Open questions
- Who owns the docs after the refresh?
`,
  "Design.md": `# Design

## Goal
Make the docs easy to scan.

## Files
- docs/index.md
`,
  "Journal.md": `# Journal — docs-refresh

- [2026-10-01 09:00] plan: Plan approved: 1 phase / 4 steps.
- [2026-10-02 10:00] code: Phase 1/Step 1 [quick] done: guides moved.
- moved the images folder too
`,
};

// The demo's code, as committed and then as the step in focus left it, uncommitted.
const CODE_BEFORE = {
  "README.md": "# landing-pipeline\n\nLands partner files by date and loads them every 15 minutes.\n",
  "infra/schedule.yaml": "rule: rate(15 minutes)\ntarget: jobs/extract.py\n",
  "jobs/land.py": `"""Copies a new partner file to raw/yyyy/mm/dd."""


def partition_key(event):
    when = event["time"].replace(microsecond=0)
    return f"raw/{when:%Y/%m/%d}/{event['name']}"
`,
  "jobs/extract.py": `"""Reads new partner rows and writes them to the staging tables."""


def main(source, staging, entities):
    for entity in entities:
        staging.write(entity, source.read(entity))
    return 0
`,
  "tests/test_extract.py": `from jobs.extract import main


def test_loads_every_entity(source, staging):
    assert main(source, staging, ["orders", "refunds"]) == 0
    assert staging.tables == {"orders": 100, "refunds": 12}
`,
};

const CODE_AFTER = {
  "jobs/guard.py": `"""Decides when an extract is too small to trust."""
from statistics import median

FLOOR = 0.5  # of the last 7 days' median


def too_few(rows, history):
    if len(history) < 7:
        return False
    return rows < FLOOR * median(history[-7:])
`,
  "jobs/extract.py": `"""Reads new partner rows and writes them to the staging tables."""
import logging

from jobs.guard import too_few

log = logging.getLogger(__name__)


class TooFewRows(Exception):
    pass


def extract_entity(source, staging, entity):
    rows = source.read(entity)
    if too_few(len(rows), staging.history(entity)):
        raise TooFewRows(f"{entity}: {len(rows)} rows")
    staging.write(entity, rows)
    return len(rows)


def main(source, staging, entities):
    failed = []
    for entity in entities:
        try:
            extract_entity(source, staging, entity)
        except Exception as e:
            log.warning("%s failed: %s", entity, e)
            failed.append(entity)
    if failed:
        log.error("failed entities: %s", ", ".join(failed))
    return 1 if failed else 0
`,
  "tests/test_extract.py": `import pytest

from jobs.extract import TooFewRows, extract_entity, main


def test_loads_every_entity(source, staging):
    assert main(source, staging, ["orders", "refunds"]) == 0
    assert staging.tables == {"orders": 100, "refunds": 12}


def test_a_small_extract_is_not_written(source, staging):
    staging.seed_history("orders", [100] * 7)
    source.rows["orders"] = 40
    with pytest.raises(TooFewRows):
        extract_entity(source, staging, "orders")
    assert "orders" not in staging.tables


def test_one_failure_does_not_stop_the_others(source, staging):
    source.broken.add("orders")
    assert main(source, staging, ["orders", "refunds"]) == 1
    assert staging.tables == {"refunds": 12}
`,
};

// The step's cards: [id, file, the text its line holds, in the session?, kind, title, text, links, who].
const CARDS = [
  ["n1", "Plan.md", "Step 2 [build]: Per-entity extract", true, "why", "Build, not quick", "One wrong rule here sends bad numbers to every dashboard, so it gets a design and a review.", ["n2"], "session-plan"],
  ["n2", "design/extract.md", "## Row-count guard", true, "decision", "Half of the 7-day median", "You chose the median over the mean: one huge day would raise the mean and quarantine the normal days after it.", ["n4"], "user"],
  ["n3", "Implementation.md", "1. One entity fails at 02:00", true, "decision", "Go on, then fail at the end", "You chose this so refunds stay fresh when orders break. The exit code still tells the scheduler.", ["n6"], "user"],
  ["n4", "jobs/guard.py", "return rows < FLOOR * median", false, "core", "The whole rule is this line", "Below half of the last 7 runs is too few. With a history of 100 rows a day, 40 stops and 50 passes.", ["n5"], "session-executor"],
  ["n5", "jobs/extract.py", "if too_few(len(rows)", false, "yours", "You put the guard before the write", "In your second move. After the write, a bad extract would already be in staging when the guard spoke.", ["n7"], "session-executor"],
  ["n6", "jobs/extract.py", "except Exception as e:", false, "risk", "Catches everything on purpose", "A typo in the code also ends up here and only shows as a failed entity. The log line names the error.", ["n8"], "session-executor"],
  ["n7", "tests/test_extract.py", 'assert "orders" not in staging.tables', false, "note", "Proves nothing was written", "Without this line the test passes even when the guard runs after the write.", [], "session-executor"],
  ["n8", "tests/test_extract.py", 'assert staging.tables == {"refunds": 12}', false, "core", "R2.2 in one assert", "orders is broken, refunds is loaded, and the run returns 1.", [], "session-executor"],
];

const git = (root, ...args) => execFileSync("git", ["-C", root, "-c", "user.name=demo", "-c", "user.email=demo@localhost", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" });

const put = (dir, files) => {
  for (const [rel, text] of Object.entries(files)) {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
};

const write = (root, name, files) => put(join(root, ".claude", "sessions", name), files);

/** The stories' last day was 2026-11-20: move every date so that it is yesterday. */
function recent(files) {
  const day = 86_400_000;
  const by = Math.floor((Date.now() - Date.parse("2026-11-20T00:00:00Z")) / day) - 1;
  return Object.fromEntries(Object.entries(files).map(([k, t]) => [k, t.replace(/\b2026-1[01]-\d\d\b/g, (d) => new Date(Date.parse(`${d}T00:00:00Z`) + by * day).toISOString().slice(0, 10))]));
}

/** The agent's turn: `waiting` at review (the demo's state), or at work (one of the screenshots). */
export function demoTurn(root, waiting = true) {
  const at = new Date(Date.now() - (waiting ? 4 * 60_000 : 20_000)).toISOString();
  const texts = ["Write the guard with you", "Put the guard before the write", "Go on after a failed entity", "Run the tests", "Reread the diff and leave cards"];
  const turn = {
    version: 1, at, conversation: "7d1f0c52-demo", session: "landing-pipeline", step: "P2/S2", stage: waiting ? "REVIEW" : "BUILD",
    rules: waiting
      ? { ok: true, stage: "REVIEW", required_now: ["commit"], message: "The user reviews the batch and says \"commit\".", valid_next_events: ["commit"] }
      : { ok: true, stage: "BUILD", required_now: [], message: "Build the step and run the tests.", valid_next_events: ["done", "fail"] },
    plan: texts.map((text, i) => ({ text, state: waiting || i < 2 ? "done" : i === 2 ? "now" : "todo" })),
    wrap: waiting ? { recap: "The guard and the entity loop are in: **3 files, 6/6 tests**. One card marks a risk in `jobs/extract.py`.", next: ["commit", "explain the guard", "change <what>"], tests: "6/6 pass", at } : null,
    interrupted: false,
  };
  put(join(root, ".claude", "sessions", ".state", "landing-pipeline"), { "turn.json": JSON.stringify({ ...turn, turns: { [turn.conversation]: turn } }, null, 1) });
}

/** Creates the demo workspace and returns its root: a git repo with two sessions, code, cards and a turn. */
export function makeDemo(root = join(mkdtempSync(join(tmpdir(), "session-ui-demo-")), "landing-pipeline")) {
  const landing = recent(LANDING);
  write(root, "landing-pipeline", landing);
  write(root, "docs-refresh", DOCS);
  put(root, { ...CODE_BEFORE, ".gitignore": ".claude/sessions/.state/\n" });
  const files = { ...CODE_BEFORE, ...CODE_AFTER };
  const notes = CARDS.map(([id, file, hold, inSession, kind, title, text, links, who]) => {
    const line = (inSession ? landing : files)[file].split("\n").findIndex((l) => l.includes(hold)) + 1;
    if (!line) throw new Error(`demo card ${id}: no line in ${file} holds "${hold}"`);
    return {
      id, file, line, side: "new", anchor: (inSession ? landing : files)[file].split("\n")[line - 1].trim().slice(0, 120), title, kind, text, who, stale: false, at: new Date().toISOString(),
      weight: kind === "core" ? "core" : kind === "risk" ? "attention" : "minor", flags: kind === "risk" ? ["error"] : [],
      links: links.map((to) => ({ to, label: CARDS.find((c) => c[0] === to)[5] })), ...(inSession ? { in: "session" } : {}),
    };
  });
  write(root, "landing-pipeline", {
    "notes/P2-S2.json": JSON.stringify({
      version: 1, step: "P2/S2", repo: ".", next_id: notes.length + 1, commits: [], committed: [], notes, route: notes.map((n) => n.id),
      brief: "The extract now runs each entity on its own. A row-count guard stops an extract that is far smaller than usual before it is written. One failed entity no longer stops the others, and the run still ends with an error.",
      order: [{ file: "jobs/guard.py", why: "the rule itself" }, { file: "jobs/extract.py", why: "where the rule is used" }, { file: "tests/test_extract.py", why: "what is proved" }],
    }, null, 1),
  });
  demoTurn(root);
  try {
    git(root, "init", "-q", "-b", "feature/landing");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "Land partner files by date");
  } catch {
    /* no git: the demo still opens, without changed files */
  }
  put(root, CODE_AFTER);
  // The files are older than the agent's last report, as after a real turn.
  const old = new Date(Date.now() - 10 * 60_000);
  for (const name of ["landing-pipeline", "docs-refresh"]) {
    const dir = join(root, ".claude", "sessions", name);
    for (const e of readdirSync(dir, { recursive: true })) utimesSync(join(dir, e), old, old);
  }
  return root;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(makeDemo(process.argv[2]));
