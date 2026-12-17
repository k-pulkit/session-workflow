#!/usr/bin/env python3
"""Tests for agent_turn.py. Run: python3 -m unittest test_agent_turn -v"""

import re
import contextlib
import io
import json
import os
import tempfile
import unittest
import time
import unittest.mock
from pathlib import Path
from unittest import mock

import agent_turn

PLAN_MD = "# Plan\n\n**Mode:** batch\n\n## Phase 2 — x\n- [~] Step 2 [build]: the command\n- [ ] Step 3 [quick]: docs\n"


def make_session(root, name, plan_md=PLAN_MD):
    folder = root / ".claude" / "sessions" / name
    folder.mkdir(parents=True)
    (folder / "Plan.md").write_text(plan_md)
    return folder


def turn_of(folder):
    """Where agent_turn.py writes a session folder's turn.json: <sessions>/.state/<name>/turn.json."""
    sessions = next(p for p in folder.parents if p.name == "sessions")
    return sessions / ".state" / folder.relative_to(sessions) / "turn.json"


def make_git(repo, branch):
    (repo / ".git").mkdir(parents=True)
    (repo / ".git" / "HEAD").write_text(f"ref: refs/heads/{branch}\n")


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        # Settings come from a temp folder, never the real ~/.session-workflow.
        patch = unittest.mock.patch.dict(os.environ, {"SESSION_WORKFLOW_HOME": str(self.root / ".sw")})
        patch.start()
        self.addCleanup(patch.stop)

    def run_cmd(self, *argv, cwd=None, env=None):
        """(exit code, stdout, stderr) of one agent-turn call."""
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = agent_turn.main(list(argv), cwd=cwd or self.root, env={"CLAUDE_CODE_SESSION_ID": "chat-1"}
                                   if env is None else env)
        return code, out.getvalue(), err.getvalue()


class Command(Base):
    """One repo on branch `feat/x` with its own session folder."""

    def setUp(self):
        super().setUp()
        make_git(self.root, "feat/x")
        self.session = make_session(self.root, "feat/x")
        self.turn = turn_of(self.session)
        self.turn.parent.mkdir(parents=True)  # tests write turn.json by hand before any command

    def state(self):
        return json.loads(self.turn.read_text())

    def page(self):
        """The phase's decision page, which batch and loop need before "go"."""
        (self.session / "design").mkdir(exist_ok=True)
        (self.session / "design" / "decisions.md").write_text("# Decisions\n\n## Phase 2 — x\nNo choices for you.\n")

    def focus(self, phase, step, extra=""):
        """Puts Plan.md's [~] on Phase `phase` / Step `step`, as session-plan does before a step is reported."""
        text = PLAN_MD.replace("[~]", "[ ]") + extra
        lines, ph = [], None
        for line in text.splitlines():
            if line.startswith("## Phase "):
                ph = line.split()[2]
            if ph == str(phase) and line.startswith(f"- [ ] Step {step} "):
                line = line.replace("- [ ]", "- [~]", 1)
            lines.append(line)
        (self.session / "Plan.md").write_text("\n".join(lines) + "\n")

    def states(self):
        return [item["state"] for item in self.state()["plan"]]

    def test_old_turn_json_is_read_and_the_write_goes_to_state(self):
        old = self.session / "turn.json"
        self.run_cmd("plan", "a", "b", "--step", "P2/S2")
        self.turn.replace(old)  # as a version before the move left it
        code, out, _ = self.run_cmd("show")
        self.assertIn("[ ] b", out)
        self.run_cmd("plan", "--advance")
        self.assertEqual(self.states(), ["done", "now"])  # the old file's items, moved on, now in .state/
        self.assertTrue(old.exists())  # never deleted

    def test_plan_writes_turn_json_with_rules(self):
        code, out, _ = self.run_cmd("plan", "write it", "tests", "install", "--step", "P2/S2", "--stage", "build")
        self.assertEqual(code, 0)
        self.assertEqual(out.splitlines()[0], f"agent-turn {self.session}")
        s = self.state()
        self.assertEqual((s["version"], s["session"], s["step"], s["stage"]), (1, "feat/x", "P2/S2", "BUILD"))
        self.assertEqual(s["conversation"], "chat-1")
        self.assertRegex(s["at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertEqual(s["plan"], [{"text": "write it", "state": "now"}, {"text": "tests", "state": "todo"},
                                     {"text": "install", "state": "todo"}])
        self.assertEqual((s["wrap"], s["interrupted"]), (None, False))
        # Mode batch and type build come from Plan.md: no pair items, so BUILD waits on done or fail.
        self.assertTrue(s["rules"]["ok"])
        self.assertEqual(s["rules"]["valid_next_events"], ["done", "fail"])
        self.assertEqual([p.name for p in self.session.iterdir() if p.name.startswith(".turn-")], [])

    def test_event_moves_the_stage_and_type_comes_from_plan_md(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC", "--event", "go")
        self.assertEqual((self.state()["stage"], self.state()["rules"]["error"]), (None, "decisions_missing"))
        self.page()
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC", "--event", "go")
        self.assertEqual(self.state()["stage"], "BUILD")
        self.focus(2, 3)
        self.run_cmd("plan", "a", "--step", "P2/S3", "--stage", "BUILD", "--event", "done")
        self.assertEqual((self.state()["stage"], self.state()["rules"]["required_now"]), ("CLOSE", ["tests_pass"]))

    def test_open_pair_items_come_from_implementation_md(self):
        (self.session / "Plan.md").write_text(PLAN_MD.replace("batch", "pair"))
        impl = self.session / "Implementation.md"
        impl.write_text("## Phase 2 / Step 2 [build] — x\n### Code\n- `a.py` `f` (pair): body\n- `b.py` `g` (agent)\n")
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC", "--event", "go")
        self.assertEqual(self.state()["rules"]["required_now"], ["move (1 pair item open)"])
        impl.write_text(impl.read_text().replace("(pair)", "(pair, done)"))
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "BUILD", "--event", "done")
        self.assertEqual(self.state()["stage"], "REVIEW")

    def test_mode_pair_gets_its_own_instructions_at_every_stage(self):
        (self.session / "Plan.md").write_text(PLAN_MD.replace("batch", "pair"))
        for stage, head in (("SPEC", "# SPEC (mode pair)"), ("BUILD", "# BUILD (mode pair)"), ("REVIEW", "# REVIEW (mode pair)"), ("CLOSE", "# CLOSE")):
            self.assertIn(head, self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", stage)[1], stage)

    def test_spec_waits_on_go_once_the_design_is_written(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        self.assertEqual(self.state()["rules"]["required_now"], ["decision_page", "code_plan"])
        self.page()
        (self.session / "Implementation.md").write_text("## Phase 2 / Step 2 [build] — x\nStatus: SPEC answered\n### Code\n- `a.py` (agent)\n")
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        self.assertEqual(self.state()["rules"]["required_now"], ["go"])

    def test_guide_problem_names_what_stops_a_guide(self):
        skill = self.root / "skills" / "cognitune-guide"
        tool = self.root / "bin" / "cognitune"
        with mock.patch.object(agent_turn, "GUIDE_SKILL_DIRS", (str(skill),)):
            self.assertEqual(agent_turn.guide_problem(), "skill")
            skill.mkdir(parents=True)
            text = f"<!-- cognitune-skill-version: 0.12.6 (x) -->\n   \"{tool}\" guide import /tmp/g.json\n"
            (skill / "SKILL.md").write_text(text)
            self.assertEqual(agent_turn.guide_problem(), "old")  # it names a copy that is gone
            tool.parent.mkdir()
            for script, want in (("exit 1", "app"), ('[ "$1" = --version ] && echo 0.14.3; exit 0', "old"),
                                 ('[ "$1" = --version ] && echo 0.12.9; exit 0', None)):
                tool.write_text(f"#!/bin/sh\n{script}\n")
                tool.chmod(0o755)
                self.assertEqual(agent_turn.guide_problem(), want, script)

    def test_a_stages_instructions_come_once_and_help_gives_them_again(self):
        topics = self.root / "topics"
        topics.mkdir()
        for name in ("plan", "spec", "build", "close", "journal"):
            (topics / f"{name}.md").write_text(f"TOPIC {name} in <agent-turn>\n")
        with mock.patch.object(agent_turn, "TOPICS_DIR", topics):
            spec = ("plan", "--step", "P2/S2", "--stage", "SPEC")
            out = self.run_cmd(*spec)[1]
            self.assertIn(f"TOPIC spec in {self.root}", out)
            self.assertNotIn("TOPIC", self.run_cmd(*spec)[1])
            self.assertIn("TOPIC spec", self.run_cmd(*spec, env={"CLAUDE_CODE_SESSION_ID": "chat-2"})[1])
            self.assertIn("TOPIC plan", self.run_cmd("plan", "--stage", "PLAN")[1])
            self.assertIn("TOPIC spec", self.run_cmd(*spec, "--again")[1])  # the chat was summarised
            self.assertNotIn("TOPIC", self.run_cmd(*spec)[1])
            before = self.state()["turns"]["chat-1"]
            out = self.run_cmd("plan", "--topic", "journal")[1]
            self.assertIn("TOPIC journal", out)
            after = self.state()["turns"]["chat-1"]
            self.assertEqual((after["step"], after["stage"], after["plan"]), (before["step"], before["stage"], before["plan"]))
            self.assertIn("Topics: build, close, journal, plan, spec", self.run_cmd("plan", "--topic", "../nope")[1])
            # A call without step or stage looks again at what SPEC asked for.
            self.run_cmd(*spec)
            self.assertIn("decision_page", self.state()["rules"]["required_now"])
            self.page()
            self.run_cmd("plan", "write the page")
            self.assertNotIn("decision_page", self.state()["rules"]["required_now"])
            # Mode pair has its own skill text.
            plan = self.session / "Plan.md"
            plan.write_text(plan.read_text().replace("**Mode:** batch", "**Mode:** pair"))
            self.assertNotIn("TOPIC", self.run_cmd(*spec, env={"CLAUDE_CODE_SESSION_ID": "chat-3"})[1])

    def test_a_step_cannot_close_before_its_review(self):
        self.page()
        step = ("plan", "--step", "P2/S2")
        self.run_cmd(*step, "--stage", "SPEC", "--event", "go")
        self.run_cmd(*step, "--stage", "CLOSE", "--event", "closed")
        s = self.state()
        self.assertEqual((s["stage"], s["rules"]["error"]), ("BUILD", "not_reviewed"))
        self.run_cmd(*step, "--event", "done")
        self.run_cmd(*step, "--event", "approved")  # no report shown yet
        self.assertEqual(self.state()["rules"]["error"], "not_reviewed")
        (self.session / "Implementation.md").write_text("## Phase 2 / Step 2 [build] — x\nStatus: REVIEW\n### Report\nok\n")
        self.run_cmd(*step, "--stage", "REVIEW", "--event", "batch_ready")
        self.assertEqual(self.state()["rules"]["required_now"], ["user_review"])
        self.run_cmd(*step, "--stage", "REVIEW")  # the next turn opens with a plain report
        self.assertEqual(self.state()["rules"]["required_now"], ["user_review"])
        self.run_cmd(*step, "--event", "approved")
        self.assertEqual(self.state()["stage"], "CLOSE")
        self.run_cmd(*step, "--event", "closed")
        self.assertTrue(self.state()["rules"]["ok"])

    def test_a_steps_commits_are_those_since_go(self):
        import subprocess
        repo = self.root / "repo"
        session = make_session(repo, "feat/x")

        def git(*args):
            return subprocess.run(["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t", *args],
                                  check=True, capture_output=True, text=True).stdout.strip()

        def commit(name):
            (repo / name).write_text(name)
            git("add", name)
            git("commit", "-qm", name)
            return git("rev-parse", "--short", "HEAD")

        git("init", "-q", "-b", "feat/x")
        base = commit("old.py")
        (session / "design").mkdir()
        (session / "design" / "decisions.md").write_text("## Phase 2\nNone.\n")
        step = ("plan", "--step", "P2/S2", "--stage")
        self.run_cmd(*step, "SPEC", "--event", "go", cwd=repo)
        notes = session / "notes" / "P2-S2.json"
        self.assertEqual(json.loads(notes.read_text())["base"], base)
        self.run_cmd(*step, "BUILD", "--event", "task_done", cwd=repo)  # nothing committed yet: nothing stamped
        self.assertEqual(json.loads(notes.read_text())["commits"], [])
        made = [commit("a.py"), commit("b.py")]
        out = self.run_cmd(*step, "BUILD", "--event", "done", cwd=repo)[1]
        self.assertEqual(json.loads(notes.read_text())["commits"], made)
        self.assertIn(f"{base}..HEAD", out)

    def test_each_task_needs_its_own_commit_asked_once(self):
        import subprocess
        repo = self.root / "repo"
        session = make_session(repo, "feat/x")
        plan = session / "Plan.md"
        plan.write_text(plan.read_text().replace("the command\n", "the command\n  - [x] 2.1 a\n  - [x] 2.2 b\n"))
        (session / "design").mkdir()
        (session / "design" / "decisions.md").write_text("## Phase 2\nNone.\n")

        def git(*args):
            subprocess.run(["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t", *args], check=True, capture_output=True)

        git("init", "-q", "-b", "feat/x")
        git("commit", "-q", "--allow-empty", "-m", "start")
        step = ("plan", "--step", "P2/S2", "--stage", "BUILD", "--event")
        self.assertIn("ok", self.run_cmd(*step, "go", cwd=repo)[1].split("\n")[1])  # "go" with the stage it leads to
        git("commit", "-q", "--allow-empty", "-m", "both tasks")
        self.assertIn("NOT OK (not_committed): 2 tasks of P2/S2 ticked, 1 commit", self.run_cmd(*step, "done", cwd=repo)[1])
        self.assertIn("ok · P2/S2 REVIEW", self.run_cmd(*step, "done", cwd=repo)[1])  # once, never a trap

    def test_loop_takes_one_commit_for_the_whole_step(self):
        import subprocess
        repo = self.root / "repo"
        session = make_session(repo, "feat/x")
        plan = session / "Plan.md"
        plan.write_text(plan.read_text().replace("batch", "loop").replace("the command\n", "the command\n  - [ ] 2.1 a\n  - [ ] 2.2 b\n"))
        (session / "Journal.md").write_text("# Journal\n")
        (session / "design").mkdir()
        (session / "design" / "decisions.md").write_text("## Phase 2\nNone.\n")

        def git(*args):
            subprocess.run(["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t", *args], check=True, capture_output=True)

        git("init", "-q", "-b", "feat/x")
        git("commit", "-q", "--allow-empty", "-m", "start")
        step = ("plan", "--step", "P2/S2", "--stage", "BUILD", "--event")
        self.assertIn("as one piece: tasks 2.1, 2.2", self.run_cmd(*step, "go", cwd=repo)[1])
        # "done" ticks the open tasks itself, and writes the journal line from summary and tests.
        out = self.run_cmd(*step, "done", "--summary", "a and b", "--tests", "4/4 tests", cwd=repo)[1]
        self.assertIn("ok · P2/S2 REVIEW", out)
        self.assertIn("Ticked 2.1, 2.2", out)
        self.assertNotIn("[ ] 2.", plan.read_text())
        self.assertRegex((session / "Journal.md").read_text(), r"code: Phase 2/Step 2 \[build\] done: a and b; 4/4 tests; mode loop\.")

    def test_go_at_build_still_needs_the_decision_page(self):
        out = self.run_cmd("plan", "--step", "P2/S2", "--stage", "BUILD", "--event", "go")[1]
        self.assertIn("NOT OK (decisions_missing)", out)

    def test_the_answer_says_which_task_is_next(self):
        plan = self.session / "Plan.md"
        plan.write_text(plan.read_text().replace("the command\n", "the command\n  - [x] 2.1 a\n  - [~] 2.2 b\n  - [ ] 2.3 c\n"))
        out = self.run_cmd("plan", "--step", "P2/S2", "--stage", "BUILD")[1]
        self.assertIn("P2/S2 BUILD (task 2.2, 1 of 3 done)", out)
        self.assertIn("Build task 2.2", out)

    def test_more_batches_keeps_a_commit_at_review(self):
        plan = self.session / "Plan.md"
        plan.write_text(plan.read_text().replace("**Mode:** batch", "**Mode:** pair"))
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "REVIEW", "--event", "commit", "--more-batches")
        self.assertEqual(self.state()["stage"], "REVIEW")
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "REVIEW", "--event", "commit")
        self.assertEqual(self.state()["stage"], "CLOSE")

    def test_guides_on_needs_a_guide_link_at_batch_ready_only_with_the_skill(self):
        plan = self.session / "Plan.md"
        plan.write_text(plan.read_text().replace("\n", "\n**Guides:** cognitune\n", 1))
        skills = self.root / "skills"
        with mock.patch.object(agent_turn, "GUIDE_SKILL_DIRS", (str(skills / "cognitune-guide"),)), \
                mock.patch.object(agent_turn, "setting", lambda k: False):  # notes off: this test is about the guide
            review = ("plan", "a", "--step", "P2/S2", "--stage", "REVIEW", "--event", "batch_ready")
            (self.session / "Implementation.md").write_text("## Phase 2 / Step 2 [build] — x\nStatus: REVIEW\n### Report\nok\n")
            # No skill installed: no guide is asked for, and the nudge with the link comes once per chat.
            _, out, _ = self.run_cmd(*review)
            self.assertTrue(self.state()["rules"]["ok"])
            self.assertIn("No guide required", self.state()["rules"]["message"])
            self.assertIn("settings#skills", out)
            self.assertIn("npx cognitune", out)
            self.assertNotIn("settings#skills", self.run_cmd(*review)[1])
            (skills / "cognitune-guide").mkdir(parents=True)
            (skills / "cognitune-guide" / "SKILL.md").write_text("x")
            self.run_cmd(*review)
            self.assertEqual(self.state()["rules"].get("error"), "guide_missing")
            self.run_cmd(*review, "--guide", "http://127.0.0.1:4797/g/1")
            self.assertTrue(self.state()["rules"]["ok"])
            self.run_cmd(*review, "--guide", "skip")
            self.assertTrue(self.state()["rules"]["ok"])
            # No Guides line: nothing changes.
            plan.write_text(plan.read_text().replace("**Guides:** cognitune\n", ""))
            self.run_cmd(*review)
            self.assertTrue(self.state()["rules"]["ok"])

    def test_a_step_not_in_focus_is_refused_until_it_is_marked(self):
        code, out, _ = self.run_cmd("plan", "a", "--step", "P2/S3", "--stage", "BUILD")
        self.assertEqual(code, 0)  # stored, never raised: the agent's work goes on
        r = self.state()["rules"]
        self.assertEqual((r["ok"], r["error"], r["stage"]), (False, "not_in_focus", "BUILD"))
        self.assertIn("the step in focus is P2/S2", r["message"])
        self.assertIn("NOT OK (not_in_focus)", out)
        self.run_cmd("plan", "a", "--step", "P2/S3", "--stage", "CLOSE")  # CLOSE: the step may be [x] already
        self.assertNotEqual(self.state()["rules"].get("error"), "not_in_focus")
        self.run_cmd("plan", "a", "--step", "p2/s2", "--stage", "BUILD")  # case does not matter
        self.assertTrue(self.state()["rules"]["ok"])
        (self.session / "Plan.md").write_text(PLAN_MD.replace("[~]", "[ ]"))
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        self.assertIn("no step is in focus", self.state()["rules"]["message"])
        (self.session / "Plan.md").write_text(PLAN_MD.replace("[~] Step 2", "[x] Step 2"))
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "BUILD", "--event", "done")  # already checked off
        self.assertNotEqual(self.state()["rules"].get("error"), "not_in_focus")
        (self.session / "Plan.md").write_text(PLAN_MD.replace("[~]", "[ ]"))
        self.run_cmd("plan", "a", "--step", "S2", "--stage", "BUILD")  # a phase-less id is not checked
        self.assertNotEqual(self.state()["rules"].get("error"), "not_in_focus")

    def test_rules_error_is_stored_not_raised(self):
        code, out, _ = self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC", "--event", "commit")
        self.assertEqual(code, 0)
        self.assertEqual((self.state()["rules"]["ok"], self.state()["rules"]["error"]), (False, "bad_event"))
        # A refused first call stores no step or stage: nothing good came before it.
        self.assertEqual((self.state()["step"], self.state()["stage"]), (None, None))
        self.assertIn("NOT OK (bad_event)", out)
        with mock.patch("workflow_next.step", side_effect=RuntimeError("boom")):
            self.assertEqual(self.run_cmd("plan", "a", "--stage", "BUILD")[0], 0)
        self.assertEqual(self.state()["rules"]["error"], "rules_failed")

    def test_a_refused_call_keeps_the_last_good_step_and_stage(self):
        self.page()
        self.run_cmd("plan", "a", "b", "--step", "P2/S2", "--stage", "SPEC")
        self.run_cmd("plan", "--step", "P2/S2", "--stage", "BUILD", "--event", "approved")  # does not fit BUILD
        s = self.state()
        self.assertEqual((s["step"], s["stage"], s["rules"]["error"]), ("P2/S2", "SPEC", "bad_event"))
        self.assertEqual(self.states(), ["now", "todo"])  # the task list is kept
        self.run_cmd("plan", "--step", "P2/S3", "--stage", "BUILD")  # not_in_focus
        s = self.state()
        self.assertEqual((s["step"], s["stage"], s["rules"]["error"]), ("P2/S2", "SPEC", "not_in_focus"))
        self.run_cmd("plan", "--step", "P2/S2", "--stage", "SPEC", "--event", "go")
        self.assertEqual((self.state()["stage"], self.state()["rules"]["ok"]), ("BUILD", True))

    def test_no_event_ticks_the_list(self):
        # Phase 52: only advance, done and now change the list; move_done records the move, nothing more.
        (self.session / "Plan.md").write_text(PLAN_MD.replace("**Mode:** batch", "**Mode:** pair"))
        self.run_cmd("plan", "m1", "m2", "m3", "--step", "P2/S2", "--stage", "BUILD")
        self.run_cmd("plan", "--event", "move_done", "--open-pair-items", "1")
        self.assertEqual(self.states(), ["now", "todo", "todo"])
        self.run_cmd("plan", "--advance", "--event", "move_done", "--open-pair-items", "1")  # the agent ticks it
        self.assertEqual(self.states(), ["done", "now", "todo"])
        self.run_cmd("plan", "--event", "undo", "--open-pair-items", "1")
        self.assertEqual(self.states(), ["done", "now", "todo"])

    def test_plan_answers_in_one_line_and_list_adds_the_items(self):
        code, out, _ = self.run_cmd("plan", "a", "b", "--step", "P2/S2", "--stage", "SPEC")
        lines = out.strip().splitlines()
        self.assertEqual(code, 0)
        self.assertTrue(lines[0].startswith("agent-turn "))  # the plugin reads the session path here
        self.assertRegex(lines[1], r"^ok · P2/S2 SPEC · required now: .+ · next: go$")
        self.assertIn("decision page", lines[3])  # then what to do now
        _, out, _ = self.run_cmd("plan", "--advance")
        self.assertEqual(len(out.strip().splitlines()), 2, out)  # no stage in the call: one line, nothing repeated
        _, out, _ = self.run_cmd("plan", "--start", "2", "--list")
        self.assertIn("[x] a", out)
        self.assertIn("[>] b", out)

    def test_a_plan_call_never_repeats_the_last_recap(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        _, out, _ = self.run_cmd("wrap", "--recap", "rotated the key", "--next", "go")
        self.assertIn("Next: go", out)
        _, out, _ = self.run_cmd("plan", "--advance")
        self.assertNotIn("rotated the key", out)
        self.assertNotIn("Next:", out)

    def test_no_step_in_focus_names_the_next_one(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        (self.session / "Plan.md").write_text(PLAN_MD.replace("- [~] Step 2", "- [x] Step 2"))  # the step closed
        _, out, _ = self.run_cmd("wrap", "--recap", "closed", "--next", "pick")
        self.assertIn("pick a step (P2/S3 next)", out)
        self.assertNotIn("? ?", out)
        (self.session / "Plan.md").write_text(PLAN_MD.replace("- [~] Step 2", "- [x] Step 2").replace("- [ ] Step 3", "- [x] Step 3"))
        _, out, _ = self.run_cmd("wrap", "--recap", "all done", "--next", "stop")
        self.assertIn("no open step", out)

    def test_a_refused_call_is_one_not_ok_line(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        _, out, _ = self.run_cmd("plan", "--event", "commit")
        line = out.strip().splitlines()[-1]
        self.assertTrue(line.startswith("NOT OK (bad_event): "), out)
        self.assertIn("Send: go", line)

    def test_plan_stage_clears_the_step_and_runs_no_rules(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        code, out, _ = self.run_cmd("plan", "draft phase 3", "--stage", "plan")
        s = self.state()
        self.assertEqual((code, s["step"], s["stage"], s["rules"]), (0, None, "PLAN", None))
        self.assertIn("ok · PLAN", out)
        self.run_cmd("plan", "--stage", "PLAN", "--event", "go")
        s = self.state()
        self.assertEqual((s["stage"], s["rules"]["error"]), ("PLAN", "bad_event"))
        self.run_cmd("wrap", "--recap", "r", "--next", "approved")  # no step: planning between phases is kept
        self.assertEqual(self.state()["stage"], "PLAN")

    def test_wrap_drops_a_step_that_is_no_longer_in_focus(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "SPEC")
        self.run_cmd("wrap", "--recap", "r", "--next", "go")
        self.assertEqual((self.state()["step"], self.state()["stage"]), ("P2/S2", "SPEC"))
        (self.session / "Plan.md").write_text(PLAN_MD.replace("[~] Step 2", "[x] Step 2"))
        _, out, _ = self.run_cmd("wrap", "--recap", "r", "--next", "next step")
        s = self.state()
        self.assertEqual((s["step"], s["stage"], s["rules"]), (None, None, None))
        self.assertNotIn("P2/S2", out.splitlines()[1])
        self.run_cmd("plan", "a", "--step", "S9")  # a phase-less id is not compared with Plan.md
        self.run_cmd("wrap", "--recap", "r", "--next", "go")
        self.assertEqual(self.state()["step"], "S9")

    def test_now_and_done_flags(self):
        self.run_cmd("plan", "a", "b", "c", "d", "--now", "2", "--done", "4")
        self.assertEqual(self.states(), ["done", "now", "todo", "done"])

    def test_advance_and_done_all_keep_step_stage_and_rules(self):
        self.run_cmd("plan", "a", "b", "c", "--step", "P2/S2", "--stage", "BUILD")
        before = self.state()
        self.assertEqual(self.run_cmd("plan", "--advance")[0], 0)
        self.assertEqual(self.states(), ["done", "now", "todo"])
        self.assertEqual([self.state()[k] for k in ("step", "stage", "rules")],
                         [before[k] for k in ("step", "stage", "rules")])
        self.run_cmd("plan", "--advance")
        self.run_cmd("plan", "--advance")
        self.assertEqual(self.states(), ["done", "done", "done"])
        self.run_cmd("plan", "x", "y")
        self.run_cmd("plan", "--done-all")
        self.assertEqual(self.states(), ["done", "done"])

    def test_wrap_then_new_plan_clears_wrap_and_interrupted(self):
        self.run_cmd("plan", "a", "--step", "P2/S2", "--stage", "BUILD")
        code, out, _ = self.run_cmd("wrap", "--recap", "built it", "--next", "commit", "show diff",
                                    "--tests", "12 passed")
        self.assertEqual(code, 0)
        wrap = self.state()["wrap"]
        self.assertEqual((wrap["recap"], wrap["next"], wrap["tests"]), ("built it", ["commit", "show diff"], "12 passed"))
        self.assertIn("at", wrap)
        self.assertEqual(self.state()["plan"][0]["text"], "a")
        self.assertIn("Next: commit | show diff", out)
        self.run_cmd("interrupt")
        self.run_cmd("plan", "b")
        self.assertEqual((self.state()["wrap"], self.state()["interrupted"], self.state()["step"]),
                         (None, False, "P2/S2"))

    def test_interrupt_marks_own_state_only(self):
        self.assertEqual(self.run_cmd("interrupt")[0], 2)
        self.assertFalse(self.turn.exists())
        self.run_cmd("plan", "a")
        self.assertEqual(self.run_cmd("interrupt", "--conversation", "chat-2")[0], 2)
        self.assertFalse(self.state()["interrupted"])
        code, out, _ = self.run_cmd("interrupt")
        self.assertEqual(code, 0)
        self.assertTrue(self.state()["interrupted"])
        self.assertIn("INTERRUPTED", out)

    def test_show_prints_and_writes_nothing(self):
        code, out, _ = self.run_cmd("show")
        self.assertEqual((code, out.strip()), (0, "[feat/x] no turn reported yet"))
        self.assertFalse(self.turn.exists())
        self.run_cmd("plan", "a", "b", "--step", "P2/S2", "--stage", "BUILD")
        before = self.turn.read_bytes()
        code, out, _ = self.run_cmd("show")
        self.assertEqual(code, 0)
        self.assertIn("[feat/x] P2/S2 BUILD", out)
        self.assertIn("[>] a", out)
        self.assertNotIn("agent-turn ", out)
        self.assertEqual(self.turn.read_bytes(), before)

    def test_newer_version_is_refused_and_never_overwritten(self):
        newer = json.dumps({"version": 2, "conversation": "chat-1", "plan": [{"text": "a", "state": "now"}]})
        self.turn.write_text(newer)
        for argv in (["show"], ["plan", "fresh"], ["plan", "--advance"], ["wrap", "--recap", "r", "--next", "n"],
                     ["interrupt"]):
            code, out, err = self.run_cmd(*argv)
            self.assertEqual((code, out), (1, ""), argv)
            self.assertIn("version 2, newer than this command", err)
            self.assertEqual(self.turn.read_text(), newer, argv)

    def test_step_change_without_stage_starts_at_the_types_first_stage(self):
        self.run_cmd("plan", "a", "--step", "P2/S1", "--stage", "REVIEW")
        self.run_cmd("plan", "b", "--step", "P2/S2")
        self.assertEqual((self.state()["stage"], self.state()["rules"]["stage"]), ("SPEC", "SPEC"))
        self.assertEqual(self.state()["rules"]["required_now"], ["decision_page", "code_plan"])
        self.focus(2, 3)
        self.run_cmd("plan", "c", "--step", "P2/S3")  # a quick step
        self.assertEqual((self.state()["stage"], self.state()["rules"]["ok"]), ("BUILD", True))
        self.focus(9, 9, "\n## Phase 9 — y\n- [ ] Step 9 [spike]: try\n")
        self.run_cmd("plan", "d", "--step", "P9/S9", "--type", "spike")
        self.assertEqual(self.state()["stage"], "BUILD")
        self.run_cmd("plan", "e", "--step", "P9/S9", "--type", "spike", "--event", "timebox_up")  # same step: the stage is kept
        self.assertEqual(self.state()["stage"], "CLOSE")

    def test_step_is_normalized_to_plan_md_form(self):
        self.focus(2, 3)
        self.run_cmd("plan", "a", "--step", "p2/s3 quick")
        self.assertEqual(self.state()["step"], "P2/S3")

    def test_wrap_values_may_start_with_a_dash(self):
        code, _, err = self.run_cmd("wrap", "--recap=--force fixed", "--next=-1 retry", "--next=go")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.state()["wrap"]["next"], ["-1 retry", "go"])

    def test_turn_json_gets_normal_file_permissions(self):
        self.run_cmd("plan", "a")
        umask = os.umask(0)
        os.umask(umask)
        self.assertEqual(self.turn.stat().st_mode & 0o777, 0o666 & ~umask)

    def test_unreadable_or_misshapen_file_is_replaced_by_the_next_plan(self):
        ok = {"version": 1, "conversation": "chat-1", "plan": [{"text": "old", "state": "now"}]}
        self.turn.write_text(json.dumps(ok))
        self.assertEqual(self.run_cmd("show")[0], 0)
        for junk in ("{not json", "[1]", json.dumps({**ok, "version": "1"}), json.dumps({**ok, "plan": "x"}),
                     json.dumps({**ok, "plan": ["x"]}), json.dumps({**ok, "plan": [{"text": "old"}]}),
                     json.dumps({**ok, "plan": [{"text": 1, "state": "now"}]}),
                     json.dumps({**ok, "rules": "x"}), json.dumps({**ok, "wrap": ["x"]}),
                     json.dumps({**ok, "stage": 3})):
            self.turn.write_text(junk)
            code, out, _ = self.run_cmd("show")
            self.assertEqual((code, out.strip()), (1, "[feat/x] turn state unreadable"), junk)
            self.assertEqual(self.run_cmd("plan", "--advance")[0], 2)
            self.assertEqual(self.run_cmd("plan", "fresh")[0], 0)
            self.assertEqual(self.state()["plan"], [{"text": "fresh", "state": "now"}])

    def test_conversation_from_flag_env_or_unknown(self):
        self.run_cmd("plan", "a", "--conversation", "other", env={"CLAUDE_CODE_SESSION_ID": "chat-1"})
        self.assertEqual(self.state()["conversation"], "other")
        self.run_cmd("plan", "a", env={"CLAUDE_CODE_SESSION_ID": "chat-1"})
        self.assertEqual(self.state()["conversation"], "chat-1")
        self.run_cmd("plan", "a", env={})
        self.assertEqual(self.state()["conversation"], "unknown")

    def test_second_conversation_starts_a_new_state(self):
        self.run_cmd("plan", "a", "b", "--step", "P2/S2", "--stage", "BUILD")
        code, _, err = self.run_cmd("plan", "--advance", "--conversation", "chat-2")
        self.assertEqual(code, 2)
        self.assertIn("full item list", err)
        self.assertEqual(self.state()["conversation"], "chat-1")
        self.run_cmd("wrap", "--recap", "r", "--next", "go", "--conversation", "chat-2")
        s = self.state()
        self.assertEqual((s["conversation"], s["plan"], s["step"], s["rules"]), ("chat-2", [], None, None))

    def test_two_conversations_interleaved_keep_their_own_plans(self):
        self.run_cmd("plan", "a1", "a2", "a3", "--step", "P2/S2", "--stage", "BUILD")
        self.run_cmd("plan", "b1", "b2", "--step", "P2/S2", "--stage", "SPEC", "--conversation", "chat-2")
        code, _, err = self.run_cmd("plan", "--advance")  # chat-1 advances its own plan, not chat-2's
        self.assertEqual(code, 0, err)
        s = self.state()
        self.assertEqual((s["conversation"], s["step"], self.states()), ("chat-1", "P2/S2", ["done", "now", "todo"]))
        self.assertEqual([i["state"] for i in s["turns"]["chat-2"]["plan"]], ["now", "todo"])
        self.run_cmd("wrap", "--recap", "r", "--next", "go", "--conversation", "chat-2")
        s = self.state()
        self.assertEqual((s["conversation"], s["stage"], s["wrap"]["recap"]), ("chat-2", "SPEC", "r"))
        self.assertEqual([i["state"] for i in s["turns"]["chat-1"]["plan"]], ["done", "now", "todo"])
        self.assertEqual(sorted(s["turns"]), ["chat-1", "chat-2"])
        self.assertNotIn("turns", s["turns"]["chat-1"])
        _, out, _ = self.run_cmd("show", "--conversation", "chat-1")
        self.assertIn("[>] a2", out)

    def test_at_most_five_turns_the_oldest_drops_out(self):
        for i in range(6):
            with mock.patch.object(agent_turn, "now_utc", return_value=f"2026-12-10T00:00:0{i}Z"):
                self.run_cmd("plan", "x", "--conversation", f"c{i}")
        self.assertEqual(sorted(self.state()["turns"]), ["c1", "c2", "c3", "c4", "c5"])
        with mock.patch.object(agent_turn, "now_utc", return_value="2026-12-10T00:00:09Z"):
            self.run_cmd("plan", "--advance", "--conversation", "c1")  # an update keeps the count at five
        self.assertEqual(sorted(self.state()["turns"]), ["c1", "c2", "c3", "c4", "c5"])

    def test_bad_input_exits_2_and_leaves_the_file_unchanged(self):
        self.assertEqual(self.run_cmd("plan")[0], 2)  # no items on a first call
        self.assertFalse(self.turn.exists())
        self.run_cmd("plan", "a", "b", "c")
        before = self.turn.read_bytes()
        for argv in (["plan", "x", "y", "z", "--now", "9"], ["plan", "--done", "0"], ["plan", "x", "--advance"],
                     ["plan", "x", "--type", "nope"], ["nope"]):  # a wrap with only a recap is fine since Phase 53
            self.assertEqual(self.run_cmd(*argv)[0], 2, argv)
            self.assertEqual(self.turn.read_bytes(), before, argv)

    def test_write_failure_exits_1(self):
        with mock.patch("os.replace", side_effect=OSError("disk full")):
            code, out, err = self.run_cmd("plan", "a")
        self.assertEqual((code, out), (1, ""))
        self.assertIn("disk full", err)
        self.assertEqual([p.name for p in self.session.iterdir()], ["Plan.md"])

    def test_first_write_in_a_git_repo_ignores_turn_json(self):
        ignore = self.root / ".claude" / "sessions" / ".gitignore"
        ignore.write_text("*.tmp")
        self.run_cmd("plan", "a")
        self.run_cmd("plan", "b")
        self.assertEqual(ignore.read_text(), "*.tmp\n.state/\n")


class NoteFileFromWorkspace(unittest.TestCase):
    """The MCP server's cwd can be a multi-repo workspace (not a repo); the session sits inside one repo."""

    def test_a_path_relative_to_the_session_repo_is_found_from_a_workspace_cwd(self):
        with tempfile.TemporaryDirectory() as t:
            ws = Path(t).resolve()
            repo = ws / "experiments" / "tool"
            (repo / ".git").mkdir(parents=True)
            (repo / ".git" / "HEAD").write_text("ref: refs/heads/main\n")
            (repo / "pkg").mkdir()
            (repo / "pkg" / "a.py").write_text("x = 1\n")
            sess = repo / ".claude" / "sessions" / "feature" / "x"
            sess.mkdir(parents=True)
            with self.assertRaises(agent_turn.Stop):
                agent_turn.note_file("pkg/a.py", ws)
            path, rel = agent_turn.note_file("pkg/a.py", ws, sess)
            self.assertEqual((path, rel), (repo / "pkg" / "a.py", "pkg/a.py"))
            # The workspace-relative form still works, and is stored relative to the file's repo.
            self.assertEqual(agent_turn.note_file("experiments/tool/pkg/a.py", ws, sess)[1], "pkg/a.py")
            with self.assertRaises(agent_turn.Stop):
                agent_turn.note_file("../../etc/passwd", ws, sess)


class Notes(Command):
    def note(self, payload, *extra):
        return self.run_cmd("note", "--json", json.dumps(payload), *extra)

    def notes(self):
        return json.loads((self.session / "notes" / "P2-S2.json").read_text())

    def test_settings_file_sets_the_cap_and_a_bad_value_falls_back(self):
        (self.root / "app.py").write_text("a\nb\n")
        (self.root / ".sw").mkdir()
        (self.root / ".sw" / "settings.json").write_text(json.dumps({"notes.cap": 1, "turn.keep": "many"}))
        _, out, _ = self.note({"notes": [{"file": "app.py", "line": 1, "text": "x"}, {"file": "app.py", "line": 2, "text": "y"}]})
        self.assertIn("over the cap of 1 notes per batch", out)
        self.assertEqual(agent_turn.setting("turn.keep"), agent_turn.MAX_TURNS)
        (self.root / ".sw" / "settings.json").write_text('{"turn.keep": 3.0}')
        self.assertEqual(agent_turn.setting("turn.keep"), 3)

    def test_note_json_from_a_file(self):
        (self.root / "app.py").write_text("a\n")
        payload = self.root / "n.json"
        payload.write_text(json.dumps({"notes": [{"file": "app.py", "line": 1, "text": "why"}], "brief": "B."}))
        self.assertEqual(self.run_cmd("note", "--json", f"@{payload}")[0], 0)
        self.assertEqual(self.notes()["brief"], "B.")

    def test_session_card_by_heading_kind_who_and_cross_step_link(self):
        (self.session / "design").mkdir()
        (self.session / "design" / "load.md").write_text("# Load\n\n## Failures\nEach entity alone.\n")
        _, out, _ = self.note({"notes": [
            {"in": "session", "file": "design/load.md", "heading": "failures", "kind": "risk", "who": "session-design",
             "title": "Zero rows fail", "text": "An empty extract raises.", "links": ["P3-S1#n2"]},
            {"in": "session", "file": "design/load.md", "heading": "Nope", "text": "x"},
            {"in": "session", "file": "../Plan.md", "line": 1, "text": "x"},
        ]})
        self.assertIn("refused: design/load.md: no heading 'Nope'", out)
        self.assertIn("outside the session folder", out)
        (n,) = self.notes()["notes"]
        self.assertEqual((n["in"], n["file"], n["line"], n["anchor"], n["kind"], n["weight"], n["who"]),
                         ("session", "design/load.md", 3, "## Failures", "risk", "attention", "session-design"))
        self.assertEqual(n["links"], [{"to": "P3-S1#n2", "label": ""}])

    def test_heading_ambiguous_fenced_or_written_with_hashes(self):
        lines = ["# T", "## Design", "```", "# not heading", "```", "### Notes", "### Notes"]
        self.assertEqual(agent_turn.heading_line(lines, "## Design"), 2)
        self.assertIsNone(agent_turn.heading_line(lines, "not heading"))
        with self.assertRaises(agent_turn.Stop) as e:
            agent_turn.heading_line(lines, "Notes")
        self.assertIn("2 headings 'Notes' (lines 6, 7): give `line`", str(e.exception))

    def test_rewrite_with_weight_only_rederives_the_kind(self):
        (self.root / "app.py").write_text("a\n")
        self.note({"notes": [{"file": "app.py", "line": 1, "text": "x", "kind": "core"}]})
        self.note({"notes": [{"id": "n1", "weight": "attention"}]})
        n = self.notes()["notes"][0]
        self.assertEqual((n["kind"], n["weight"]), ("risk", "attention"))

    def test_old_weight_reads_as_kind_and_session_cards_skip_the_cap(self):
        (self.root / "app.py").write_text("a\n")
        (self.root / ".sw").mkdir()
        (self.root / ".sw" / "settings.json").write_text(json.dumps({"notes.cap": 1}))
        self.note({"notes": [{"file": "app.py", "line": 1, "text": "x", "weight": "minor"},
                             {"in": "session", "file": "Plan.md", "line": 1, "text": "why this step", "kind": "why"}]})
        kinds = sorted((n["kind"], n["weight"]) for n in self.notes()["notes"])
        self.assertEqual(kinds, [("note", "minor"), ("why", "core")])

    def test_note_cycle_write_update_stale_remove_cap_commit(self):
        src = self.root / "app.py"
        src.write_text("import os\n\ndef main():\n    return os.getcwd()\n")
        code, out, _ = self.note({"notes": [
            {"file": "app.py", "line": 4, "text": "cwd, not the repo top", "weight": "attention", "flags": ["behavior", "x", "api", "data"]},
            {"file": "app.py", "line": 99, "text": "past the end"},
            {"file": "../outside.py", "line": 1, "text": "x"},
        ], "brief": "Adds main.", "order": [{"file": "app.py", "why": "only file"}]})
        self.assertEqual(code, 0)
        self.assertIn("refused: app.py: line 99", out)
        self.assertIn("refused: ../outside.py", out)
        n = self.notes()
        self.assertEqual((n["step"], n["brief"], n["route"]), ("P2/S2", "Adds main.", ["n1"]))
        self.assertEqual({k: n["notes"][0][k] for k in ("id", "line", "anchor", "weight", "flags", "title")},
                         {"id": "n1", "line": 4, "anchor": "return os.getcwd()", "weight": "attention",
                          "flags": ["behavior", "api"], "title": "cwd, not the repo top"})
        self.assertFalse(turn_of(self.session).exists())  # never touches turn.json
        # Two lines added above: the note follows its line on the next call that touches the file.
        src.write_text("import os\nimport sys\n\n\ndef main():\n    return os.getcwd()\n")
        self.note({"notes": [{"file": "app.py", "line": 2, "text": "sys for argv"}]})
        self.assertEqual([x["line"] for x in self.notes()["notes"]], [6, 2])
        # The noted line itself changes: stale, named in the reply, then removed.
        src.write_text("import os\nimport sys\n\n\ndef main():\n    return sys.argv\n")
        _, out, _ = self.note({"notes": [{"id": "n2", "text": "sys for argv, now used"}]})
        self.assertIn("stale: n1 app.py:6", out)
        self.note({"remove": ["n1"]})
        self.assertEqual([x["id"] for x in self.notes()["notes"]], ["n2"])
        # Cap, then the commit stamp from --commit.
        with mock.patch.dict(agent_turn.SETTINGS, {"notes.cap": (1, 1, 200)}):
            _, out, _ = self.note({"notes": [{"file": "app.py", "line": 1, "text": "one more"}]}, "--commit", "abc1234")
        self.assertIn("over the cap of 1", out)
        self.assertEqual(self.notes()["commits"], ["abc1234"])
        # The cap is per batch: after the commit stamp, the next batch has room again; a rewrite never counts.
        with mock.patch.dict(agent_turn.SETTINGS, {"notes.cap": (1, 1, 200)}):
            _, out, _ = self.note({"notes": [{"file": "app.py", "line": 1, "text": "next batch"}]})
            self.assertNotIn("over the cap", out)
            _, out, _ = self.note({"notes": [{"file": "app.py", "line": 3, "text": "one too many"},
                                             {"id": "n2", "text": "reworded"}]})
        self.assertIn("over the cap of 1", out)
        self.assertEqual(len(self.notes()["notes"]), 2)
        # A hand-edited "committed" never crashes a note call.
        for bad in (5, [["x"]], "n1"):
            path = self.session / "notes" / "P2-S2.json"
            path.write_text(json.dumps({**self.notes(), "committed": bad}))
            self.assertEqual(self.note({"brief": "b"})[0], 0, bad)
            self.assertEqual(self.notes()["committed"], [], bad)

    def test_note_odd_input_ids_never_reused_rewrite_follows_its_line(self):
        src = self.root / "app.py"
        src.write_text("a = 1\nb = 2\n")
        self.note({"notes": [{"file": "app.py", "line": 1, "text": "a"}, {"file": "app.py", "line": 2, "text": "b"}]})
        # Odd input is refused, never a traceback.
        for bad in ({"remove": 5}, {"remove": [["x"]]}, {"route": [["a"]]}, {"notes": [{"id": ["x"], "text": "t"}]},
                    {"notes": [{"file": "app.py", "line": 1, "text": "t", "links": 5}]}, {"notes": [7]}):
            code, out, err = self.note(bad)
            self.assertEqual(code, 0, (bad, err))
        _, out, _ = self.note({"notes": [{"id": "n9", "text": "typo"}]})
        self.assertIn("id 'n9': no such note", out)
        # A removed id is not given to the next new note.
        self.note({"remove": ["n2"], "notes": [{"file": "app.py", "line": 2, "text": "new b"}]})
        self.assertNotIn("n2", [x["id"] for x in self.notes()["notes"]])
        # A rewrite with no line finds its moved line by the anchor.
        src.write_text("z = 0\na = 1\nb = 2\n")
        self.note({"notes": [{"id": "n1", "text": "a, reworded"}]})
        n1 = next(x for x in self.notes()["notes"] if x["id"] == "n1")
        self.assertEqual((n1["line"], n1["anchor"]), (2, "a = 1"))
        # A corrupt file does not break the next call.
        (self.session / "notes" / "P2-S2.json").write_text('{"notes": [1], "commits": "x"}')
        code, _, _ = self.note({"notes": [{"file": "app.py", "line": 1, "text": "z"}]}, "--commit", "c1")
        self.assertEqual((code, self.notes()["commits"]), (0, ["c1"]))

    def test_check_is_kept_for_the_staged_batch_and_moves_to_the_commit(self):
        self.note({"check": "  What does main return when cwd is gone?  "})
        self.assertEqual(self.notes()["checks"], {"staged": "What does main return when cwd is gone?"})
        self.note({"check": ""})  # empty: kept as it was
        answers = self.session / "notes" / "P2-S2.answers.json"
        answers.write_text(json.dumps({"staged": {"q": "Q?", "a": "A", "at": "t"}}))
        self.note({}, "--commit", "abc1234")
        self.assertEqual(self.notes()["checks"], {"abc1234:1": "What does main return when cwd is gone?"})
        self.assertEqual(json.loads(answers.read_text()), {"abc1234:1": {"q": "Q?", "a": "A", "at": "t"}})
        answers.write_text("{bad")  # a bad answers file never breaks the stamp
        self.note({"check": "Next batch?"})
        agent_turn.stamp_commit(self.session, "P2/S2", self.root, "def5678")
        self.assertEqual(self.notes()["checks"], {"abc1234:1": "What does main return when cwd is gone?",
                                                  "def5678:1": "Next batch?"})

    def test_note_with_no_step_in_focus_goes_to_the_plan_notes(self):
        (self.session / "Plan.md").write_text("# Plan\n\n## Phase 1\n- [ ] Step 1 [build]: x\n")
        code, _, err = self.note({"notes": [{"in": "session", "file": "Plan.md", "heading": "Phase 1",
                                             "kind": "why", "text": "why this phase"}]})
        self.assertEqual(code, 0, err)
        data = json.loads((self.session / "notes" / "PLAN.json").read_text())
        self.assertEqual((data["step"], [n["file"] for n in data["notes"]]), ("PLAN", ["Plan.md"]))


class Resolution(Base):
    def test_branch_folder_with_nested_name_from_a_subfolder(self):
        make_git(self.root, "feature/rate-limit")
        make_session(self.root, "feature")
        nested = make_session(self.root, "feature/rate-limit")
        (self.root / "src").mkdir()
        code, out, _ = self.run_cmd("plan", "a", cwd=self.root / "src")
        self.assertEqual((code, out.splitlines()[0]), (0, f"agent-turn {nested}"))
        self.assertEqual(json.loads(turn_of(nested).read_text())["session"], "feature/rate-limit")

    def test_named_session_in_a_repo_below_the_workspace(self):
        make_session(self.root, "other")
        repo = self.root / "experiments" / "app"
        make_git(repo, "feature/x")
        nested = make_session(repo, "feature/x")
        code, out, err = self.run_cmd("plan", "a", "--session", "feature/x")
        self.assertEqual((code, out.splitlines()[0] if out else err), (0, f"agent-turn {nested}"))

    def test_detached_head_says_so(self):
        (self.root / ".git").mkdir()
        (self.root / ".git" / "HEAD").write_text("0123456789abcdef0123456789abcdef01234567\n")
        make_session(self.root, "only-one")
        code, _, err = self.run_cmd("plan", "a")
        self.assertEqual(code, 2)
        self.assertIn("detached HEAD", err)
        self.assertNotIn("None", err)
        self.assertIn("only-one", err)

    def test_workspace_reads_bullets_under_a_bare_repos_header(self):
        make_session(self.root, "bullets", "# Plan\n\n**Repos:**\n- `team/app` (branch `x`) — writable\n"
                                           "- `team/lib` — reference\n\n**Notes:**\n- see `team/other`\n")
        make_session(self.root, "prose", "# Plan\n\n**Repos:**\n- `team/lib`\n\n- later bullet: `team/app`\n"
                                         "**Notes:**\n- `team/app`\n\n- [ ] Step 1 [build]: in `team/other`\n")
        make_session(self.root, "after-inline", "# Plan\n\n**Repo:** `team/lib`\n- `team/other` is not a repo line\n")
        for repo in ("team/app", "team/lib", "team/other"):
            make_git(self.root / repo, "main")
        code, out, _ = self.run_cmd("plan", "a", cwd=self.root / "team" / "app")
        self.assertEqual((code, out.splitlines()[0]), (0, f"agent-turn {self.root / '.claude/sessions/bullets'}"))
        code, _, err = self.run_cmd("plan", "a", cwd=self.root / "team" / "lib")
        self.assertEqual(code, 2)
        self.assertIn("after-inline, bullets, prose", err)
        self.assertEqual(self.run_cmd("plan", "a", cwd=self.root / "team" / "other")[0], 2)

    def test_no_folder_for_the_branch_lists_candidates(self):
        make_git(self.root, "main")
        make_session(self.root, "only-one")
        code, out, err = self.run_cmd("plan", "a")
        self.assertEqual((code, out), (2, ""))
        self.assertIn("only-one", err)
        self.assertFalse(turn_of(self.root / ".claude/sessions/only-one").exists())

    def test_a_session_named_after_its_feature_is_found_by_its_branch(self):
        make_git(self.root, "main")
        pets = make_session(self.root, "pets")
        make_session(self.root, "other")
        plan = pets / "Plan.md"
        plan.write_text(plan.read_text() + "\n**Repos:** . (branch `main`)\n")
        self.assertEqual(self.run_cmd("plan", "a")[0], 0)
        self.assertTrue(turn_of(pets).exists())
        plan.write_text(plan.read_text().replace("branch `main`", "branch main-2"))
        self.assertEqual(self.run_cmd("plan", "a")[0], 2)

    def test_a_topic_is_readable_without_a_session_match_and_when_the_step_is_refused(self):
        make_git(self.root, "main")
        make_session(self.root, "x")
        code, out, _ = self.run_cmd("plan", "--topic", "plan-edits")
        self.assertEqual(code, 0)
        self.assertIn("# Small edits to Plan.md", out)
        out = self.run_cmd("plan", "--session", "x", "--step", "P9/S9", "--stage", "SPEC", "--topic", "plan-edits")[1]
        self.assertIn("NOT OK (not_in_focus)", out)
        self.assertIn("# Small edits to Plan.md", out)

    def test_session_flag_wins_and_unknown_name_fails(self):
        make_git(self.root, "main")
        make_session(self.root, "main")
        other = make_session(self.root, "other")
        self.assertEqual(self.run_cmd("plan", "a", "--session", "other")[0], 0)
        self.assertTrue(turn_of(other).exists())
        code, _, err = self.run_cmd("plan", "a", "--session", "oth")
        self.assertEqual(code, 2)
        self.assertIn("candidates", err)

    def workspace(self):
        """A workspace with three sessions and two repos; returns the repo `team/app`."""
        make_session(self.root, "alpha", "# Plan\n\n**Repos:** `team/app` (branch `x`), `team/lib`\n")
        make_session(self.root, "beta", "# Plan\n\n**Repo:** `team/app-two`\n\nnot a header: team/app\n")
        make_session(self.root, "gamma", "# Plan\n\n**Repo:** `other/team/app`\n")
        for repo in ("team/app", "team/app-two"):
            make_git(self.root / repo, "main")
        return self.root / "team" / "app"

    def test_workspace_matches_the_repos_line_as_a_whole_path(self):
        repo = self.workspace()
        (repo / "src").mkdir()
        code, out, _ = self.run_cmd("plan", "a", cwd=repo / "src")
        self.assertEqual((code, out.splitlines()[0]), (0, f"agent-turn {self.root / '.claude/sessions/alpha'}"))
        self.assertFalse((self.root / ".claude/sessions/.gitignore").exists())  # the workspace is not a git repo

    def test_workspace_with_several_candidates_exits_2(self):
        repo = self.workspace()
        make_session(self.root, "delta", "# Plan\n\n**Repos:** `team/app`\n")
        code, out, err = self.run_cmd("plan", "a", cwd=repo)
        self.assertEqual((code, out), (2, ""))
        self.assertIn("alpha, delta", err)
        self.assertNotIn("beta", err)
        self.assertEqual(list(self.root.rglob("turn.json")), [])
        self.assertEqual(self.run_cmd("plan", "a", "--session", "delta", cwd=repo)[0], 0)

    def test_workspace_adds_the_folder_named_after_the_branch(self):
        make_session(self.root, "feat-y", "# Plan\n")
        make_git(self.root / "team" / "app", "feat-y")
        self.assertEqual(self.run_cmd("plan", "a", cwd=self.root / "team" / "app")[0], 0)

    def test_workspace_root_or_no_sessions_exits_2(self):
        self.workspace()
        code, _, err = self.run_cmd("show")
        self.assertEqual(code, 2)
        self.assertIn("alpha", err)
        with tempfile.TemporaryDirectory() as empty:
            code, _, err = self.run_cmd("show", cwd=Path(empty))
        self.assertEqual(code, 2)
        self.assertIn("no .claude/sessions", err)


class TopicFiles(unittest.TestCase):
    """The real topics: every name a skill, the shared rules or another topic sends the agent to exists."""

    def test_every_named_topic_exists_and_is_short(self):
        repo = Path(agent_turn.__file__).resolve().parents[2]
        names = set(agent_turn.topic_names())
        texts = [repo / "AGENTS.md", *sorted((repo / "skills").glob("session-*/*.md")), *sorted(agent_turn.TOPICS_DIR.glob("*.md"))]
        for f in texts:
            text = f.read_text(encoding="utf-8")
            for group in re.findall(r"\btopics? ((?:`[a-z-]+`(?:, | and )?)+)", text):
                for name in re.findall(r"`([a-z-]+)`", group):
                    self.assertIn(name, names, f"{f.name} names topic {name}")
        table = (repo / "AGENTS.md").read_text(encoding="utf-8").split("| Topic | For |")[1].split("\n\n")[0]
        self.assertEqual({n for row in table.splitlines()[2:] for n in re.findall(r"`([a-z-]+)`", row.split("|")[1])}, names)
        self.assertLessEqual(len((repo / "AGENTS.md").read_text(encoding="utf-8").split()), 950)  # the point of the topics
        for stage in ("plan", "decisions", "spec", "build", "review", "close", "quick", "pair-spec", "pair-design", "pair-build", "pair-review"):
            self.assertIn(stage, names)
            self.assertLessEqual(len(agent_turn.topic_text(stage).split()), 650, stage)


if __name__ == "__main__":
    unittest.main()


class ConversationOf(unittest.TestCase):
    def test_each_cli_id_comes_before_the_claude_id(self):
        both = {"COPILOT_AGENT_SESSION_ID": "c", "CODEX_THREAD_ID": "x", "CLAUDE_CODE_SESSION_ID": "k"}
        self.assertEqual(agent_turn.conversation_of(both), "c")
        self.assertEqual(agent_turn.conversation_of({"CODEX_THREAD_ID": "x", "CLAUDE_CODE_SESSION_ID": "k"}), "x")
        self.assertEqual(agent_turn.conversation_of({"COPILOT_AGENT_SESSION_ID": "", "CLAUDE_CODE_SESSION_ID": "k"}), "k")
        self.assertEqual(agent_turn.conversation_of({}), "unknown")



class NoteIdsAndNoSession(Command):
    """Phase 52 Step 3: note answers with its ids; plan before any session is not an error."""

    def test_note_answers_with_the_ids_it_wrote(self):
        (self.root / "a.py").write_text("a = 1\nb = 2\nc = 3\n")
        payload = {"notes": [{"file": "a.py", "line": 1, "title": "First", "text": "why one"},
                             {"file": "a.py", "line": 2, "title": "Second", "text": "why two"}]}
        code, out, err = self.run_cmd("note", "--json", json.dumps(payload), "--step", "P2/S2")
        self.assertEqual(code, 0, err)
        cards = [l for l in out.splitlines() if l.startswith("cards: ")]
        self.assertEqual(len(cards), 1, out)
        self.assertIn('n1 a.py:1 "First"', cards[0])
        self.assertIn('n2 a.py:2 "Second"', cards[0])
        again = {"notes": [{"id": "n2", "file": "a.py", "line": 3, "title": "Moved", "text": "why two, moved"}]}
        _, out, _ = self.run_cmd("note", "--json", json.dumps(again), "--step", "P2/S2")
        self.assertIn('cards: n2 a.py:3 "Moved"', out)

    def test_plan_and_wrap_before_any_session_are_not_errors(self):
        with tempfile.TemporaryDirectory() as empty:
            code, out, _ = self.run_cmd("plan", "draft the plan", "--stage", "PLAN", cwd=Path(empty))
            self.assertEqual(code, 0)
            self.assertIn("no session yet", out)
            self.assertIn("# Creating or resuming a session", out)  # the topic that fits now; `plan` comes with the session
            code, out, _ = self.run_cmd("plan", "--topic", "resolve", cwd=Path(empty))
            self.assertTrue(out.startswith("# Finding the session"), out)
            code, out, _ = self.run_cmd("wrap", "--recap", "asked for a split", "--next", "a", cwd=Path(empty))
            self.assertEqual(code, 0)
            code, _, err = self.run_cmd("note", "--json", "{}", cwd=Path(empty))
            self.assertEqual(code, 2)


class AppListFlags(Command):
    """Phase 53 review: exact marks for the Claude app's list, --start, wrap without options, stage-only first call."""

    def plan(self):
        return [(i["text"], i["state"]) for i in self.state()["turns"]["chat-1"]["plan"]]

    def test_marks_set_each_item_exactly(self):
        code, _, err = self.run_cmd("plan", "--marks", ".>x", "--", "a", "b", "c")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.plan(), [("a", "todo"), ("b", "now"), ("c", "done")])
        self.run_cmd("plan", "--marks", "...", "--", "a", "b", "c")
        self.assertEqual(self.plan(), [("a", "todo"), ("b", "todo"), ("c", "todo")])  # nothing in progress
        code, _, err = self.run_cmd("plan", "--marks", "x>", "--", "a", "b", "c")
        self.assertEqual(code, 2)
        self.assertIn("one mark per item", err)

    def test_start_changes_only_the_current_item(self):
        self.run_cmd("plan", "--marks", ".>...", "--", "a", "b", "c", "d", "e")
        self.run_cmd("plan", "--done", "2", "--start", "4")
        self.assertEqual(self.plan(), [("a", "todo"), ("b", "done"), ("c", "todo"), ("d", "now"), ("e", "todo")])

    def test_wrap_needs_no_options(self):
        self.run_cmd("plan", "a")
        code, out, err = self.run_cmd("wrap", "--recap", "Nothing pending.")
        self.assertEqual(code, 0, err)
        self.assertIn("Next: -", out)

    def test_a_stage_only_first_call_is_not_an_error(self):
        code, out, err = self.run_cmd("plan", "--step", "P2/S2", "--stage", "SPEC")
        self.assertEqual(code, 0, err)
        self.assertIn("ok · P2/S2 SPEC", out)
        code, _, err = self.run_cmd("plan", "--advance", "--conversation", "other")
        self.assertEqual(code, 2)  # a list change still needs a list
        self.assertIn("no plan from this conversation", err)


class TurnLockTest(Command):
    def test_parallel_calls_keep_both_writes(self):
        """Two calls at once (the app's list copy and a stage call) never drop one of the writes."""
        import threading
        self.run_cmd("plan", "a", "b")
        real_load = agent_turn.load
        def slow_load(p):
            out = real_load(p)
            time.sleep(0.2)  # widen the read-to-write window
            return out
        with mock.patch.object(agent_turn, "load", slow_load):
            t = threading.Thread(target=lambda: self.run_cmd("plan", "--advance"))
            t.start()
            time.sleep(0.05)
            self.run_cmd("plan", "--step", "P2/S2", "--stage", "SPEC")
            t.join()
        st = self.state()["turns"]["chat-1"]
        self.assertEqual([i["state"] for i in st["plan"]], ["done", "now"])
        self.assertEqual(st["step"], "P2/S2")
