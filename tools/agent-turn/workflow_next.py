#!/usr/bin/env python3
"""Stateless rules for the session-workflow build loop: "where am I" -> "what's next".

Encodes the loop once, in code, so a session-* skill does not re-derive the
stage rules from memory of a long AGENTS.md each turn. step() reads and writes
nothing: no file, no session path, no events.jsonl. Pure function of its
input JSON to its output JSON.

    workflow_next.py '{"type": "build", "stage": "SPEC", "event": "go"}'
    echo '{"type": "quick", "stage": "BUILD", "event": "done", "behavior_change": false}' | workflow_next.py

Input fields:
  type   "build" | "quick" | "spike"   (required)
  stage  current stage name. Omit on the very first call for this step;
         defaults to SPEC for build, BUILD for quick/spike.
  event  what just happened. Omit (or use "enter") to ask what's required at
         the current stage without advancing it.
         pair build/BUILD also takes "undo" (one move back; stays in BUILD).
         CLOSE takes "closed" once the work it lists is done; "enter" there
         repeats the list; any other event is already_closed.
  has_logic        accepted and ignored (old callers send it): the hole is
                   gone in every mode.
                   build/SPEC required_now, in order: design_questions(1-2),
                   code_plan (Implementation.md's `### Code` section: code
                   references, interfaces, test cases; `session-ui check`
                   warns `implementation-code` when a step is past SPEC
                   without it).
  spec_written     build/SPEC only: true when Implementation.md already holds the step's
                   `### Code` section (session-design wrote the approved design). required_now
                   is then ["go"]: the step waits on the user's go. Default false.
  behavior_change  quick/BUILD "done" only: default true.
  more_batches     build/REVIEW "commit" only: another batch still to review.
                   Default false (this is the last batch).
  mode             "pair" (default) | "batch" | "loop": the session's mode from
                   Plan.md's header. An unknown mode returns ok: false with
                   error "bad_mode".
                   pair: the user says each move. build/BUILD lists the open
                   pair items (see open_pair_items); REVIEW needs the user's
                   "commit"; a failing test needs "user_guess_first".
                   batch, loop: SPEC needs the phase's decision page; the agent
                   commits itself (batch: per task, loop: per step); REVIEW is one review of the whole
                   step, with a report; a failing test needs "agent_diagnoses"
                   (the agent finds and fixes the cause). batch waits for the
                   user twice: "go" on the phase's first build step, and
                   "approved" at each step's REVIEW. loop never waits.
  pace             old name, still read when `mode` is absent: "full" and
                   "light" map to pair, "loop" to loop. `mode` wins when both
                   are given. An unknown pace returns ok: false with error
                   "bad_pace".
  open_pair_items  pair, build/BUILD only: how many `pair` items of the
                   `### Code` section are still open (int >= 0, default 0).
                   Pass it on SPEC "go" too. While > 0, required_now is
                   ["move (N pair items open)"] ("1 pair item open"),
                   valid_next_events is ["move_done", "enter"], event
                   "move_done" stays in BUILD (pass the new count; its message
                   says the move is recorded), and "done" returns ok: false
                   with error "pair_items_open".
                   Not an int >= 0: ok: false, error "bad_open_pair_items".
  design_next      pair, build/BUILD only: the task of the first open pair item
                   when that item is marked "(pair, to design)": required_now is
                   then ["task_design (1.2, the user's)"], and no move is asked.
  cause_stated     pair only, build/BUILD "fail" and build/DEBUG "enter": true
                   when the agent already stated the cause as a fact. The
                   guess is then skipped: required_now is []. Default false.
  notes_missing    build/REVIEW "batch_ready" only: what the step's agent notes
                   still lack (staged files with no note, "brief", "order"),
                   from agent_turn.py. Non-empty: ok: false, error
                   "notes_missing", required_now ["notes: <items>"]. Default [].
  notes_waived     true when the user said "skip notes": notes_missing is
                   ignored. Default false.
  decisions_missing  batch, loop, build/SPEC: true when design/decisions.md has
                   no `## Phase N` section for the step's phase. "go" is then
                   refused: error "decisions_missing". Default false.
  phase_started    batch, build/SPEC: true when the phase already has a done
                   step, so the user's go for the phase was given. Default false.
  open_tasks       ids of the step's tasks still open in Plan.md, in order.
                   "done" and "closed" are refused while one is left: error
                   "tasks_open". BUILD's message names the next one; event
                   "task_done" (a task's code is committed and ticked) stays in
                   BUILD. Default [].
  report_missing   batch, loop, build/REVIEW "batch_ready": true when the step's
                   entry has no `### Report`. Refused: error "report_missing".
                   Default false.
  guide_missing    build/REVIEW "batch_ready" only: true when the session has
                   cognitune guides on (Plan.md **Guides:** cognitune, and the
                   cognitune-guide skill installed) and the call gave no guide
                   link and no "skip". ok: false, error "guide_missing",
                   required_now ["guide: cognitune guide on the staged diff"].
                   Checked after notes_missing. Default false.
  last_in_phase    batch and loop, on arrival at CLOSE (build, quick, spike): true
                   when this is the phase's last step; required_now then also
                   holds "phase_review". Default false.

Output fields: ok, stage (always a string; "" when `type` itself was invalid,
since there's no stage machine to place it in), required_now (list; non-empty
at SPEC, REVIEW (pair), DEBUG, and on arrival at CLOSE — at BUILD it's empty
unless pair items are open, so check valid_next_events there instead), message, valid_next_events. A bad
(type, stage, event) combination returns ok: false with the same stage, an
error, and the events that *would* have been valid, so the caller can
self-correct instead of guessing.

This is advisory, not a hard gate: nothing in Claude Code forces a skill to
call this script, or to obey a nonzero exit if it does. Its job is removing
the chance the rules are misremembered or quietly reinterpreted under
pressure, not making skipping impossible.

With `--session <dir>` (a session folder) the CLI, not step(), fills each field
the JSON leaves out from the files: mode/pace (Plan.md header), type (the `[~]`
step), stage (Implementation.md `Status:`), open_pair_items, last_in_phase and,
at build/REVIEW, notes_missing/notes_waived (agent_turn.py's rule). Passed
fields win; a missing folder or Plan.md gives ok: false, error "bad_session".

    workflow_next.py --session .claude/sessions/feat-x '{"event": "done"}'

Standard library only, matching every other tool in this folder.
"""

import json
import re
import sys
from pathlib import Path

STAGES = {
    "build": ["SPEC", "BUILD", "REVIEW", "DEBUG", "CLOSE"],
    "quick": ["BUILD", "CLOSE"],
    "spike": ["BUILD", "CLOSE"],
}
DEFAULT_START = {"build": "SPEC", "quick": "BUILD", "spike": "BUILD"}
MODES = ("pair", "batch", "loop")
PACE_TO_MODE = {"full": "pair", "light": "pair", "loop": "loop"}
# Old BUILD events, read as "done" until every caller sends "done".
LEGACY_DONE = ("hole_filled", "hole_waived", "no_hole")


def _resolve_mode(inp):
    """(mode, None) or (None, (error, message)). `mode` wins over the old `pace`."""
    mode = inp.get("mode")
    if mode:
        if mode in MODES:
            return mode, None
        return None, ("bad_mode", f"unknown mode {mode!r}; use pair, batch or loop.")
    pace = inp.get("pace")
    if not pace:
        return "pair", None
    if isinstance(pace, str) and pace in PACE_TO_MODE:
        return PACE_TO_MODE[pace], None
    return None, ("bad_pace", f"unknown pace {pace!r}; use full, light or loop (or mode: pair, batch, loop).")


def _spec_required():
    return ["design_questions(1-2)", "code_plan"]


def _review(mode, staged):
    """required_now at REVIEW: the batch summary, then the user's "commit" (pair only)."""
    if mode != "pair":
        return []
    return ["commit"] if staged else ["batch_summary"]


def _items(n):
    return f"{n} pair item{'' if n == 1 else 's'}"


def _open_tasks(data):
    tasks = data.get("open_tasks")
    return [str(t) for t in tasks] if isinstance(tasks, list) else []


def _tasks_open(stage, tasks, events):
    return _result(False, stage, [f"tasks: {', '.join(tasks)}"],
                   f"Task{'' if len(tasks) == 1 else 's'} {', '.join(tasks)} still open in Plan.md: finish and tick "
                   "them [x], or drop one with [-] on the user's word.", events, error="tasks_open")


def _build_state(mode, open_items, event="go", tasks=(), design_next=None):
    """(required_now, message, valid_next_events) while a build step sits in BUILD.

    With pair items open the message follows the event: "go" is the first build call,
    "move_done" records a move, "enter" is a resume or a re-opened item.
    """
    if mode != "pair":
        if tasks and mode == "loop":  # nobody reads the commits one by one, and each extra turn costs tokens
            return ([], f"Build the step as one piece: tasks {', '.join(tasks)}, each with its tests. Run the tests, reread the whole "
                    "diff as a reviewer, call with event=done and summary and tests (the tool ticks the tasks and writes the journal line), then make one commit with them.", ["done", "task_done", "fail"])
        if tasks:
            return ([], f"Build task {tasks[0]} with its tests; when they pass, call with event=task_done (the tool ticks it), then commit the task with its tick." + (" Then go on to the next task." if len(tasks) > 1 else ""),
                    ["task_done", "fail"])
        if event == "task_done":
            return ([], "Every task is done. Run all tests, reread the whole step's diff as a reviewer, fix and commit what "
                    "you find, then call with event=done and summary and tests (the tool writes the journal line); commit it with the step.", ["done", "fail"])
        return ([], "Build the step and run the tests. Call again with event=done and summary and tests (the tool writes the journal line), or fail; then commit.",
                ["done", "fail"])
    if design_next and event != "undo":
        return ([f"task_design ({design_next}, the user's)"],
                f"{design_next} is the user's to design before any code of it (topic pair-design): "
                "first what the code does today, then their four answers. Build the agent tasks before it alone. Write their design in Implementation.md in "
                "place of the \"to design\" line, then call with event=enter.", ["enter", "undo"])
    if open_items > 0:
        req, events = [f"move ({_items(open_items)} open)"], ["move_done", "undo", "enter"]
        if event == "move_done":
            return req, "Move recorded. Wait for the user's next move or \"next item\".", events
        if event == "undo":
            return req, "Move undone (one level). Pass the new open_pair_items; wait for the user's next move.", events
        if event == "enter":
            return req, "Wait for the user's move on the open pair item(s).", events
        return (req,
                "Build the agent items alone. For each pair item the user says the move; write only "
                "that move and stop. Call again with event=move_done (and the new open_pair_items).",
                events)
    if event == "undo":
        return ([], "Move undone (one level). If it re-opens an item, pass the new open_pair_items; "
                "otherwise run the tests. Call again with event=done (with summary and tests) or fail.", ["move_done", "undo", "done", "fail"])
    return ([], "No pair item is open. Run the tests. Call again with event=done and summary and tests (the tool ticks the tasks and writes the journal line), or fail.",
            ["move_done", "undo", "done", "fail"])


CLOSE_MSG = ("Last batch committed. Ask the user to close the step; on their yes call with event=closed: the tool checks off "
             "the step, archives Implementation.md and moves a finished phase. "
             "To practise on this step's code, point the user at cognitune (npx cognitune <repo>, Changes view).")
REPORT_MSG = ("One review for the whole step. Write ### Report in Implementation.md: what changed per task, how to try it, "
              "what to know (risks, what you decided). Call again with event=batch_ready.")
CLOSE_MSG_AGENT = ("The step is reviewed. Call with event=closed: the tool checks off the step, archives Implementation.md "
                   "and moves a finished phase. Commit those files with the next step's first commit.")
CLOSE_WORK = ["journal_line", "implementation_archive", "plan_checkoff"]


def _close(event, required, message, tasks=(), mode="pair"):
    """CLOSE, for every type: "enter" repeats what is left to do, "closed" ends the step.

    The rules are stateless, so "closed" is trusted; `session-ui check --drift` catches a missed journal
    line or an unchecked step. Any other event is already_closed.
    """
    if event == "enter":
        return _result(True, "CLOSE", required, message, ["closed"])
    if event == "closed" and tasks:
        return _tasks_open("CLOSE", list(tasks), ["closed"])
    if event == "closed":
        return _result(True, "CLOSE", [], "Step closed. Pick the next step (session-plan)." if mode == "pair" else
                       "Step closed. Take the next open step in the plan's order; none left in the phase: the phase review first.", [])
    if event == "commit":  # committing is part of closing (pair: on the user's "commit")
        return _result(True, "CLOSE", required, "Committed. " + message, ["closed"])
    return _result(False, "CLOSE", required, f"event {event!r} does not fit stage CLOSE; the step is closing. "
                   "Finish the work listed, then call again with event=closed.", ["closed"], error="already_closed")


def _refusal(wf_type, stage, event, valid, error):
    """Every refused event says the same three things: what was sent, where the step is, what to send."""
    closing = " The step is closing: finish the work listed first." if error == "already_closed" else ""
    return f"event {event!r} does not fit {wf_type}/{stage}.{closing} Send: {', '.join(valid) or 'nothing yet'}."


def _result(ok, stage, required_now, message, valid_next_events, error=None):
    out = {"ok": ok, "stage": stage, "required_now": required_now, "message": message,
           "valid_next_events": valid_next_events}
    if error is not None:
        out["error"] = error
    return out


def step(data):
    """One transition. `data` is the parsed input dict. Returns the output dict."""
    wf_type = data.get("type")
    if wf_type not in STAGES:
        return _result(False, data.get("stage") or "", [], f"unknown type {wf_type!r}; use build, quick or spike.",
                        [], error="bad_type")

    stage = data.get("stage") or DEFAULT_START[wf_type]
    if stage not in STAGES[wf_type]:
        return _result(False, stage, [], f"unknown stage {stage!r} for type {wf_type}.", [],
                        error="bad_stage")

    mode, bad = _resolve_mode(data)
    if bad:
        return _result(False, stage, [], bad[1], [], error=bad[0])

    event = data.get("event") or "enter"

    if wf_type == "build":
        out = _step_build(stage, event, data, mode)
    elif wf_type == "quick":
        out = _step_quick(stage, event, data)
    else:
        out = _step_spike(stage, event, data)
    if not out["ok"] and out.get("error") in ("bad_event", "already_closed"):
        out["message"] = _refusal(wf_type, out["stage"], event, out["valid_next_events"], out["error"])
    if (out["ok"] and out["stage"] == "CLOSE" and mode != "pair" and data.get("last_in_phase") is True
            and out["required_now"]):
        out["required_now"] = out["required_now"] + ["phase_review"]
        out["message"] += (" Last step of the phase: a separate reviewer (a subagent) checks the whole phase's diff; "
                           "review it yourself only when subagents are not available.")
    return out


def _step_build(stage, event, data, mode):
    summary, commit = _review(mode, False), _review(mode, True)
    agent_debug = mode != "pair"
    debug_req = ["agent_diagnoses"] if agent_debug else ["user_guess_first"]
    cause_stated = not agent_debug and data.get("cause_stated") is True
    stated_msg = ("Cause already stated: point at the line; inside a pair item the user says the fix move. "
                  "Call again with event=cause_found.")
    # Pair mode only; null means "not given". A bad count is an error at BUILD, ignored elsewhere.
    open_items = (data.get("open_pair_items") or 0) if mode == "pair" else 0
    if isinstance(open_items, bool) or not isinstance(open_items, int) or open_items < 0:
        if stage != "BUILD":
            open_items = 0
    if isinstance(open_items, bool) or not isinstance(open_items, int) or open_items < 0:
        return _result(False, stage, [], f"open_pair_items must be an int >= 0, got {open_items!r}.", [],
                        error="bad_open_pair_items")
    tasks = _open_tasks(data)
    build_req, build_msg, build_events = _build_state(mode, open_items, event, tasks, data.get("design_next"))

    if stage == "SPEC" and mode != "pair":
        page = data.get("decisions_missing") is True
        written = data.get("spec_written") is True
        ask = mode == "batch" and data.get("phase_started") is not True
        if event == "enter":
            if page or not written:
                return _result(True, "SPEC", (["decision_page"] if page else []) + ([] if written else ["code_plan"]),
                               ("Write the phase's decision page (design/decisions.md, ## Phase N). " if page else "")
                               + ("" if written else "Write the short step design in Implementation.md (Approach, Code, "
                                  "Edge cases, Tests). ")
                               + ("Then wait for the user's \"go\" for the phase." if ask
                                  else "Then call again with event=go; no wait."), ["go"])
            if ask:
                return _result(True, "SPEC", ["go"], "The decision page is written. Wait for the user's \"go\" for "
                               "the phase.", ["go"])
            return _result(True, "SPEC", [], "The step design is written. Call again with event=go; no wait.", ["go"])
        if event == "go" and page:
            return _result(False, "SPEC", ["decision_page"],
                           "design/decisions.md has no section for this phase. Write the choices the user would see "
                           "or use (or say there are none), each with an example of both outcomes and your pick, and "
                           "what you decided yourself. Then call again with event=go.",
                           ["go"], error="decisions_missing")

    if stage == "SPEC":
        if event == "enter" and data.get("spec_written") is True:
            return _result(True, "SPEC", ["go"], "The step design is written. Wait for the user's \"go\".", ["go"])
        if event == "enter":
            return _result(True, "SPEC", _spec_required(),
                            "Ask the choices that touch more than one task, then write Implementation.md with its ### Code "
                            "section: the agent items designed, each pair task one line marked \"(pair, to design)\".",
                            ["go"])
        if event == "go" and mode == "pair" and data.get("spec_written") is False:
            return _result(False, "SPEC", ["code_plan"],
                           "Implementation.md has no entry for this step that the tools can read. It starts with the heading "
                           "\"## Phase N / Step M [build] — <title>\" and has a \"### Code\" section. Fix it, then call again with event=go.",
                           ["go"], error="spec_missing")
        if event == "go":
            return _result(True, "BUILD", build_req, build_msg, build_events)
        return _result(False, "SPEC", [], f"event {event!r} does not fit stage SPEC.", ["go"],
                        error="bad_event")

    if stage in ("BUILD", "DEBUG") and event == "redesign":
        return _result(True, "SPEC", ["design_change"],
                        "The design proved wrong mid-BUILD: session-design rewrites the affected part of "
                        "Implementation.md and sets Status to SPEC" + (" (mode " + mode + ": no wait for go)" if mode != "pair" else
                        "; the user approves it") + ". Call again with event=go.", ["go"])

    if stage == "BUILD":
        if event in ("enter", "task_done") or (event in ("move_done", "undo") and mode == "pair"):
            return _result(True, "BUILD", build_req, build_msg, build_events)
        if event == "done" or event in LEGACY_DONE:
            if open_items > 0:
                return _result(False, "BUILD", build_req,
                                f"{_items(open_items)} still open; the step is not done.",
                                build_events, error="pair_items_open")
            if tasks:
                return _tasks_open("BUILD", tasks, build_events)
            if mode != "pair":
                return _result(True, "REVIEW", ["report"], REPORT_MSG, ["batch_ready"])
            return _result(True, "REVIEW", summary,
                            "Stage the step's change and give a 3-line summary. "
                            "Call again with event=batch_ready.",
                            ["batch_ready"])
        if event == "fail":
            if agent_debug:
                return _result(True, "DEBUG", debug_req,
                                f"A test failed (mode {mode}). The agent diagnoses and fixes it itself and "
                                "writes the cause in Implementation.md's BUILD notes. If a reasonable attempt does "
                                "not fix it, stop the run and journal a note. Call again with event=cause_found.",
                                ["cause_found"])
            if cause_stated:
                return _result(True, "DEBUG", [], stated_msg, ["cause_found"])
            return _result(True, "DEBUG", debug_req,
                            "A test failed. The user guesses the cause first. Inside a pair item the fix is a move "
                            "the user says; elsewhere the agent fixes it. Call again with event=cause_found.",
                            ["cause_found"])
        return _result(False, "BUILD", build_req, f"event {event!r} does not fit stage BUILD.",
                        build_events, error="bad_event")

    if stage == "DEBUG":
        if event == "enter":
            if cause_stated:
                return _result(True, "DEBUG", [], stated_msg, ["cause_found"])
            return _result(True, "DEBUG", debug_req,
                            f"The agent diagnoses and fixes the cause itself (mode {mode})." if agent_debug
                            else "Get the user's first guess at the cause before showing any evidence.",
                            ["cause_found"])
        if event == "cause_found":
            return _result(True, "BUILD", build_req, "Resume building.", build_events)
        return _result(False, "DEBUG", debug_req, f"event {event!r} does not fit stage DEBUG.",
                        ["cause_found"], error="bad_event")

    if stage == "REVIEW" and mode != "pair":
        approve = ["approved"]
        if event == "enter":
            return _result(True, "REVIEW", ["report"], REPORT_MSG, ["batch_ready"] + approve)
        if event == "batch_ready" and tasks:
            return _tasks_open("REVIEW", tasks, ["batch_ready"])
        if event == "batch_ready" and data.get("report_missing") is True:
            return _result(False, "REVIEW", ["report"], REPORT_MSG, ["batch_ready"], error="report_missing")
        if event == "batch_ready" and data.get("guide_missing") is True:
            return _result(False, "REVIEW", ["guide: one cognitune guide for the whole step"],
                           "Write one cognitune guide on the step's commits (cognitune-guide skill; base = the commit "
                           "before the step, head = its last commit; a part per task, in reading order) and pass its "
                           "link as guide, or guide=\"skip\" when the user says \"skip guide\". "
                           "Then call again with event=batch_ready.", ["batch_ready"], error="guide_missing")
        if event == "batch_ready" and mode == "batch":
            return _result(True, "REVIEW", ["user_review"],
                           "Give the user the report (and the guide's link) and wait. A change they ask for is a new "
                           "commit, then event=batch_ready again. When they approve, call with event=approved.", approve + ["batch_ready"])
        if event in ("batch_ready", "approved", "commit"):
            return _result(True, "CLOSE", CLOSE_WORK, CLOSE_MSG_AGENT, ["closed"])
        return _result(False, "REVIEW", ["report"], f"event {event!r} does not fit stage REVIEW.",
                       ["batch_ready"] + approve, error="bad_event")

    if stage == "REVIEW":
        if event == "enter":
            return _result(True, "REVIEW", summary,
                            "Stage a batch and give its 3-line summary. Call again with event=batch_ready.",
                            ["batch_ready", "commit"])
        missing = data.get("notes_missing") or []
        if event == "batch_ready" and missing and data.get("notes_waived") is not True:
            return _result(False, "REVIEW", ["notes: " + ", ".join(str(m) for m in missing)],
                            "Leave notes on the staged files with the note tool (and a brief and an order), "
                            "or the user says \"skip notes\". Then call again with event=batch_ready.",
                            ["batch_ready"], error="notes_missing")
        if event == "batch_ready" and data.get("guide_missing") is True:
            return _result(False, "REVIEW", ["guide: cognitune guide on the staged diff"],
                            "Write a cognitune guide on the staged diff (cognitune-guide skill, head STAGED) and pass "
                            "its link as guide, or guide=\"skip\" when the user says \"skip guide\". "
                            "Then call again with event=batch_ready.",
                            ["batch_ready"], error="guide_missing")
        if event == "batch_ready":
            return _result(True, "REVIEW", commit,
                            "The user reviews the batch, asks or changes anything, then says \"commit\". "
                            "Call again with event=commit.",
                            ["commit"])
        if event == "commit":
            more = bool(data.get("more_batches", False))
            if more:
                return _result(True, "REVIEW", summary,
                                "Batch committed. Stage the next batch and give its 3-line summary. "
                                "Call again with event=batch_ready.",
                                ["batch_ready"])
            return _result(True, "CLOSE", CLOSE_WORK, CLOSE_MSG, ["closed"])
        return _result(False, "REVIEW", summary, f"event {event!r} does not fit stage REVIEW.",
                        ["batch_ready", "commit"], error="bad_event")

    if stage == "CLOSE":
        return _close(event, CLOSE_WORK, CLOSE_MSG if mode == "pair" else CLOSE_MSG_AGENT, tasks, mode)

    return _result(False, stage, [], f"no rule for build/{stage}.", [], error="no_rule")


def _step_quick(stage, event, data):
    if stage == "BUILD":
        if event == "enter":
            return _result(True, "BUILD", [], "Build from the Plan.md step text.", ["done"])
        if event == "go":  # the user's word to start: the same as entering
            return _result(True, "BUILD", [], "Build from the Plan.md step text.", ["done"])
        if event == "task_done":
            return _result(True, "BUILD", [], "Go on with the next task.", ["task_done", "done"])
        if event == "done" and _open_tasks(data):
            return _tasks_open("BUILD", _open_tasks(data), ["task_done", "done"])
        if event == "done":
            behavior_change = bool(data.get("behavior_change", True))
            if behavior_change:
                return _result(True, "CLOSE", ["tests_pass"], "Run the tests; report the result.", ["closed"])
            return _result(True, "CLOSE", ["proof"],
                            "No behavior change: give one proof instead (build passes, tests unchanged, "
                            "AST/asset hash identical).", ["closed"])
        return _result(False, "BUILD", [], f"event {event!r} does not fit quick/BUILD.", ["done"],
                        error="bad_event")
    if stage == "CLOSE":
        return _close(event, ["tests_pass"], "Report the test result (or the proof), journal the step and check it "
                      "off. Call again with event=closed.", _open_tasks(data))
    return _result(False, stage, [], f"no rule for quick/{stage}.", [], error="no_rule")


def _step_spike(stage, event, data):
    if stage == "BUILD":
        if event == "enter":
            return _result(True, "BUILD", [], "Throwaway code against the time box.", ["timebox_up"])
        if event == "go":
            return _result(True, "BUILD", [], "Throwaway code against the time box.", ["timebox_up"])
        if event == "timebox_up":
            return _result(True, "CLOSE", ["findings_list"],
                            "Write the findings list; session-plan re-plans from it. The code is not merged.",
                            ["closed"])
        return _result(False, "BUILD", [], f"event {event!r} does not fit spike/BUILD.", ["timebox_up"],
                        error="bad_event")
    if stage == "CLOSE":
        return _close(event, ["findings_list"], "Write the findings list; session-plan re-plans from it. "
                      "Call again with event=closed.")
    return _result(False, stage, [], f"no rule for spike/{stage}.", [], error="no_rule")


# --- --session: fill fields from the session files (CLI only; step() stays pure) ---

PAIR_MARK = re.compile(r"[(\[`]\s*pair\b([^)\]`]*)[)\]`]", re.I)  # plan.ts PAIR_MARK


def _open_pair_items(session_dir, focus):
    """`pair` bullets of the step's `### Code` section not marked done (plan.ts openPairItems), or None."""
    return _pair_scan(session_dir, focus)[0]


def _pair_scan(session_dir, focus):
    """(open `pair` bullets or None, the first one's task when it is marked "to design"): plan.ts openPairItems, designNext."""
    m = re.fullmatch(r"P(\w+)/S(\w+)", focus, re.I)
    try:
        lines = (session_dir / "Implementation.md").read_text(encoding="utf-8").splitlines()
    except OSError:
        return None, None
    head = re.compile(rf"^#{{2,3}}\s+(?:\d{{4}}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+{m.group(1)}\s*/\s*Step\s+{m.group(2)}\b", re.I)
    start = next((i for i, line in enumerate(lines) if head.match(line)), None)
    if start is None:
        return None, None
    in_code = fence = False
    count, todo = 0, None
    for line in lines[start + 1:]:
        if re.match(r"^\s*(```|~~~)", line):
            fence = not fence
            continue
        if fence:
            continue
        if re.match(r"^#{1,3}\s", line):
            if in_code or re.match(r"^#{1,2}\s", line):
                break  # end of the Code section, or of the step's block
            in_code = bool(re.match(r"^###\s+(?:\*\*)?Code\b", line, re.I))
            continue
        pm = in_code and re.match(r"^\s*[-*+]\s", line) and PAIR_MARK.search(line)
        if pm and not re.search(r"\bdone\b", pm.group(1), re.I):
            count += 1
            if count == 1 and re.search(r"\bto design\b", pm.group(1), re.I):
                task = re.search(r"\b\d+(?:[a-z]\d*)?\.\d+\b", line[:line.index(pm.group(0))], re.I)
                todo = task.group(0) if task else "the step"
    return count, todo


def design_next(session_dir, focus):
    """The next open pair item when it still waits on the user's design: its task number, "the step" without one, or None.

    A `(pair)` task of Plan.md whose turn it is and that has no pair item in Implementation.md waits on it too.
    """
    count, todo = _pair_scan(session_dir, focus)
    if todo or count:
        return todo
    block, step_no = _phase_block(session_dir, focus)
    tasks = open_tasks(session_dir, focus)
    if not tasks or not re.search(rf"^\s*- \[[ ~]\]\s+{re.escape(tasks[0])}\s+\(pair\)", block, re.M | re.I):
        return None
    try:
        text = (session_dir / "Implementation.md").read_text(encoding="utf-8")
    except OSError:
        text = ""
    # Every item of it is marked done: it is designed and built, only its tick is missing.
    return None if re.search(rf"^\s*[-*+]\s.*\b{re.escape(tasks[0])}\b.*\(pair, done\)", text, re.M | re.I) else tasks[0]


def _spec_written(session_dir, focus):
    """True when the focus step's Implementation.md entry has a `### Code` section."""
    return _has_section(session_dir, focus, "Code")


def _phase_block(session_dir, focus):
    """(text of the focus step's phase in Plan.md, step number); ("", number) when there is none."""
    phase, step_no = re.fullmatch(r"P(\w+)/S(\w+)", focus, re.I).groups()
    text = re.sub(r"^\s*(```|~~~).*?^\s*\1[^\n]*$", "", (session_dir / "Plan.md").read_text(encoding="utf-8"), flags=re.M | re.S)
    head = re.search(rf"^(##+)\s+(?:\*\*)?(?:\d{{4}}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+{phase}\b", text, re.M | re.I)
    # Up to the next heading of the same level or above.
    block = head and re.compile(rf"(.*?)(?=^#{{1,{len(head.group(1))}}}\s|\Z)", re.M | re.S).match(text, head.end())
    return (block.group(1) if block else ""), step_no


def open_tasks(session_dir, focus):
    """Ids of the focus step's `[ ]` and `[~]` numbered tasks in Plan.md (plan.ts Task), the one in progress first."""
    tasks = _tasks(session_dir, focus)
    return [i for i, mark in tasks if mark == "~"] + [i for i, mark in tasks if mark == " "]


def done_tasks(session_dir, focus):
    return [i for i, mark in _tasks(session_dir, focus) if mark in "xX"]


def _tasks(session_dir, focus):
    """(id, marker) of each numbered task under the focus step."""
    block, step_no = _phase_block(session_dir, focus)
    out, inside = [], False
    for line in block.splitlines():
        if re.match(r"^\s*- \[.\]\*?\s+(?:\*\*)?Step\s+\w", line):
            inside = bool(re.match(rf"^\s*- \[.\]\*?\s+(?:\*\*)?Step\s+{re.escape(step_no)}\b", line, re.I))
        m = inside and re.match(r"^\s+[-*+]\s+\[([ ~xX-])\]\s+(?:\*\*)?(\d+(?:[a-z]\d*)?\.\d+)(?:\*\*)?[:.]?\s", line, re.I)
        if m:
            out.append((m.group(2), m.group(1)))
    return out


def _phase_started(session_dir, focus):
    """True when a build step of the focus step's phase is done: the user's go for the phase was given.

    A done quick or spike step says nothing: those start without a decision page.
    """
    block, _ = _phase_block(session_dir, focus)
    return any(re.search(r"\[\s*(build|learn|ship)\b", line, re.I)
               for line in re.findall(r"^\s*- \[[xX]\]\*?\s+(?:\*\*)?Step\s+\w.*$", block, re.M))


def _decisions_missing(session_dir, focus):
    """True when design/decisions.md has no `## Phase N` section with text for the focus step's phase."""
    phase = re.fullmatch(r"P(\w+)/S(\w+)", focus, re.I).group(1)
    try:
        text = (session_dir / "design" / "decisions.md").read_text(encoding="utf-8")
    except OSError:
        return True
    m = re.search(rf"^##\s+Phase\s+{re.escape(phase)}\b[^\n]*\n(.*?)(?=^## |\Z)", text, re.M | re.S | re.I)
    return not (m and m.group(1).strip())


def _has_section(session_dir, focus, name):
    """True when the focus step's Implementation.md entry has a `### <name>` section."""
    m = re.fullmatch(r"P(\w+)/S(\w+)", focus, re.I)
    try:
        lines = (session_dir / "Implementation.md").read_text(encoding="utf-8").splitlines()
    except OSError:
        return False
    head = re.compile(rf"^#{{2,3}}\s+(?:\d{{4}}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+{m.group(1)}\s*/\s*Step\s+{m.group(2)}\b", re.I)
    start = next((i for i, line in enumerate(lines) if head.match(line)), None)
    for line in lines[start + 1:] if start is not None else []:
        if re.match(r"^#{1,2}\s", line):
            return False
        if re.match(rf"^###\s+(?:\*\*)?{name}\b", line, re.I):
            return True
    return False


def step_facts(session_dir, focus, stage):
    """What the rules need to know about tasks, the decision page and the report, read from the session files."""
    facts = {"open_tasks": open_tasks(session_dir, focus)}
    if stage == "SPEC":
        facts["decisions_missing"] = _decisions_missing(session_dir, focus)
        facts["phase_started"] = _phase_started(session_dir, focus)
    todo = design_next(session_dir, focus)
    if todo:
        facts["design_next"] = todo
    if stage == "REVIEW":
        facts["report_missing"] = not _has_section(session_dir, focus, "Report")
    return facts


def _last_in_phase(session_dir, focus):
    """True when no other `[ ]` or `[~]` step is left in the focus step's phase of Plan.md."""
    phase, step_no = re.fullmatch(r"P(\w+)/S(\w+)", focus, re.I).groups()
    text = (session_dir / "Plan.md").read_text(encoding="utf-8")
    block = re.search(rf"^## Phase {phase}\b(.*?)(?=^## |\Z)", text, re.M | re.S | re.I)
    open_steps = re.findall(r"^\s*- \[[ ~]\] Step\s+(\w+)", block.group(1) if block else "", re.M)
    return not [s for s in open_steps if s.upper() != step_no.upper()]


STATUS = re.compile(r"^(SPEC|BUILD|REVIEW|CLOSE|DEBUG)\b[,:\s]*(.*)$", re.I)  # core.ts STATUS
DEBUGGING = re.compile(r"\b(debug\w*|diagnos\w*)\b|\bcause\s+not\s+(yet\s+)?found\b", re.I)  # core.ts DEBUGGING


def _stage_event(status, wf_type):
    """(stage, event) as core.ts focusOf gives them for a Status line; (None, None) when it names no stage."""
    m = STATUS.match((status or "").strip())
    if not m:
        return None, None
    word, rest = m.group(1).upper(), m.group(2)
    closing = word == "CLOSE" or (word == "REVIEW" and re.search(r"last batch committed", rest, re.I))
    if wf_type != "build":
        return "BUILD", ("done" if wf_type == "quick" else "timebox_up") if closing else "enter"
    if closing:
        return "REVIEW", "commit"
    if word == "DEBUG" or (word == "BUILD" and DEBUGGING.search(rest)):
        return "DEBUG", "enter"
    return word, "enter"


def _focus(session_dir, at, hook):
    """The `[~]` step, else (plan.js) the first step with an Implementation.md entry unless it is done or dropped."""
    focus = at.focus_step(session_dir)
    if focus:
        return focus
    phase = None
    for line in (session_dir / "Plan.md").read_text(encoding="utf-8").splitlines():
        m = re.match(r"##\s+Phase\s+(\w+)", line)
        if m:
            phase = m.group(1)
        m = re.match(r"\s*- \[([ xX~-])\]\s+Step\s+(\w+)", line)
        if m and phase:
            cand = f"P{phase}/S{m.group(2)}".upper()
            if hook.step_status(session_dir, cand) != (None, None):
                return cand if m.group(1) in " ~" else None
    return None


def from_session(data, session):
    """`data` with every missing field filled from the session folder, or an error result."""
    session_dir = Path(session)
    if not (session_dir / "Plan.md").is_file():
        return None, _result(False, data.get("stage") or "", [], f"no Plan.md in session folder {session!r}.",
                             [], error="bad_session")
    import agent_turn as at  # same folder, here and in the one installed copy (install.py CORE_SCRIPTS)
    import hook
    facts = {}
    focus = _focus(session_dir, at, hook)
    plan = at.plan_md_facts(session_dir / "Plan.md", focus)
    if "mode" not in data and "pace" not in data:
        facts.update({k: plan[k] for k in ("mode", "pace") if k in plan})
    if not focus and "type" not in data:
        return None, _result(False, data.get("stage") or "", [], "no step in focus in Plan.md (no `[~]` step and no "
                             "open step with an Implementation.md entry); pass type.", [], error="bad_session")
    repo = None
    if focus:
        wf_type = data.get("type") or plan.get("type") or "build"
        facts["type"] = wf_type
        status, repo = hook.step_status(session_dir, focus)
        stage, event = _stage_event(status, wf_type)
        if stage:  # no Status line: leave the stage out (step() starts at SPEC or BUILD)
            facts["stage"] = stage
            facts["event"] = event
        pair = _open_pair_items(session_dir, focus)
        if pair is not None:
            facts["open_pair_items"] = pair
        facts["last_in_phase"] = _last_in_phase(session_dir, focus)
        facts.update(step_facts(session_dir, focus, facts.get("stage", "SPEC")) if wf_type == "build"
                     else {"open_tasks": open_tasks(session_dir, focus)})
        if facts.get("stage", "SPEC") == "SPEC" and wf_type == "build":
            facts["spec_written"] = _spec_written(session_dir, focus)
    out = {**facts, **data}
    if (focus and out.get("type") == "build" and out.get("stage") == "REVIEW" and "notes_missing" not in data
            and data.get("event") in (None, "batch_ready") and at.setting("notes.required")):
        try:
            workspace = at.workspace_of(session_dir)
            repo_dir = workspace / repo if repo else None
            if not (repo_dir and repo_dir.exists()):
                plan_repo = hook.plan_repo(session_dir / "Plan.md")
                repo_dir = workspace / plan_repo if plan_repo else None
            if not (repo_dir and repo_dir.exists()):
                repo_dir = Path.cwd()
            facts["notes_missing"], facts["notes_waived"] = at.notes_missing(session_dir, focus, repo_dir)
        except Exception:  # noqa: BLE001 - like run_rules: a notes check failure never stops the work
            pass
        out = {**facts, **data}
    return out, None


USAGE = ("usage: workflow_next.py '<json>' | workflow_next.py --session <folder> ['<json>'] | "
         "echo '<json>' | workflow_next.py\n"
         "  e.g. workflow_next.py '{\"type\": \"build\", \"stage\": \"SPEC\", \"event\": \"go\"}'\n"
         "  Agents report through update_plan (agent_turn.py plan), which runs these rules.")


def main(argv):
    args = argv[1:]
    session = None
    if args[:1] == ["--session"]:
        if len(args) < 2:
            print(json.dumps(_result(False, "", [], "--session needs a folder.", [], error="bad_session")))
            return 1
        session, args = args[1], args[2:]
    if not args and sys.stdin.isatty():
        if session is None:
            # Run by hand with no input: say how to call it instead of waiting on a terminal forever.
            print(USAGE, file=sys.stderr)
            return 2
        args = ["{}"]  # --session alone: the session files say everything
    raw = args[0] if args else sys.stdin.read()
    if not raw.strip() and session is None:
        print(USAGE, file=sys.stderr)
        return 2
    try:
        data = json.loads(raw) if raw.strip() or session is None else {}
        if not isinstance(data, dict):
            raise ValueError("input must be a JSON object")
    except ValueError as e:  # JSONDecodeError is a ValueError
        print(json.dumps({"ok": False, "error": f"bad json: {e}"}))
        return 1
    if session is not None:
        try:
            data, bad = from_session(data, session)
        except Exception as e:  # noqa: BLE001 - incl. ImportError
            data, bad = None, _result(False, "", [], f"cannot read session folder: {e}", [], error="bad_session")
        if bad:
            print(json.dumps(bad, indent=2))
            return 1
    out = step(data)
    print(json.dumps(out, indent=2))
    return 0 if out["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
