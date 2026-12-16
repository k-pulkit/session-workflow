#!/usr/bin/env python3
"""Tests for agent_turn_mcp.py. Run: python3 -m unittest test_agent_turn_mcp -v"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SERVER = Path(__file__).resolve().parent / "agent_turn_mcp.py"
PLAN_MD = "# Plan\n\n**Mode:** batch\n\n## Phase 2 — x\n- [~] Step 2 [build]: the command\n"


class OverStdio(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        for name in ("feature/a", "other"):
            (self.root / ".claude/sessions" / name).mkdir(parents=True)
            (self.root / ".claude/sessions" / name / "Plan.md").write_text(PLAN_MD)
        (self.root / "a.py").write_text("a = 1\nb = 2\n")

    def talk(self, messages, env_extra, drop=()):
        skip = ("SESSION_DIR", "CODEX_THREAD_ID", "COPILOT_AGENT_SESSION_ID", "SESSION_WORKFLOW_HOME", *drop)
        env = {k: v for k, v in os.environ.items() if k not in skip}
        env.update(env_extra, HOME=str(self.root / "home"))
        lines = "".join(json.dumps(m) + "\n" for m in messages)
        r = subprocess.run([sys.executable, str(SERVER)], input=lines, capture_output=True, text=True,
                           cwd=self.root, env=env, timeout=20)
        self.assertEqual(r.returncode, 0, r.stderr)
        return [json.loads(line) for line in r.stdout.splitlines()]

    def test_meta_thread_id_beats_the_inherited_claude_id(self):
        call = {"name": "update_plan", "arguments": {"items": ["a"], "step": "P2/S2", "stage": "BUILD"}}
        env = {"SESSION_DIR": str(self.root / ".claude/sessions/feature/a"), "CLAUDE_CODE_SESSION_ID": "k"}
        turn_file = self.root / ".claude/sessions/.state/feature/a/turn.json"
        for meta, want in (({"threadId": "t-9", "sessionId": "t-9"}, "t-9"), ("bad", "k"), ({"threadId": 5}, "k")):
            replies = self.talk([{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {**call, "_meta": meta}}], env)
            self.assertFalse(replies[0]["result"]["isError"], replies[0])
            self.assertEqual(json.loads(turn_file.read_text())["conversation"], want)

    def call(self, mid, name, args, chat=None):
        params = {"name": name, "arguments": args, **({"_meta": {"threadId": chat}} if chat else {})}
        return {"jsonrpc": "2.0", "id": mid, "method": "tools/call", "params": params}

    def turn(self, root, session):
        return json.loads((root / ".claude/sessions/.state" / session / "turn.json").read_text())

    def picks(self):
        path = self.root / "home/.session-workflow/picks.json"
        return json.loads(path.read_text()) if path.exists() else {}

    def text(self, reply):
        return reply["result"]["content"][0]["text"]

    def test_update_plan_answer_is_one_line_without_the_path_and_list_adds_items(self):
        env = {"SESSION_DIR": str(self.root / ".claude/sessions/feature/a")}
        replies = self.talk([
            self.call(1, "update_plan", {"items": ["a", "b"], "step": "P2/S2", "stage": "BUILD"}, "c"),
            self.call(2, "update_plan", {"advance": True, "list": True}, "c"),
        ], env)
        first, second = self.text(replies[0]), self.text(replies[1])
        self.assertNotIn("agent-turn /", first)
        self.assertIn("Build the step", first)
        self.assertTrue(first.startswith("ok · P2/S2 BUILD"), first)
        self.assertIn("[x] a", second)
        self.assertIn("[>] b", second)

    def test_help_gives_a_topic(self):
        env = {"SESSION_DIR": str(self.root / ".claude/sessions/feature/a")}
        reply = self.text(self.talk([self.call(1, "update_plan", {"help": "nope"}, "c")], env)[0])
        self.assertIn("no topic 'nope'", reply)

    def test_session_list_use_and_a_pick_per_chat(self):
        plan = {"items": ["x"], "step": "P2/S2", "stage": "BUILD"}
        replies = self.talk([
            self.call(1, "session", {"action": "list"}, "a"),
            self.call(2, "session", {"action": "use", "name": "1"}, "a"),
            self.call(3, "session", {"action": "use", "name": "oth"}, "b"),
            self.call(4, "update_plan", plan, "a"),
            self.call(5, "update_plan", plan, "b"),
            self.call(6, "session", {"action": "list"}, "a"),
            self.call(7, "session", {}, "b"),
        ], {})
        self.assertFalse(any(r["result"]["isError"] for r in replies), replies)
        rows = self.text(replies[0]).splitlines()[1:]
        self.assertEqual([r.lstrip("● ").split()[:2] for r in rows], [["1.", "feature/a"], ["2.", "other"]])
        self.assertIn("0/1 steps  focus P2/S2", rows[0])
        self.assertIn("this chat follows feature/a", self.text(replies[1]))
        self.assertIn("[feature/a] P2/S2 build · batch | Status: -", self.text(replies[1]))
        # No SESSION_DIR and two sessions here: each chat's update_plan lands in its own pick.
        self.assertEqual(self.turn(self.root, "feature/a")["conversation"], "a")
        self.assertEqual(self.turn(self.root, "other")["conversation"], "b")
        self.assertTrue(self.text(replies[5]).splitlines()[1].startswith("● 1. feature/a"))
        self.assertIn("[other] P2/S2", self.text(replies[6]))
        self.assertEqual({c: p["session"] for c, p in self.picks().items()}, {"a": "feature/a", "b": "other"})

    def test_session_use_errors_leave_the_pick_alone(self):
        (self.root / ".claude/sessions/feature/b").mkdir(parents=True)
        (self.root / ".claude/sessions/feature/b/Plan.md").write_text(PLAN_MD)
        replies = self.talk([
            self.call(1, "session", {"action": "use", "name": "other"}, "a"),
            self.call(2, "session", {"action": "use", "name": "feat"}, "a"),
            self.call(3, "session", {"action": "use", "name": "9"}, "a"),
            self.call(4, "session", {"action": "use", "name": "zzz"}, "a"),
            self.call(5, "session", {"action": "bogus"}, "a"),
        ], {})
        self.assertFalse(replies[0]["result"]["isError"])
        self.assertTrue(all(r["result"]["isError"] for r in replies[1:]), replies)
        self.assertIn("fits several sessions: feature/a, feature/b", self.text(replies[1]))
        self.assertIn("no session number 9", self.text(replies[2]))
        self.assertIn("no session fits 'zzz'", self.text(replies[3]))
        self.assertEqual(self.picks()["a"]["session"], "other")

    def test_session_cd_to_another_project_and_back(self):
        other = self.root / "proj2"
        (other / ".claude/sessions/s/notes").mkdir(parents=True)
        (other / ".claude/sessions/s/Plan.md").write_text(PLAN_MD)
        replies = self.talk([
            self.call(1, "session", {"action": "cd", "path": str(other / ".claude/sessions/s/notes")}, "a"),
            self.call(2, "update_plan", {"items": ["x"]}, "a"),
            self.call(3, "session", {"action": "cd", "path": "/"}, "a"),
            self.call(4, "session", {"action": "cd"}, "a"),
        ], {})
        self.assertIn(f"following {other / '.claude/sessions'}, session s", self.text(replies[0]))
        self.assertEqual(self.turn(other, "s")["conversation"], "a")
        self.assertTrue(replies[2]["result"]["isError"])
        self.assertFalse(replies[3]["result"]["isError"])
        self.assertEqual(self.picks(), {})

    def test_session_needs_a_chat_id_to_pick_and_drops_a_stale_pick(self):
        drop = ("CLAUDE_CODE_SESSION_ID",)
        replies = self.talk([self.call(1, "session", {"action": "use", "name": "1"}),
                             self.call(2, "session", {"action": "list"})], {}, drop)
        self.assertTrue(replies[0]["result"]["isError"])
        self.assertIn("pass session on each", self.text(replies[0]))
        self.assertFalse(replies[1]["result"]["isError"])
        self.talk([self.call(1, "session", {"action": "use", "name": "other"}, "a")], {})
        (self.root / ".claude/sessions/other/Plan.md").unlink()
        env = {"SESSION_DIR": str(self.root / ".claude/sessions/feature/a")}
        replies = self.talk([self.call(1, "update_plan", {"items": ["x"]}, "a")], env)
        self.assertFalse(replies[0]["result"]["isError"], replies)
        self.assertEqual(self.turn(self.root, "feature/a")["conversation"], "a")
        self.assertEqual(self.picks(), {})

    def test_handshake_list_and_both_tools(self):
        replies = self.talk([
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "ping"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "update_plan", "arguments": {
                "items": ["write it", "-dash item"], "step": "P2/S2", "stage": "BUILD"}}},
            {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "wrap_up", "arguments": {
                "recap": "done", "next": ["commit", "-x"], "session": "other"}}},
            {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "wrap_up", "arguments": {"recap": "r", "next": ["a"]}}},
            {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "note", "arguments": {
                "notes": [{"file": "a.py", "line": 2, "text": "why b", "weight": "attention"}], "brief": "b"}}},
        ], {"SESSION_DIR": str(self.root / ".claude/sessions/feature/a"), "CODEX_THREAD_ID": "t-1"})
        self.assertEqual([r["id"] for r in replies], [1, 2, 3, 4, 5, 6, 7])  # no reply to the notification
        self.assertEqual(replies[0]["result"]["serverInfo"]["name"], "agent-turn")
        self.assertEqual(replies[0]["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual({t["name"] for t in replies[2]["result"]["tools"]}, {"update_plan", "wrap_up", "note", "session"})
        # SESSION_DIR names the session; the plan is written there.
        self.assertFalse(replies[3]["result"]["isError"], replies[3])
        self.assertTrue(replies[3]["result"]["content"][0]["text"].startswith("ok · P2/S2 BUILD"))  # one line since Phase 52
        turn = json.loads((self.root / ".claude/sessions/.state/feature/a/turn.json").read_text())
        self.assertEqual((turn["step"], turn["stage"], turn["conversation"]), ("P2/S2", "BUILD", "t-1"))
        self.assertEqual([i["text"] for i in turn["plan"]], ["write it", "-dash item"])
        # The session argument overrides SESSION_DIR.
        other = json.loads((self.root / ".claude/sessions/.state/other/turn.json").read_text())
        self.assertEqual(other["wrap"]["next"], ["commit", "-x"])
        self.assertFalse(replies[5]["result"]["isError"], replies[5])
        turn = json.loads((self.root / ".claude/sessions/.state/feature/a/turn.json").read_text())
        self.assertEqual(turn["wrap"]["recap"], "r")
        # note: the step in focus of the session SESSION_DIR names.
        self.assertFalse(replies[6]["result"]["isError"], replies[6])
        notes = json.loads((self.root / ".claude/sessions/feature/a/notes/P2-S2.json").read_text())
        self.assertEqual((notes["brief"], notes["notes"][0]["anchor"]), ("b", "b = 2"))

    def test_no_session_is_a_tool_error_not_a_crash(self):
        replies = self.talk([
            {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "wrap_up", "arguments": {"recap": "r", "next": ["a"]}}},
            {"jsonrpc": "2.0", "id": 2, "method": "nope"},
        ], {})
        self.assertTrue(replies[0]["result"]["isError"])
        self.assertIn("candidates", replies[0]["result"]["content"][0]["text"])
        self.assertEqual(replies[1]["error"]["code"], -32601)


if __name__ == "__main__":
    unittest.main()


class RootOf(unittest.TestCase):
    """root_of stops before $HOME and /, like agent_turn.resolve: Claude Code keeps its own ~/.claude/sessions."""

    def test_home_sessions_folder_is_not_a_root(self):
        import agent_turn_mcp as m
        with tempfile.TemporaryDirectory() as t:
            home = Path(t)
            (home / ".claude" / "sessions").mkdir(parents=True)
            (home / "Dev" / "repo" / ".claude" / "sessions").mkdir(parents=True)
            self.assertIsNone(m.root_of(home / "Dev", home=home))
            self.assertIsNone(m.root_of(home, home=home))
            self.assertEqual(m.root_of(home / "Dev" / "repo" / "src", home=home), home / "Dev" / "repo")
