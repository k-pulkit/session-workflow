import json
#!/usr/bin/env python3
"""Tests for workflow_next.py. Run: python3 -m unittest test_workflow_next -v"""

import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from workflow_next import _pair_scan, design_next, from_session, main, open_tasks, step


class BuildLoop(unittest.TestCase):
    def test_batch_ready_needs_notes_unless_waived(self):
        base = {"type": "build", "stage": "REVIEW", "event": "batch_ready", "mode": "pair"}
        out = step({**base, "notes_missing": ["a.py", "brief"]})
        self.assertEqual((out["ok"], out["error"], out["required_now"]), (False, "notes_missing", ["notes: a.py, brief"]))
        self.assertTrue(step({**base, "notes_missing": ["a.py"], "notes_waived": True})["ok"])
        self.assertTrue(step(base)["ok"])

    def test_batch_ready_needs_a_guide_when_guides_are_on(self):
        base = {"type": "build", "stage": "REVIEW", "event": "batch_ready", "mode": "pair"}
        out = step({**base, "guide_missing": True})
        self.assertEqual((out["ok"], out["error"], out["required_now"]), (False, "guide_missing", ["guide: cognitune guide on the staged diff"]))
        # Notes are checked first; with neither missing the batch goes through.
        self.assertEqual(step({**base, "guide_missing": True, "notes_missing": ["a.py"]})["error"], "notes_missing")
        self.assertTrue(step({**base, "guide_missing": False})["ok"])

    def test_a_pair_task_is_designed_by_the_user_before_any_move(self):
        base = {"type": "build", "stage": "BUILD", "mode": "pair", "open_pair_items": 2, "design_next": "1.2"}
        for ev in ("enter", "move_done"):
            out = step({**base, "event": ev})
            self.assertEqual((out["ok"], out["stage"], out["required_now"]), (True, "BUILD", ["task_design (1.2, the user's)"]), ev)
        self.assertEqual(step({**base, "stage": "SPEC", "event": "go"})["required_now"], ["task_design (1.2, the user's)"])
        self.assertEqual(step({**base, "event": "done"})["error"], "pair_items_open")
        self.assertEqual(step({**base, "event": "enter", "design_next": None})["required_now"], ["move (2 pair items open)"])
        self.assertNotIn("task_design", json.dumps(step({**base, "event": "enter", "mode": "batch"})))

    def test_design_next_is_the_first_open_pair_item(self):
        with tempfile.TemporaryDirectory() as tmp:
            for items, want in ((["1.1 `f` (pair, done): x", "1.2 (pair, to design): y 1.9"], (1, "1.2")),
                                (["2a1.3 (pair, to design): y"], (1, "2a1.3")),
                                (["(pair, to design): y"], (1, "the step")),
                                (["1.1 `f` (pair): x", "1.2 (pair, to design): y"], (2, None))):
                Path(tmp, "Implementation.md").write_text("## Phase 1 / Step 1 [build] — a\nStatus: BUILD\n\n### Code\n"
                                                          + "".join(f"- {i}\n" for i in items), encoding="utf-8")
                self.assertEqual(_pair_scan(Path(tmp), "P1/S1"), want)

    def test_a_pair_task_without_an_item_still_waits_on_its_design(self):
        plan = "# Plan\n**Mode:** pair\n\n## Phase 1 — A\n- [~] Step 1 [build]: a\n  - [%s] 1.1 (agent) x\n  - [ ] 1.2 (pair) y\n"
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "Implementation.md").write_text("## Step 1 — a heading the tools cannot read\n", encoding="utf-8")
            for mark, want in ((" ", None), ("x", "1.2")):
                Path(tmp, "Plan.md").write_text(plan % mark, encoding="utf-8")
                self.assertEqual(design_next(Path(tmp), "P1/S1"), want)
            Path(tmp, "Implementation.md").write_text("## Phase 1 / Step 1 [build] — a\n\n### Code\n- 1.2 `f` (pair, done): y\n", encoding="utf-8")
            self.assertIsNone(design_next(Path(tmp), "P1/S1"))
        out = step({"type": "build", "stage": "BUILD", "event": "enter", "mode": "pair", "design_next": "1.2"})
        self.assertEqual(out["required_now"], ["task_design (1.2, the user's)"])

    def test_go_needs_an_entry_the_tools_can_read(self):
        out = step({"type": "build", "stage": "SPEC", "event": "go", "mode": "pair", "spec_written": False})
        self.assertEqual((out["ok"], out["error"], out["stage"]), (False, "spec_missing", "SPEC"))
        self.assertIn("## Phase N / Step M [build]", out["message"])

    def test_spec_written_waits_on_go(self):
        out = step({"type": "build", "stage": "SPEC", "event": "enter", "spec_written": True})
        self.assertEqual((out["ok"], out["stage"], out["required_now"], out["valid_next_events"]), (True, "SPEC", ["go"], ["go"]))
        self.assertEqual(step({"type": "build", "stage": "SPEC", "event": "go", "spec_written": True})["stage"], "BUILD")

    def test_spec_enter_requires_questions_and_code_plan(self):
        out = step({"type": "build", "stage": "SPEC", "event": "enter"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "SPEC")
        self.assertEqual(out["required_now"], ["design_questions(1-2)", "code_plan"])

    def test_has_logic_is_accepted_and_ignored(self):
        plain = step({"type": "build", "stage": "SPEC", "event": "enter"})
        for mode in ("pair", "batch", "loop"):
            out = step({"type": "build", "stage": "SPEC", "event": "enter", "has_logic": True, "mode": mode})
            self.assertTrue(out["ok"], mode)
            if mode == "pair":
                self.assertEqual(out["required_now"], plain["required_now"], mode)
            self.assertNotIn("hole", json.dumps(out), mode)

    def test_spec_go_moves_to_build(self):
        out = step({"type": "build", "stage": "SPEC", "event": "go"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "BUILD")

    def test_spec_rejects_commit_before_go(self):
        out = step({"type": "build", "stage": "SPEC", "event": "commit"})
        self.assertFalse(out["ok"])
        self.assertEqual(out["stage"], "SPEC")
        self.assertEqual(out["error"], "bad_event")

    def test_build_enter_does_not_advance(self):
        out = step({"type": "build", "stage": "BUILD", "event": "enter"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "BUILD")
        self.assertEqual(out["required_now"], [])

    def test_build_done_moves_to_review(self):
        out = step({"type": "build", "stage": "BUILD", "event": "done"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "REVIEW")
        self.assertEqual(out["required_now"], ["batch_summary"])

    def test_old_hole_events_still_read_as_done(self):
        for ev in ("hole_filled", "hole_waived", "no_hole"):
            out = step({"type": "build", "stage": "BUILD", "event": ev})
            self.assertEqual(out["stage"], "REVIEW", ev)

    def test_build_fail_moves_to_debug(self):
        out = step({"type": "build", "stage": "BUILD", "event": "fail"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "DEBUG")
        self.assertIn("user_guess_first", out["required_now"])

    def test_debug_enter_does_not_advance(self):
        out = step({"type": "build", "stage": "DEBUG", "event": "enter"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "DEBUG")
        self.assertIn("user_guess_first", out["required_now"])

    def test_debug_cause_found_returns_to_build(self):
        out = step({"type": "build", "stage": "DEBUG", "event": "cause_found"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "BUILD")

    def test_debug_rejects_other_events(self):
        out = step({"type": "build", "stage": "DEBUG", "event": "commit"})
        self.assertFalse(out["ok"])
        self.assertEqual(out["stage"], "DEBUG")

    def test_review_enter_does_not_advance(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "enter"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "REVIEW")
        self.assertEqual(out["required_now"], ["batch_summary"])

    def test_review_batch_ready_waits_for_the_users_commit(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "batch_ready"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "REVIEW")
        self.assertEqual(out["required_now"], ["commit"])

    def test_no_trace_question_anywhere(self):
        # Practice on written code lives in cognitune, not in the loop.
        for mode in ("pair", "batch", "loop"):
            for data in ({"stage": "BUILD", "event": "done"}, {"stage": "REVIEW", "event": "enter"},
                         {"stage": "REVIEW", "event": "batch_ready"}, {"stage": "REVIEW", "event": "commit"}):
                out = step({"type": "build", "mode": mode, **data})
                self.assertNotIn("trace", json.dumps(out), (mode, data))

    def test_close_points_at_cognitune(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "commit"})
        self.assertEqual(out["stage"], "CLOSE")
        self.assertIn("cognitune", out["message"])

    def test_review_commit_more_batches_loops_back(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "commit", "more_batches": True})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "REVIEW")
        self.assertEqual(out["valid_next_events"], ["batch_ready"])

    def test_review_commit_last_batch_closes(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "commit"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "CLOSE")
        self.assertIn("journal_line", out["required_now"])
        self.assertIn("plan_checkoff", out["required_now"])
        self.assertIn("implementation_archive", out["required_now"])

    def test_close_rejects_further_calls(self):
        out = step({"type": "build", "stage": "CLOSE", "event": "done"})  # commit fits CLOSE since Phase 52
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "already_closed")
        self.assertEqual(out["valid_next_events"], ["closed"])  # the refusal names the way out
        self.assertIn("Send: closed", out["message"])

    def test_close_ends_with_closed_and_enter_repeats_the_work(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "commit", "mode": "loop"})
        self.assertEqual((out["stage"], out["valid_next_events"]), ("CLOSE", ["closed"]))
        self.assertIn("event=closed", out["message"])
        out = step({"type": "build", "stage": "CLOSE", "event": "enter"})
        self.assertEqual((out["ok"], out["required_now"]), (True, ["journal_line", "implementation_archive", "plan_checkoff"]))
        out = step({"type": "build", "stage": "CLOSE", "event": "closed"})
        self.assertEqual((out["ok"], out["stage"], out["required_now"], out["valid_next_events"]), (True, "CLOSE", [], []))
        self.assertEqual(step({"type": "build", "stage": "CLOSE", "event": "done"})["error"], "already_closed")
        for t, entry in (("quick", "done"), ("spike", "timebox_up")):
            self.assertEqual(step({"type": t, "stage": "BUILD", "event": entry})["valid_next_events"], ["closed"], t)
            self.assertEqual(step({"type": t, "stage": "CLOSE", "event": "closed"})["required_now"], [], t)
            self.assertEqual(step({"type": t, "stage": "CLOSE", "event": "done"})["error"], "already_closed", t)


class QuickLoop(unittest.TestCase):
    def test_default_start_is_build(self):
        out = step({"type": "quick", "event": "enter"})
        self.assertEqual(out["stage"], "BUILD")

    def test_done_behavior_change_requires_tests(self):
        out = step({"type": "quick", "stage": "BUILD", "event": "done", "behavior_change": True})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "CLOSE")
        self.assertEqual(out["required_now"], ["tests_pass"])

    def test_done_no_behavior_change_requires_proof(self):
        out = step({"type": "quick", "stage": "BUILD", "event": "done", "behavior_change": False})
        self.assertEqual(out["required_now"], ["proof"])

    def test_done_defaults_to_behavior_change_true(self):
        out = step({"type": "quick", "stage": "BUILD", "event": "done"})
        self.assertEqual(out["required_now"], ["tests_pass"])


class SpikeLoop(unittest.TestCase):
    def test_timebox_up_closes_with_findings(self):
        out = step({"type": "spike", "stage": "BUILD", "event": "timebox_up"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "CLOSE")
        self.assertEqual(out["required_now"], ["findings_list"])


class BadInput(unittest.TestCase):
    def test_unknown_type(self):
        out = step({"type": "nope"})
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "bad_type")
        self.assertEqual(out["stage"], "")  # always a string, never null

    def test_unknown_stage(self):
        out = step({"type": "build", "stage": "NOPE"})
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "bad_stage")


class Mode(unittest.TestCase):
    def test_default_mode_is_pair(self):
        for data in ({"stage": "SPEC", "event": "enter"}, {"stage": "BUILD", "event": "fail"},
                     {"stage": "REVIEW", "event": "enter"}, {"stage": "REVIEW", "event": "batch_ready"}):
            self.assertEqual(step({"type": "build", **data}), step({"type": "build", "mode": "pair", **data}), data)

    def test_bad_mode(self):
        out = step({"type": "build", "stage": "SPEC", "mode": "turbo"})
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "bad_mode")
        self.assertEqual(out["stage"], "SPEC")

    def test_pair_review_waits_for_the_users_commit(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "enter", "mode": "pair"})
        self.assertEqual(out["required_now"], ["batch_summary"])
        out = step({"type": "build", "stage": "REVIEW", "event": "batch_ready", "mode": "pair"})
        self.assertEqual(out["required_now"], ["commit"])

    def test_pair_fail_user_guesses_first(self):
        out = step({"type": "build", "stage": "BUILD", "event": "fail", "mode": "pair", "open_pair_items": 2})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "DEBUG")
        self.assertEqual(out["required_now"], ["user_guess_first"])
        self.assertIn("guesses the cause first", out["message"])
        self.assertIn("elsewhere the agent fixes it", out["message"])

    def test_batch_and_loop_fail_agent_diagnoses(self):
        for mode in ("batch", "loop"):
            for data in ({"stage": "BUILD", "event": "fail"}, {"stage": "DEBUG", "event": "enter"}):
                out = step({"type": "build", "mode": mode, **data})
                self.assertTrue(out["ok"], (mode, data))
                self.assertEqual(out["stage"], "DEBUG")
                self.assertEqual(out["required_now"], ["agent_diagnoses"], (mode, data))

    def test_close_still_requires_journal_in_every_mode(self):
        for mode in ("pair", "batch", "loop"):
            out = step({"type": "build", "stage": "REVIEW", "event": "commit", "mode": mode})
            self.assertEqual(out["stage"], "CLOSE")
            self.assertEqual(out["required_now"], ["journal_line", "implementation_archive", "plan_checkoff"])

    def test_mode_ignored_for_quick(self):
        out = step({"type": "quick", "event": "done", "mode": "loop"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "CLOSE")


class OldPace(unittest.TestCase):
    CASES = ({"stage": "SPEC", "event": "enter", "has_logic": True}, {"stage": "BUILD", "event": "fail"},
             {"stage": "REVIEW", "event": "batch_ready"}, {"stage": "REVIEW", "event": "commit"})

    def test_pace_maps_to_mode(self):
        for pace, mode in (("full", "pair"), ("light", "pair"), ("loop", "loop")):
            for data in self.CASES:
                self.assertEqual(step({"type": "build", "pace": pace, **data}),
                                 step({"type": "build", "mode": mode, **data}), (pace, data))

    def test_mode_wins_over_pace(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "batch_ready", "mode": "batch", "pace": "full"})
        self.assertEqual(out["required_now"], ["user_review"])
        out = step({"type": "build", "stage": "REVIEW", "event": "batch_ready", "mode": "pair", "pace": "loop"})
        self.assertEqual(out["required_now"], ["commit"])
        # A valid mode also hides a bad pace.
        self.assertTrue(step({"type": "build", "stage": "SPEC", "mode": "pair", "pace": "turbo"})["ok"])

    def test_bad_pace(self):
        out = step({"type": "build", "stage": "SPEC", "pace": "turbo"})
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "bad_pace")
        self.assertEqual(out["stage"], "SPEC")

    def test_pace_ignored_for_quick(self):
        out = step({"type": "quick", "event": "done", "pace": "loop"})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "CLOSE")


class PairItems(unittest.TestCase):
    def pair(self, **data):
        return step({"type": "build", "stage": "BUILD", "mode": "pair", **data})

    def test_open_items_are_required_at_build(self):
        for data in ({"event": "enter"}, {"event": "move_done"}):
            out = self.pair(open_pair_items=3, **data)
            self.assertTrue(out["ok"], data)
            self.assertEqual(out["stage"], "BUILD", data)
            self.assertEqual(out["required_now"], ["move (3 pair items open)"], data)
            self.assertEqual(out["valid_next_events"], ["move_done", "undo", "enter"], data)
            self.assertEqual(out["message"].startswith("Move recorded."), data["event"] == "move_done", data)
            self.assertEqual(out["message"].startswith("Wait for the user's move"), data["event"] == "enter", data)
            self.assertNotIn("fail", out["message"], data)
        out = self.pair(stage="SPEC", event="go", open_pair_items=2)
        self.assertIn("Build the agent items alone", out["message"])
        self.assertNotIn("fail", out["message"])
        self.assertEqual(out["valid_next_events"], ["move_done", "undo", "enter"])
        self.assertEqual(self.pair(event="enter")["valid_next_events"], ["move_done", "undo", "done", "fail"])
        for data in ({"stage": "SPEC", "event": "go"}, {"stage": "DEBUG", "event": "cause_found"}):
            out = self.pair(open_pair_items=1, **data)
            self.assertEqual((out["stage"], out["required_now"]), ("BUILD", ["move (1 pair item open)"]), data)

    def test_undo_stays_in_build_in_pair_only(self):
        out = self.pair(event="undo", open_pair_items=2)
        self.assertEqual((out["ok"], out["stage"], out["required_now"]), (True, "BUILD", ["move (2 pair items open)"]))
        self.assertTrue(out["message"].startswith("Move undone"))
        out = self.pair(event="undo", open_pair_items=0)  # the last move of a closed item
        self.assertEqual((out["ok"], out["stage"]), (True, "BUILD"))
        self.assertIn("done", out["valid_next_events"])
        out = step({"type": "build", "stage": "BUILD", "mode": "loop", "event": "undo"})
        self.assertEqual((out["ok"], out["error"]), (False, "bad_event"))
        out = step({"type": "build", "stage": "REVIEW", "mode": "pair", "event": "undo"})
        self.assertEqual(out["error"], "bad_event")

    def test_cause_stated_skips_the_guess(self):
        for data in ({"event": "fail"}, {"stage": "DEBUG", "event": "enter"}):
            out = self.pair(cause_stated=True, **data)
            self.assertEqual((out["ok"], out["stage"], out["required_now"]), (True, "DEBUG", []), data)
            self.assertIn("Cause already stated", out["message"], data)
            self.assertEqual(out["valid_next_events"], ["cause_found"], data)
            self.assertEqual(self.pair(**data)["required_now"], ["user_guess_first"], data)
        out = step({"type": "build", "stage": "BUILD", "event": "fail", "mode": "loop", "cause_stated": True})
        self.assertEqual(out["required_now"], ["agent_diagnoses"])

    def test_move_done_with_none_left_stays_in_build(self):
        out = self.pair(event="move_done", open_pair_items=0)
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "BUILD")
        self.assertEqual(out["required_now"], [])

    def test_done_while_items_open_is_refused(self):
        for ev in ("done", "hole_filled"):
            out = self.pair(event=ev, open_pair_items=2)
            self.assertFalse(out["ok"], ev)
            self.assertEqual(out["error"], "pair_items_open", ev)
            self.assertEqual(out["stage"], "BUILD", ev)
            self.assertIn("2 pair items still open", out["message"], ev)
        self.assertIn("1 pair item still open", self.pair(event="done", open_pair_items=1)["message"])

    def test_done_with_none_open_moves_to_review(self):
        for data in ({}, {"open_pair_items": 0}):
            out = self.pair(event="done", **data)
            self.assertTrue(out["ok"], data)
            self.assertEqual(out["stage"], "REVIEW", data)

    def test_open_items_ignored_outside_pair(self):
        for mode in ("batch", "loop"):
            out = step({"type": "build", "stage": "BUILD", "event": "done", "mode": mode, "open_pair_items": 4})
            self.assertTrue(out["ok"], mode)
            self.assertEqual(out["stage"], "REVIEW", mode)
            out = step({"type": "build", "stage": "BUILD", "event": "move_done", "mode": mode})
            self.assertEqual(out["error"], "bad_event", mode)

    def test_bad_open_pair_items(self):
        for bad in (-1, "2", 1.5, True):
            out = self.pair(event="enter", open_pair_items=bad)
            self.assertFalse(out["ok"], bad)
            self.assertEqual(out["error"], "bad_open_pair_items", bad)


class LeanLoop(unittest.TestCase):
    """batch and loop: a decision page per phase, tasks inside a step, one review per step."""

    def go(self, mode="batch", **data):
        return step({"type": "build", "mode": mode, **data})

    def test_spec_asks_for_the_page_then_the_design_then_the_phases_go(self):
        out = self.go(stage="SPEC", decisions_missing=True)
        self.assertEqual(out["required_now"], ["decision_page", "code_plan"])
        out = self.go(stage="SPEC", spec_written=True)
        self.assertEqual((out["required_now"], out["valid_next_events"]), (["go"], ["go"]))
        # The user's go covers the phase: later steps, and every step in loop, do not wait.
        for mode, extra in (("batch", {"phase_started": True}), ("loop", {})):
            out = self.go(mode, stage="SPEC", spec_written=True, **extra)
            self.assertEqual(out["required_now"], [], mode)
            self.assertIn("no wait", out["message"])

    def test_go_is_refused_without_the_decision_page_except_in_pair(self):
        for mode in ("batch", "loop"):
            out = self.go(mode, stage="SPEC", event="go", decisions_missing=True)
            self.assertEqual((out["ok"], out["stage"], out["error"]), (False, "SPEC", "decisions_missing"))
            self.assertEqual(self.go(mode, stage="SPEC", event="go")["stage"], "BUILD")
        self.assertTrue(self.go("pair", stage="SPEC", event="go", decisions_missing=True)["ok"])

    def test_tasks_lead_the_build_and_block_done_and_closed(self):
        out = self.go(stage="BUILD", open_tasks=["1.2", "1.3"])
        self.assertIn("Build task 1.2", out["message"])
        self.assertEqual(out["valid_next_events"], ["task_done", "fail"])
        self.assertEqual(self.go(stage="BUILD", event="task_done", open_tasks=["1.3"])["stage"], "BUILD")
        self.assertIn("done", self.go(stage="BUILD", event="task_done", open_tasks=[])["valid_next_events"])
        for mode in ("pair", "batch", "loop"):
            for data in ({"stage": "BUILD", "event": "done"}, {"stage": "CLOSE", "event": "closed"}):
                out = self.go(mode, open_tasks=["1.3"], **data)
                self.assertEqual((out["ok"], out["error"], out["required_now"]), (False, "tasks_open", ["tasks: 1.3"]), (mode, data))
        self.assertEqual(step({"type": "quick", "event": "done", "open_tasks": ["2.1"]})["error"], "tasks_open")

    def test_review_is_one_report_per_step(self):
        for mode in ("batch", "loop"):
            out = self.go(mode, stage="BUILD", event="done")
            self.assertEqual((out["stage"], out["required_now"], out["valid_next_events"]), ("REVIEW", ["report"], ["batch_ready"]))
            self.assertEqual(self.go(mode, stage="REVIEW", event="batch_ready", report_missing=True)["error"], "report_missing")
            self.assertEqual(self.go(mode, stage="REVIEW", event="batch_ready", guide_missing=True)["error"], "guide_missing")
            # Cards are never required here.
            self.assertTrue(self.go(mode, stage="REVIEW", event="batch_ready", notes_missing=["a.py"])["ok"])
        out = self.go("batch", stage="REVIEW", event="batch_ready")
        self.assertEqual((out["stage"], out["required_now"], out["valid_next_events"]), ("REVIEW", ["user_review"], ["approved", "batch_ready"]))
        self.assertEqual(self.go("batch", stage="REVIEW", event="batch_ready", open_tasks=["1.2"])["error"], "tasks_open")
        self.assertEqual(self.go("batch", stage="REVIEW", event="approved")["stage"], "CLOSE")
        self.assertEqual(self.go("loop", stage="REVIEW", event="batch_ready")["stage"], "CLOSE")

    def test_no_size_limit_in_any_message(self):
        for mode in ("pair", "batch", "loop"):
            self.assertNotIn("300", self.go(mode, stage="BUILD", event="done")["message"])


class PhaseReview(unittest.TestCase):
    CLOSES = ({"type": "build", "stage": "REVIEW", "event": "commit"},
              {"type": "quick", "stage": "BUILD", "event": "done"},
              {"type": "spike", "stage": "BUILD", "event": "timebox_up"})

    def test_batch_and_loop_last_in_phase_add_phase_review(self):
        for data in self.CLOSES:
            self.assertEqual(step({**data, "mode": "loop", "last_in_phase": True})["required_now"][-1], "phase_review", data)
            out = step({**data, "mode": "batch", "last_in_phase": True})
            self.assertEqual(out["stage"], "CLOSE", data)
            self.assertEqual(out["required_now"][-1], "phase_review", data)
            plain = step({**data, "mode": "batch"})
            self.assertEqual(out["required_now"][:-1], plain["required_now"], data)

    def test_no_phase_review_otherwise(self):
        for data in self.CLOSES:
            for extra in ({"mode": "batch"}, {"mode": "batch", "last_in_phase": False},
                          {"mode": "pair", "last_in_phase": True}, {"mode": "loop"}):
                self.assertNotIn("phase_review", step({**data, **extra})["required_now"], (data, extra))

    def test_not_added_before_close(self):
        out = step({"type": "build", "stage": "REVIEW", "event": "batch_ready", "mode": "batch", "last_in_phase": True})
        self.assertEqual(out["stage"], "REVIEW")
        self.assertNotIn("phase_review", out["required_now"])
        out = step({"type": "build", "stage": "CLOSE", "event": "done", "mode": "batch", "last_in_phase": True})
        self.assertEqual(out["error"], "already_closed")
        self.assertNotIn("phase_review", out["required_now"])



class OddInput(unittest.TestCase):
    def test_unhashable_pace_is_bad_pace(self):
        out = step({"type": "build", "stage": "SPEC", "pace": ["x"]})
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "bad_pace")

    def test_open_pair_items_ignored_outside_build(self):
        for stage in ("SPEC", "REVIEW"):
            out = step({"type": "build", "stage": stage, "mode": "pair", "open_pair_items": "x"})
            self.assertTrue(out["ok"], stage)

    def test_null_open_pair_items_means_zero(self):
        out = step({"type": "build", "stage": "BUILD", "event": "done", "mode": "pair", "open_pair_items": None})
        self.assertTrue(out["ok"])
        self.assertEqual(out["stage"], "REVIEW")


PLAN = """# Plan
**Mode:** batch

## Phase 2: Things
- [x] Step 1 [build] done one
- [~] Step 2 [build] the focus
- [ ] Step 3 [quick] after it
"""
IMPL = """# Implementation

## Phase 2 / Step 2 [build] — the focus
Status: BUILD, 2 pair items open

### Code
- `a.py` `f()` (pair): one
- `a.py` `g()` (pair, done): two
- `b.py` `h()` (pair): three
- `c.py` (agent): plumbing
```python
- not an item (pair)
```
"""


class Session(unittest.TestCase):
    """--session: fields the JSON leaves out are read from a session folder."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name) / ".claude" / "sessions" / "feat"
        self.dir.mkdir(parents=True)
        (self.dir / "Plan.md").write_text(PLAN, encoding="utf-8")
        (self.dir / "Implementation.md").write_text(IMPL, encoding="utf-8")
        env = mock.patch.dict(os.environ, {"SESSION_WORKFLOW_HOME": tmp.name})  # default settings
        env.start()
        self.addCleanup(env.stop)

    def fill(self, data=None):
        out, bad = from_session(data or {}, str(self.dir))
        self.assertIsNone(bad)
        return out

    def test_fields_read_from_the_files(self):
        out = self.fill()
        self.assertEqual((out["mode"], out["type"], out["stage"], out["open_pair_items"], out["last_in_phase"]),
                         ("batch", "build", "BUILD", 2, False))
        self.assertNotIn("notes_missing", out)  # only at REVIEW

    def test_old_pace_is_passed_on(self):
        (self.dir / "Plan.md").write_text(PLAN.replace("**Mode:** batch", "**Pace:** loop"), encoding="utf-8")
        out = self.fill()
        self.assertEqual(out["pace"], "loop")
        self.assertEqual(step(out)["valid_next_events"], ["done", "fail"])

    def test_last_in_phase_and_quick_type(self):
        (self.dir / "Plan.md").write_text(PLAN.replace("- [~] Step 2 [build]", "- [x] Step 2 [build]")
                                          .replace("- [ ] Step 3", "- [~] Step 3"), encoding="utf-8")
        out = self.fill()
        self.assertEqual((out["type"], out["last_in_phase"]), ("quick", True))
        self.assertNotIn("stage", out)  # no Status line for this step: left out

    def test_stage_from_status(self):
        for status, stage in (("REVIEW, batch 1 of 2", "REVIEW"), ("REVIEW, last batch committed", "REVIEW"),
                              ("SPEC answered", "SPEC"), ("BUILD, debugging", "DEBUG"),
                              ("BUILD, cause not found", "DEBUG"), ("DEBUG", "DEBUG")):
            (self.dir / "Implementation.md").write_text(IMPL.replace("BUILD, 2 pair items open", status),
                                                        encoding="utf-8")
            self.assertEqual(self.fill()["stage"], stage, status)

    def test_event_filled_only_when_missing(self):
        impl = lambda st: (self.dir / "Implementation.md").write_text(
            IMPL.replace("BUILD, 2 pair items open", st), encoding="utf-8")
        impl("REVIEW, last batch committed")
        self.assertEqual(self.fill()["event"], "commit")
        self.assertEqual(self.fill({"event": "fail"})["event"], "fail")
        impl("Waiting")
        self.assertNotIn("stage", self.fill())

    def test_quick_and_spike_events(self):
        for typ, event in (("quick", "done"), ("spike", "timebox_up")):
            (self.dir / "Plan.md").write_text(PLAN.replace("Step 2 [build]", f"Step 2 [{typ}]"), encoding="utf-8")
            (self.dir / "Implementation.md").write_text(
                IMPL.replace("BUILD, 2 pair items open", "REVIEW, last batch committed"), encoding="utf-8")
            out = self.fill()
            self.assertEqual((out["type"], out["stage"], out["event"]), (typ, "BUILD", event))

    def test_step_type_forms(self):
        for line, typ in (("- [~] Step 2a (my/repo) [quick] x", "quick"), ("- [~] Step 2 [learn] x", "build"),
                          ("- [~] Step 2 [ship] x", "build"), ("- [~] Step 2 [build+hole] x", "build"),
                          ("- [~] Step 2 [spike] x", "spike")):
            (self.dir / "Plan.md").write_text(PLAN.replace("- [~] Step 2 [build] the focus", line), encoding="utf-8")
            (self.dir / "Implementation.md").write_text(IMPL.replace("Step 2 [", "Step 2a [") if "2a" in line else IMPL,
                                                        encoding="utf-8")
            self.assertEqual(self.fill()["type"], typ, line)

    def test_no_focus_marker_falls_back_to_implementation_entry(self):
        (self.dir / "Plan.md").write_text(PLAN.replace("[~]", "[ ]"), encoding="utf-8")
        self.assertEqual(self.fill()["type"], "build")
        # the entry's step is done: nothing in focus, clear error
        (self.dir / "Plan.md").write_text(PLAN.replace("[~]", "[x]"), encoding="utf-8")
        out, bad = from_session({}, str(self.dir))
        self.assertEqual((out, bad["error"]), (None, "bad_session"))
        self.assertIn("no step in focus", bad["error_detail"] if "error_detail" in bad else json.dumps(bad))
        # no entry at all
        (self.dir / "Implementation.md").write_text("", encoding="utf-8")
        self.assertEqual(from_session({}, str(self.dir))[1]["error"], "bad_session")

    def test_tasks_page_and_report_are_read_from_the_files(self):
        plan = PLAN.replace("- [~] Step 2 [build] the focus\n", "- [~] Step 2 [build] the focus\n  - [x] 2.1 a\n"
                            "  - [ ] 2.2 b\n  - [~] 2.3 c\n  - [-] 2.4 d\n").replace("after it\n", "after it\n  - [ ] 3.1 e\n")
        (self.dir / "Plan.md").write_text(plan, encoding="utf-8")
        self.assertEqual(self.fill()["open_tasks"], ["2.3", "2.2"])  # the one in progress first
        impl = self.dir / "Implementation.md"
        impl.write_text(IMPL.replace("BUILD, 2 pair items open", "SPEC"), encoding="utf-8")
        out = self.fill()
        self.assertEqual((out["decisions_missing"], out["phase_started"]), (True, True))
        (self.dir / "design").mkdir()
        page = self.dir / "design" / "decisions.md"
        page.write_text("# Decisions\n\n## Phase 2 — Things\n\n## Phase 3 — Other\nNo choices.\n", encoding="utf-8")
        self.assertTrue(self.fill()["decisions_missing"])  # an empty section is no page
        page.write_text("# Decisions\n\n## Phase 2 — Things\nNo choices for you.\n", encoding="utf-8")
        self.assertFalse(self.fill()["decisions_missing"])
        # A done quick step does not mean the phase had its go.
        (self.dir / "Plan.md").write_text(plan.replace("Step 1 [build]", "Step 1 [quick]"), encoding="utf-8")
        self.assertFalse(self.fill()["phase_started"])
        impl.write_text(IMPL.replace("BUILD, 2 pair items open", "REVIEW"), encoding="utf-8")
        self.assertTrue(self.fill({"notes_missing": []})["report_missing"])
        impl.write_text(IMPL.replace("BUILD, 2 pair items open", "REVIEW") + "\n### Report\nDone.\n", encoding="utf-8")
        self.assertFalse(self.fill({"notes_missing": []})["report_missing"])

    def test_notes_folder_is_the_step_repo(self):
        impl = IMPL.replace("BUILD, 2 pair items open", "REVIEW, batch 1").replace(
            "Status:", "Repo: `app`\nStatus:")
        (self.dir / "Implementation.md").write_text(impl, encoding="utf-8")
        ws = self.dir.parents[2]
        (ws / "app").mkdir()
        seen = []
        import agent_turn
        with mock.patch.object(agent_turn, "notes_missing", lambda d, s, cwd: (seen.append(cwd) or ([], False))):
            self.fill()
            self.fill({"event": "fail"})
        self.assertEqual(seen, [ws / "app"])  # not computed for the second call

    def test_no_input_prints_usage_instead_of_waiting(self):
        tty = mock.Mock(isatty=lambda: True, read=mock.Mock(side_effect=AssertionError("read a terminal")))
        err = io.StringIO()
        with mock.patch("sys.stdin", tty), contextlib.redirect_stderr(err):
            self.assertEqual(main(["workflow_next.py"]), 2)
        self.assertIn("usage: workflow_next.py", err.getvalue())
        err = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO("")), contextlib.redirect_stderr(err):
            self.assertEqual(main(["workflow_next.py"]), 2)  # empty pipe
        self.assertIn("update_plan", err.getvalue())
        out = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO('{"type": "quick"}')), contextlib.redirect_stdout(out):
            self.assertEqual(main(["workflow_next.py"]), 0)  # piped JSON still works

    def test_bad_json_and_crash(self):
        for raw in ("[]", "3", "null"):
            for args in ([raw], ["--session", str(self.dir), raw]):
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    code = main(["workflow_next.py", *args])
                self.assertEqual(code, 1)
                self.assertIn("bad json", json.loads(buf.getvalue())["error"])
        buf = io.StringIO()
        with mock.patch("workflow_next.from_session", side_effect=ImportError("x")), contextlib.redirect_stdout(buf):
            code = main(["workflow_next.py", "--session", str(self.dir), "{}"])
        self.assertEqual((code, json.loads(buf.getvalue())["error"]), (1, "bad_session"))

    def test_notes_missing_at_review(self):
        (self.dir / "Implementation.md").write_text(IMPL.replace("BUILD, 2 pair items open", "REVIEW, batch 1"),
                                                    encoding="utf-8")
        (self.dir / "notes").mkdir()
        (self.dir / "notes" / "P2-S2.json").write_text('{"repo": "no-such-repo", "notes": []}', encoding="utf-8")
        out = self.fill()
        self.assertIn("brief", out["notes_missing"])
        self.assertIn("order", out["notes_missing"])
        self.assertFalse(out["notes_waived"])
        # Cards are required in pair only; batch and loop ask for the report instead.
        self.assertEqual(step({**out, "event": "batch_ready", "mode": "pair"})["error"], "notes_missing")
        self.assertEqual(step({**out, "event": "batch_ready"})["error"], "report_missing")

    def test_passed_fields_win(self):
        out = self.fill({"mode": "pair", "stage": "REVIEW", "open_pair_items": 0, "last_in_phase": True,
                         "notes_missing": []})
        self.assertEqual((out["mode"], out["stage"], out["open_pair_items"], out["last_in_phase"], out["notes_missing"]),
                         ("pair", "REVIEW", 0, True, []))
        self.assertNotIn("pace", out)

    def test_cli_with_session(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = main(["workflow_next.py", "--session", str(self.dir), '{"event": "done"}'])
        out = json.loads(buf.getvalue())
        self.assertEqual((code, out["stage"]), (0, "REVIEW"))  # mode batch: pair items do not block

    def test_bad_folder(self):
        for args in (["--session", str(self.dir / "missing"), "{}"], ["--session"]):
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = main(["workflow_next.py", *args])
            out = json.loads(buf.getvalue())
            self.assertEqual((code, out["ok"], out["error"]), (1, False, "bad_session"), args)


class LastTask(unittest.TestCase):
    def test_after_the_last_task_the_whole_step_is_reread(self):
        r = step({"type": "build", "stage": "BUILD", "mode": "batch", "event": "task_done"})
        self.assertEqual((r["ok"], r["stage"]), (True, "BUILD"))
        self.assertIn("reread the whole step's diff", r["message"])


class TaskParsing(unittest.TestCase):
    def test_open_tasks_reads_the_plan_as_plan_ts_does(self):
        plan = ("# P\n### Phase 1 — A\n- [~] Step 1 [build]: a\n  - [x] 1.1 x\n  - [ ] 1.2 y\n    - [ ] 1.2.1 sub\n"
                "```\n  - [ ] 1.9 in a fence\n```\n### Phase 2 — B\n- [ ] Step 1 [build]: b\n  - [ ] 1.3 z\n")
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "Plan.md").write_text(plan, encoding="utf-8")
            self.assertEqual(open_tasks(Path(d), "P1/S1"), ["1.2"])
            self.assertEqual(open_tasks(Path(d), "P2/S1"), ["1.3"])
            (Path(d) / "Plan.md").write_text("## Phase 1 — A\n- [~] Step 2a1 [build]: a\n  - [ ] 2a1.1 x\n", encoding="utf-8")
            self.assertEqual(open_tasks(Path(d), "P1/S2a1"), ["2a1.1"])


if __name__ == "__main__":
    unittest.main()


class EventsFitTheStep(unittest.TestCase):
    """Phase 52 Step 1: the events an agent sends in practice (notes from the lan-router run)."""

    def test_go_enters_quick_and_spike_build(self):
        for t in ("quick", "spike"):
            out = step({"type": t, "stage": "BUILD", "event": "go"})
            self.assertEqual((out["ok"], out["stage"]), (True, "BUILD"), t)

    def test_commit_fits_close_for_every_type(self):
        for t in ("quick", "spike", "build"):
            before = step({"type": t, "stage": "CLOSE"})
            out = step({"type": t, "stage": "CLOSE", "event": "commit"})
            self.assertEqual((out["ok"], out["stage"]), (True, "CLOSE"), t)
            self.assertEqual(out["required_now"], before["required_now"], t)
            self.assertEqual(out["valid_next_events"], ["closed"], t)

    def test_redesign_goes_back_to_spec_then_go_returns(self):
        for stage in ("BUILD", "DEBUG"):
            out = step({"type": "build", "stage": stage, "event": "redesign", "mode": "loop"})
            self.assertEqual((out["ok"], out["stage"]), (True, "SPEC"), stage)
            self.assertEqual(out["required_now"], ["design_change"])
            self.assertEqual(out["valid_next_events"], ["go"])
        back = step({"type": "build", "stage": "SPEC", "event": "go", "mode": "loop"})
        self.assertEqual(back["stage"], "BUILD")

    def test_redesign_does_not_fit_a_quick_step(self):
        out = step({"type": "quick", "stage": "BUILD", "event": "redesign"})
        self.assertEqual(out["error"], "bad_event")
        self.assertIn("Send: done", out["message"])

    def test_every_refusal_names_the_events_to_send(self):
        cases = [({"type": "quick", "stage": "CLOSE", "event": "go"}, "Send: closed"),
                 ({"type": "spike", "stage": "BUILD", "event": "done"}, "Send: timebox_up"),
                 ({"type": "build", "stage": "SPEC", "event": "commit"}, "Send: go"),
                 ({"type": "build", "stage": "REVIEW", "event": "go"}, "Send: batch_ready"),
                 ({"type": "build", "stage": "BUILD", "event": "batch_ready", "mode": "loop"}, "Send: ")]
        for data, want in cases:
            out = step(data)
            self.assertFalse(out["ok"], data)
            self.assertIn(want, out["message"], data)
            self.assertIn(f"{data['type']}/{data['stage']}", out["message"], data)
