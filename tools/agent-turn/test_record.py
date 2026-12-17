#!/usr/bin/env python3
"""Tests for record.py: the session files the tool writes, and the edits it hands back. Run: python3 -m unittest test_record"""

import re
import tempfile
import unittest
from pathlib import Path

import record

PLAN = """# Plan — demo

**Goal:** g
**Mode:** batch

## Phase 1 — One
- [x] Step 1 [build]: first. Outcome 2026-01-01: 2/2 tests, commit aaa1111
- [~] Step 2 [build]: second — why: w
  - [x] 2.1 (agent) a
  - [~] 2.2 (agent) b
  - [ ] 2.3 (agent) c
- [ ] Step 3 [quick]: third — why quick: q

## Phase 2 — Two
- [ ] Step 1 [build]: later
"""

IMPL = """# Implementation (in progress) — demo

## Phase 1 / Step 2 [build] — second
Repo: .
Status: SPEC answered

### Code
- 2.1 `a.py` `f` (agent): x
"""


class Record(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp()) / "demo"
        self.dir.mkdir()
        (self.dir / "Plan.md").write_text(PLAN)
        (self.dir / "Implementation.md").write_text(IMPL)
        (self.dir / "Journal.md").write_text("# Journal — demo\n")

    def text(self, name):
        return (self.dir / name).read_text()

    def test_status_is_replaced_or_added(self):
        self.assertIsNone(record.set_status(self.dir, "P1/S2", "BUILD, task 2.2"))
        self.assertIn("Status: BUILD, task 2.2\n", self.text("Implementation.md"))
        (self.dir / "Implementation.md").write_text(IMPL.replace("Status: SPEC answered\n", ""))
        self.assertIsNone(record.set_status(self.dir, "P1/S2", "REVIEW"))
        self.assertIn("Repo: .\nStatus: REVIEW\n", self.text("Implementation.md"))

    def test_an_entry_it_cannot_find_is_handed_back(self):
        (self.dir / "Implementation.md").write_text("# I\n\n## Step 2 — an old heading\nStatus: SPEC\n")
        back = record.set_status(self.dir, "P1/S2", "REVIEW")
        self.assertRegex(back, r"^I could not set Status: REVIEW .*Do it yourself \(topic files\)\.$")
        self.assertIn("Status: SPEC", self.text("Implementation.md"))  # untouched

    def test_task_done_ticks_the_one_in_progress_and_starts_the_next(self):
        self.assertEqual(record.tick_tasks(self.dir, "P1/S2", "first"), (["2.2"], None))
        self.assertIn("  - [x] 2.2 (agent) b\n  - [~] 2.3 (agent) c\n", self.text("Plan.md"))
        self.assertEqual(record.tick_tasks(self.dir, "P1/S2", "all"), (["2.3"], None))
        self.assertEqual(record.tick_tasks(self.dir, "P1/S2", "all"), ([], None))
        self.assertIn("- [~] Step 2", self.text("Plan.md"))  # the step itself waits for the close

    def test_journal_line_is_written_once(self):
        self.assertIsNone(record.journal_line(self.dir, "P1/S2", "api", "a, b and c.", "9/9 tests", "paired (3 moves)"))
        self.assertIsNone(record.journal_line(self.dir, "P1/S2", "api", "again", "9/9 tests", "mode batch"))
        lines = self.text("Journal.md").splitlines()
        self.assertEqual(len(lines), 2)
        self.assertRegex(lines[1], r"^- \[\d{4}-\d\d-\d\d \d\d:\d\d\] code: \(api\) Phase 1/Step 2 \[build\] done: a, b and c; 9/9 tests; paired \(3 moves\)\.$")

    def test_close_archives_and_checks_off(self):
        self.assertIsNone(record.archive(self.dir, "P1/S2", "REVIEW, approved"))
        done = self.text("ImplementationDone.md")
        self.assertRegex(done, r"## \d{4}-\d\d-\d\d — Phase 1 / Step 2 \[build\] — second\nRepo: \.\nStatus: REVIEW, approved\n")
        self.assertEqual(self.text("Implementation.md"), "# Implementation (in progress) — demo\n\n" + record.EMPTY + "\n")
        self.assertRegex(record.archive(self.dir, "P1/S2", "x"), "^I could not archive")
        self.assertEqual(record.check_off(self.dir, "P1/S2", "9/9 tests, commit bbb2222"), [])
        self.assertRegex(self.text("Plan.md"), r"- \[x\] Step 2 \[build\]: second — why: w\. Outcome \d{4}-\d\d-\d\d: 9/9 tests, commit bbb2222\n")

    def test_a_finished_phase_moves_to_plan_done(self):
        (self.dir / "Plan.md").write_text(PLAN.replace("- [ ] Step 3", "- [x] Step 3"))
        said = record.check_off(self.dir, "P1/S2", "ok")
        self.assertEqual(said[0], "The phase is finished and moved to PlanDone.md.")
        self.assertIn("session index", said[1])  # a new PlanDone.md needs its index line
        plan, done = self.text("Plan.md"), self.text("PlanDone.md")
        self.assertNotIn("Phase 1", plan)
        self.assertIn("## Phase 2 — Two\n- [ ] Step 1", plan)
        self.assertTrue(done.startswith("# PlanDone — demo"))
        self.assertIn("## Phase 1 — One\n", done)
        self.assertIn("- [x] Step 3 [quick]", done)

    def test_where_names_the_lines_to_read(self):
        line = record.where(self.dir, "P1/S2")
        self.assertIn("Plan.md:8-11", line)
        self.assertIn("Implementation.md:3-8", line)
        self.assertEqual(record.where(self.dir, "P9/S9"), "")

    def test_a_file_changed_meanwhile_is_not_overwritten(self):
        real = record._read
        calls = []

        def racing(path):
            calls.append(path)
            text = real(path)
            return text + "x" if len(calls) > 1 else text  # changed between the read and the write

        record._read = racing
        try:
            back = record.set_status(self.dir, "P1/S2", "REVIEW")
        finally:
            record._read = real
        self.assertRegex(back, "changed while I wrote it")
        self.assertIn("Status: SPEC answered", self.text("Implementation.md"))


class Flow(unittest.TestCase):
    """One batch step through the command: ticks, Status, journal, close."""

    def test_a_step_from_go_to_closed(self):
        import json
        import os
        import subprocess
        import sys
        root = Path(tempfile.mkdtemp())
        s = root / ".claude" / "sessions" / "demo"
        (s / "design").mkdir(parents=True)
        (s / "Plan.md").write_text(PLAN.replace("- [ ] Step 3", "- [x] Step 3"))
        (s / "Implementation.md").write_text(IMPL)
        (s / "Journal.md").write_text("# Journal — demo\n")
        (s / "design" / "decisions.md").write_text("## Phase 1\nNone.\n")
        tool = Path(__file__).resolve().parent / "agent_turn.py"
        env = {**os.environ, "HOME": str(root / "home"), "SESSION_WORKFLOW_HOME": str(root / ".sw")}  # not the project: home is never searched

        def run(*a):
            r = subprocess.run([sys.executable, str(tool), "plan", "--session", "demo", "--conversation", "c",
                                "--step", "P1/S2", *a], cwd=root, env=env, capture_output=True, text=True)
            return r.stdout + r.stderr

        out = run("--stage", "BUILD", "--event", "task_done")
        self.assertIn("Ticked 2.2", out)
        self.assertIn("Status: BUILD, task 2.3", (s / "Implementation.md").read_text())
        self.assertIn("Plan.md:8-11", out)
        out = run("--stage", "BUILD", "--event", "task_done")
        out = run("--stage", "BUILD", "--event", "done", "--summary", "b and c", "--tests", "6/6 tests")
        self.assertIn("Journal line written.", out)
        self.assertIn("Status: REVIEW\n", (s / "Implementation.md").read_text())
        with (s / "Implementation.md").open("a") as f:
            f.write("\n### Report\nb and c.\n")
        self.assertIn("ok · P1/S2 REVIEW", run("--stage", "REVIEW", "--event", "batch_ready"))
        out = run("--stage", "REVIEW", "--event", "approved")
        self.assertIn("ok · P1/S2 CLOSE", out)
        out = run("--stage", "CLOSE", "--event", "closed")
        self.assertIn("Step checked off: 6/6 tests.", out)
        self.assertIn("moved to PlanDone.md", out)
        self.assertIn("Phase 1 / Step 2", (s / "ImplementationDone.md").read_text())
        self.assertNotIn("Phase 1", (s / "Plan.md").read_text())
        self.assertRegex((s / "PlanDone.md").read_text(), r"- \[x\] Step 2 \[build\]: second — why: w\. Outcome [\d-]+: 6/6 tests\n")
        self.assertEqual(json.loads((s / ".." / ".state" / "demo" / "turn.json").read_text())["rules"]["ok"], True)


if __name__ == "__main__":
    unittest.main()
