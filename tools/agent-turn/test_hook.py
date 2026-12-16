#!/usr/bin/env python3
"""Tests for hook.py. Run: python3 -m unittest test_hook -v"""

import io
import json
import time
import os
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
from pathlib import Path

import hook

PLAN_MD = "# Plan\n\n## Phase 9 — x\n- [~] Step 1 [build]: hooks\n"


class Hook(unittest.TestCase):
    """A real git repo on branch `feat/x` with its own session folder, P9/S1 in focus."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "repo"
        self.root.mkdir()
        patch = unittest.mock.patch.dict(os.environ, {"SESSION_WORKFLOW_HOME": str(self.root.parent / ".sw")})
        patch.start()
        self.addCleanup(patch.stop)
        cwd = unittest.mock.patch("os.getcwd", return_value=str(self.root.parent))  # input with no cwd: never this repo
        cwd.start()
        self.addCleanup(cwd.stop)
        self.git("init", "-q", "-b", "feat/x")
        self.git("config", "user.email", "t@t")
        self.git("config", "user.name", "t")
        self.session = self.root / ".claude" / "sessions" / "feat" / "x"
        self.session.mkdir(parents=True)
        (self.session / "Plan.md").write_text(PLAN_MD)
        self.stage("BUILD")
        (self.root / "a.py").write_text("x = 1\n")
        self.git("add", "-A")
        self.git("commit", "-qm", "init")
        self.state = self.root / ".claude" / "sessions" / ".state" / "feat" / "x"

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True)

    def stage(self, word):
        (self.session / "Implementation.md").write_text(f"# I\n\n## Phase 9 / Step 1 [build] — hooks\nStatus: {word}\n")

    def note(self, *files):
        (self.session / "notes").mkdir(exist_ok=True)
        (self.session / "notes" / "P9-S1.json").write_text(json.dumps(
            {"notes": [{"id": f"n{i}", "file": f} for i, f in enumerate(files)]}))

    def run_hook(self, mode, data, agent="codex", cwd=None):
        raw = data if isinstance(data, str) else json.dumps({"cwd": str(cwd or self.root), **data})
        out = io.StringIO()
        with unittest.mock.patch("sys.stdout", out):
            code = hook.main([mode, "--agent", agent], io.StringIO(raw))
        self.assertEqual(code, 0)
        text = out.getvalue().strip()
        return json.loads(text) if text else None

    def write_lines(self, name, n=6):
        (self.root / name).write_text("".join(f"line {i}\n" for i in range(n)))

    def test_pre_holds_a_source_edit_at_spec_in_mode_pair_only(self):
        self.write_lines("b.py")
        edit = {"tool_name": "Edit", "tool_input": {"file_path": str(self.root / "b.py")}}
        self.stage("SPEC")
        out = self.run_hook("pre", edit)
        self.assertEqual(out["hookSpecificOutput"]["permissionDecision"], "deny")
        self.assertIn("source edits wait for 'go'", out["hookSpecificOutput"]["permissionDecisionReason"])
        self.assertEqual(self.run_hook("pre", {"toolName": "edit", "toolArgs": {"path": str(self.root / "b.py")}}, agent="copilot")["permissionDecision"], "deny")
        self.stage("SPEC answered")  # session-executor edits right after go, before it rewrites Status
        self.assertIsNone(self.run_hook("pre", edit))
        self.stage("SPEC")
        self.assertIsNone(self.run_hook("pre", {"tool_name": "Edit", "tool_input": {"file_path": "/tmp/elsewhere.py"}}))
        self.assertIsNone(self.run_hook("pre", {"toolName": "github-create_issue", "toolArgs": {"path": "b.py"}}, agent="copilot"))
        self.run_hook("prompt", {"prompt": "go"})  # the go turn
        self.assertIsNone(self.run_hook("pre", edit))
        self.run_hook("prompt", {"prompt": "what next?"})
        self.assertIsNotNone(self.run_hook("pre", edit))
        self.stage("BUILD")
        self.assertIsNone(self.run_hook("pre", edit))
        self.stage("SPEC")
        (self.session / "Plan.md").write_text("# Plan\n**Mode:** loop\n\n## Phase 9 — x\n- [~] Step 1 [build]: hooks\n")
        self.assertIsNone(self.run_hook("pre", edit))

    def test_pre_holds_a_push_the_user_did_not_ask_for(self):
        def push(command="git push -u origin feat/x", **more):
            return self.run_hook("pre", {"tool_name": "Bash", "tool_input": {"command": command}, "session_id": "c1", **more})

        def say(prompt):
            self.run_hook("prompt", {"prompt": prompt, "session_id": "c1"})

        # The same cases as core.test.ts.
        outward = ["git commit -m \"$(cat <<'EOF'\nfeat: x\nEOF\n)\" && git push origin HEAD", "cat <<EOF > a\nx\nEOF\ngit push", "if x; then git push; fi", "sleep 1 & git push", "command git push", "sudo git push", "env FOO=1 git push", "timeout 60 git push", "/usr/bin/git push", "bash -c \"cd a && git push\"", "{ git push; }", "! git push", "(git push)", "git push origin main # -n"]
        for command in outward:
            self.assertIsNotNone(hook.outward_of(command), command)
        for command in ("cat <<'EOF' > notes.md\ngit push\nEOF", "git status 2>&1 # then git push", "make push-image", "cat <<EOF\ngit push"):
            self.assertIsNone(hook.outward_of(command), command)
        for prompt in ("commit this and don't forget to push", "no need to wait: push to origin", "no PR, just push"):
            self.assertTrue(hook.push_asked(prompt), prompt)
        for prompt in ("do not push, just commit and then push later", "commit it and I'll push myself", "push it myself later"):
            self.assertFalse(hook.push_asked(prompt), prompt)
        self.assertIsNone(push())  # no message seen yet: not known, never held
        say("fix the parser")
        out = push()
        self.assertEqual(out["hookSpecificOutput"]["permissionDecision"], "deny")
        self.assertIn("git push waits for the user's word", out["hookSpecificOutput"]["permissionDecisionReason"])
        for command in ("cd app && git push", "GIT_SSH_COMMAND='ssh -i k' git -C app push", "gh pr create --fill",
                        "glab mr create", "git commit -m x; git push origin HEAD"):
            self.assertIsNotNone(push(command), command)
        for command in ("git status", "git push --dry-run", "echo 'git push'", "git log --grep push", "git stash push",
                        "git commit -m 'git push later'"):
            self.assertIsNone(push(command), command)
        for prompt in ("push it", "commit and open a PR", "ok ship", "/ship", "don't stop, push now"):
            say(prompt)
            self.assertIsNone(push(), prompt)
        self.run_hook("prompt", {"prompt": "<task-notification>done</task-notification>", "session_id": "c1"})
        self.assertIsNone(push())  # not the user: their last word stands
        for prompt in ("commit, but don't push", "no PR yet", "never push this"):
            say(prompt)
            self.assertIsNotNone(push(), prompt)
        # A held push makes the agent ask; the user's next "yes" is the answer, once.
        say("yes")
        self.assertIsNone(push())
        say("fix it")
        say("yes")
        self.assertIsNotNone(push())
        say("what is left?")
        # "yes" counts when the last wrap_up offered a push.
        self.state.mkdir(parents=True, exist_ok=True)
        hook_at = __import__("agent_turn")
        state = {**hook_at.new_state("feat/x", "c1"), "wrap": {"recap": "done", "next": ["push", "stop"]}}
        (self.state / "turn.json").write_text(json.dumps(hook_at.with_turn({}, state)))
        say("yes")
        self.assertIsNone(push())
        say("what does it do?")
        self.assertIsNotNone(push())
        with unittest.mock.patch.object(hook_at, "setting", lambda key: key != "push.guard"):
            self.assertIsNone(push())

    def test_pre_holds_the_first_edit_of_a_chat_that_never_called_update_plan(self):
        self.write_lines("b.py")
        edit = {"tool_name": "Edit", "tool_input": {"file_path": str(self.root / "b.py")}}
        self.assertIsNone(self.run_hook("pre", edit))  # no chat id: cannot tell
        self.assertIsNone(self.run_hook("pre", {**edit, "session_id": "c", "tool_input": {"file_path": str(self.session / "Plan.md")}}))
        out = self.run_hook("pre", {**edit, "session_id": "c"})
        self.assertIn("call update_plan first", out["hookSpecificOutput"]["permissionDecisionReason"])
        self.assertIsNone(self.run_hook("pre", {**edit, "session_id": "c"}))  # held once
        hook_at = __import__("agent_turn")
        state = {**hook_at.new_state("feat/x", "d"), "at": hook_at.now_utc()}
        (self.state / "turn.json").write_text(json.dumps(hook_at.with_turn({}, state)))
        self.assertIsNone(self.run_hook("pre", {**edit, "session_id": "d"}))  # it reported

    def test_cards_are_asked_for_in_mode_pair_only(self):
        self.stage("REVIEW")
        self.write_lines("b.py")
        self.git("add", "-A")
        commit = {"tool_name": "Bash", "tool_input": {"command": "git commit -m x"}}
        self.assertIsNotNone(self.run_hook("pre", commit))
        (self.session / "Plan.md").write_text("# Plan\n**Mode:** batch\n\n## Phase 9 — x\n- [~] Step 1 [build]: hooks\n")
        self.assertIsNone(self.run_hook("pre", commit))
        self.assertIsNone(self.run_hook("post", {"tool_name": "Write", "tool_input": {"file_path": "b.py"}}))
        self.run_hook("stop", {})
        self.assertFalse((self.state / "carry.txt").exists())

    def test_post_reminds_in_both_shapes_once_and_not_for_a_noted_file(self):
        self.write_lines("b.py")
        # Not at BUILD: notes come once per step at REVIEW.
        self.assertIsNone(self.run_hook("post", {"tool_name": "Write", "tool_input": {"file_path": "b.py"}}))
        self.stage("REVIEW")
        patch = "*** Begin Patch\n*** Update File: b.py\n@@\n-x\n+y\n*** End Patch\n"
        out = self.run_hook("post", {"hook_event_name": "PostToolUse", "tool_name": "apply_patch",
                                     "tool_input": {"command": patch}})
        self.assertEqual(out, {"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext":
                               hook.remind_text("b.py")}})
        self.assertIsNone(self.run_hook("post", {"tool_name": "apply_patch", "tool_input": {"command": patch}}))
        out = self.run_hook("post", {"toolName": "edit", "toolArgs": json.dumps({"path": str(self.root / "c.py")}),
                                     "toolResult": {"resultType": "success"}}, agent="copilot")
        self.assertEqual(out, {"additionalContext": hook.remind_text("c.py")})
        self.note("d.py")
        self.assertIsNone(self.run_hook("post", {"tool_name": "Write", "tool_input": {"file_path": "d.py"}}))
        self.assertIsNone(self.run_hook("post", {"toolName": "view", "toolArgs": {"path": "e.py"}}, agent="copilot"))
        self.assertIsNone(self.run_hook("post", {"tool_name": "Write", "tool_input": {"file_path": ".claude/x.md"}}))
        self.stage("SPEC")
        self.assertIsNone(self.run_hook("post", {"tool_name": "Write", "tool_input": {"file_path": "f.py"}}))

    def test_post_reminds_once_per_turn_when_no_plan_was_reported(self):
        edit = {"tool_name": "Write", "tool_input": {"file_path": "b.py"}}
        self.write_lines("b.py")
        self.assertIsNone(self.run_hook("post", edit))  # no prompt seen yet: nothing is due
        self.run_hook("prompt", {"prompt": "carry on"})
        # A read changes no file: it owes no plan and keeps the reminder for the first edit (Phase 53).
        self.assertIsNone(self.run_hook("post", {"tool_name": "Read", "tool_input": {"file_path": "b.py"}}))
        out = self.run_hook("post", edit)
        self.assertEqual(out["hookSpecificOutput"]["additionalContext"], hook.PLAN_NUDGE)
        self.assertIsNone(self.run_hook("post", edit))  # once per turn
        # A turn that reported first (turn.json written after the prompt) gets none.
        self.run_hook("prompt", {"prompt": "next"})
        (self.state / "turn.json").write_text("{}")
        os.utime(self.state / "turn.json", (time.time() + 5, time.time() + 5))
        self.assertIsNone(self.run_hook("post", edit))

    def test_two_chats_keep_their_own_carry_and_plan_reminder(self):
        self.write_lines("b.py")
        self.run_hook("stop", {"session_id": "a"})
        self.assertEqual((self.state / "chats" / "a" / "carry.txt").read_text(), hook.carry_text(1))
        self.assertFalse((self.state / "carry.txt").exists())
        self.assertIsNone(self.run_hook("prompt", {"session_id": "b", "prompt": "hi"}))  # not chat b's warning
        out = self.run_hook("prompt", {"sessionId": "a", "prompt": "hi"}, agent="copilot")
        self.assertEqual(out, {"additionalContext": hook.carry_text(1)})
        # Chat a reported a turn after its prompt; chat b did not.
        stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 5))
        turn = {**hook.at.new_state("feat/x", "a"), "at": stamp}
        (self.state / "turn.json").write_text(json.dumps({**turn, "turns": {"a": turn}}))
        self.run_hook("prompt", {"session_id": "b", "prompt": "next"})
        edit = {"tool_name": "Write", "tool_input": {"file_path": "b.py"}}
        self.assertIsNone(self.run_hook("post", {"session_id": "a", **edit}))
        out = self.run_hook("post", {"session_id": "b", **edit})
        self.assertEqual(out["hookSpecificOutput"]["additionalContext"], hook.PLAN_NUDGE)

    def test_shell_edits_get_the_note_reminder_at_review(self):
        self.stage("REVIEW")
        shell = {"tool_name": "Bash", "tool_input": {"command": "python gen.py"}}
        self.assertIsNone(self.run_hook("pre", shell))
        self.write_lines("b.py")
        out = self.run_hook("post", shell)
        self.assertEqual(out["hookSpecificOutput"]["additionalContext"], hook.remind_text("b.py"))
        self.assertFalse((self.state / hook.SHELL_BEFORE).exists())
        # A command that changes nothing: no output, no snapshot left behind.
        self.run_hook("pre", shell)
        self.assertIsNone(self.run_hook("post", shell))
        self.assertFalse((self.state / hook.SHELL_BEFORE).exists())
        # a.py already modified before the command, written again by it (Copilot shape, a failed result).
        self.write_lines("a.py", 3)
        copilot = {"toolName": "bash", "toolArgs": json.dumps({"command": "sed -i x a.py"})}
        self.run_hook("pre", copilot, agent="copilot")
        self.write_lines("a.py", 9)
        out = self.run_hook("post", {**copilot, "toolResult": {"resultType": "failure"}}, agent="copilot")
        self.assertEqual(out, {"additionalContext": hook.remind_text("a.py")})

    def test_no_snapshot_when_the_rule_is_off_or_git_fails(self):
        shell = {"tool_name": "Bash", "tool_input": {"command": "make"}}
        (self.session / "Plan.md").write_text(PLAN_MD.replace("[~]", "[ ]"))
        self.run_hook("pre", shell)
        self.assertFalse((self.state / hook.SHELL_BEFORE).exists())
        self.assertIsNone(hook.snapshot(self.root.parent))  # not a git repo
        timeout = subprocess.TimeoutExpired("git", 5)
        with unittest.mock.patch.object(hook.subprocess, "run", side_effect=timeout):
            self.assertIsNone(hook.snapshot(self.root))
        self.assertEqual(hook.changed(None, {"top": "/x", "files": {}}), [])

    def test_chat_of_keeps_ids_path_safe(self):
        self.assertEqual(hook.chat_of({"session_id": "019a-b_c.d"}), "019a-b_c.d")
        self.assertEqual(hook.chat_of({"sessionId": "../../etc"}), "etc")
        self.assertIsNone(hook.chat_of({"session_id": "/// .."}))
        self.assertIsNone(hook.chat_of({"session_id": 7}))
        self.assertEqual(len(hook.chat_of({"session_id": "x" * 200})), 80)
        self.assertEqual(hook.raw_chat({"sessionId": "a/b"}), "a/b")  # turn.json keys the raw id

    def test_pre_denies_an_unnoted_commit_at_review_and_allows_the_unclear_ones(self):
        self.stage("REVIEW")
        self.write_lines("b.py")
        self.git("add", "b.py")
        commit = {"tool_name": "Bash", "tool_input": {"command": "git add -A && git commit -m 'a; b'"}}
        out = self.run_hook("pre", commit)
        self.assertEqual(out["hookSpecificOutput"]["permissionDecision"], "deny")
        self.assertEqual(out["hookSpecificOutput"]["permissionDecisionReason"], hook.deny_text(["b.py"]))
        out = self.run_hook("pre", {"toolName": "bash", "toolArgs": json.dumps({"command": "git commit -qm x"})},
                            agent="copilot")
        self.assertEqual(out, {"permissionDecision": "deny", "permissionDecisionReason": hook.deny_text(["b.py"])})
        other = self.root.parent / "other"
        subprocess.run(["git", "init", "-q", str(other)], check=True)
        for cmd in (f"cd {other} && git commit -m x", "git commit -m x -- b.py", "git commit --dry-run",
                    "git commit-tree HEAD^{tree}", "echo 'git commit -m x'", "cat <<EOF\ngit commit -m x\nEOF"):
            self.assertIsNone(self.run_hook("pre", {"tool_name": "Bash", "tool_input": {"command": cmd}}), cmd)
        self.note("b.py")
        self.assertIsNone(self.run_hook("pre", commit))
        self.note()
        (self.root.parent / ".sw").mkdir()
        (self.root.parent / ".sw" / "settings.json").write_text('{"notes.required": false}')
        self.assertIsNone(self.run_hook("pre", commit))

    def test_git_commit_parsing(self):
        g = hook.git_commit_of
        self.assertEqual(g("git commit -m x"), {})
        self.assertEqual(g("cd sub && git -C repo commit -am x"), {"dir": "sub/repo"})
        self.assertIsNone(g("cd $X && git commit"))
        self.assertIsNone(g("git commit --only -m x"))
        self.assertIsNone(g("git status"))

    def test_stop_carries_once_to_the_next_prompt(self):
        self.write_lines("b.py")
        self.write_lines("a.py")
        self.assertIsNone(self.run_hook("stop", {"hook_event_name": "Stop", "stop_hook_active": False}))
        self.assertEqual((self.state / "carry.txt").read_text(), hook.carry_text(2))
        out = self.run_hook("prompt", {"hook_event_name": "UserPromptSubmit", "prompt": "hi"})
        self.assertEqual(out, {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext":
                         "agent-turn: the last turn changed 2 files and left no notes. Call the note tool on those files "
                         "(why, risks, guesses)."}})
        self.assertIsNone(self.run_hook("prompt", {"prompt": "again"}))
        self.note("a.py", "b.py")
        self.run_hook("stop", {"sessionId": "s"}, agent="copilot")
        self.assertFalse((self.state / "carry.txt").exists())

    def test_garbage_input_exits_0_with_no_output_and_inputs_are_logged(self):
        for raw in ("", "not json", "[1,2]", '{"cwd": 5}', '{"tool_input": "x"}'):
            for mode in ("post", "pre", "stop", "prompt", "bogus"):
                self.assertIsNone(self.run_hook(mode, raw))
        self.assertIsNone(self.run_hook("post", {"tool_name": "Write", "tool_input": None}))
        self.assertIsNone(self.run_hook("pre", {"tool_name": "Bash"}, cwd=self.root.parent))  # no session
        with unittest.mock.patch.object(hook, "do_pre", side_effect=RuntimeError("boom")):
            self.assertIsNone(self.run_hook("pre", {"tool_name": "Bash", "tool_input": {"command": "git commit"}}))
        log = self.root / ".claude" / "sessions" / ".state" / "hook-inputs.log"
        self.assertFalse(log.exists())  # off unless AGENT_TURN_HOOK_LOG=1
        with unittest.mock.patch.dict(os.environ, {"AGENT_TURN_HOOK_LOG": "1"}), \
                unittest.mock.patch.object(hook, "LOG_MAX_BYTES", 2000):
            for _ in range(80):
                self.run_hook("pre", {"tool_name": "Bash", "tool_input": {"command": "secret-value"}})
        lines = log.read_text().splitlines()
        self.assertLessEqual(len(lines), 60)
        entry = json.loads(lines[-1])
        self.assertEqual((entry["mode"], entry["tool"], entry["tool_keys"]), ("pre", "Bash", ["command"]))
        self.assertNotIn("secret-value", log.read_text())

    def test_a_missing_agent_turn_module_exits_0_with_no_output(self):
        lone = self.root.parent / "lone"
        lone.mkdir()
        (lone / "hook.py").write_bytes(Path(hook.__file__).read_bytes())
        r = subprocess.run([sys.executable, "-I", str(lone / "hook.py"), "pre", "--agent", "copilot"],
                           input=json.dumps({"cwd": str(self.root), "toolName": "bash",
                                             "toolArgs": {"command": "git commit -m x"}}),
                           capture_output=True, text=True, cwd=lone)
        self.assertEqual((r.returncode, r.stdout), (0, ""))

    def test_pre_checks_only_the_step_repo_and_names_files_from_its_top(self):
        self.stage("REVIEW")
        (self.root / "sub").mkdir()
        self.write_lines("sub/b.py")
        self.git("add", "sub/b.py")
        out = self.run_hook("pre", {"tool_name": "Bash", "tool_input": {"command": "cd sub && git commit -m x"}})
        self.assertEqual(out["hookSpecificOutput"]["permissionDecisionReason"], hook.deny_text(["sub/b.py"]))
        nested = self.root / "nested"  # a repo of its own inside the step repo: not this step's commit
        subprocess.run(["git", "init", "-q", str(nested)], check=True)
        (nested / "c.py").write_text("".join(f"{i}\n" for i in range(9)))
        subprocess.run(["git", "-C", str(nested), "add", "c.py"], check=True)
        self.assertIsNone(self.run_hook("pre", {"tool_name": "Bash", "tool_input": {"command": "git -C nested commit -m x"}}))
        self.note("sub/b.py")
        self.assertIsNone(self.run_hook("pre", {"tool_name": "Bash", "tool_input": {"command": "cd sub && git commit -m x"}}))

if __name__ == "__main__":
    unittest.main()
