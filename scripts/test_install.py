#!/usr/bin/env python3
"""Tests for install.py. Run: python3 -m unittest discover -s scripts -v"""

import contextlib
import io
import json
import tempfile
import unittest
import unittest.mock
import zipfile
from pathlib import Path

import install

RULES = "# Session Workflow (global default)\n\nrule text\n"


def make_repo(root: Path) -> Path:
    repo = root / "repo"
    (repo / "skills" / "session-plan").mkdir(parents=True)
    (repo / "skills" / "session-plan" / "SKILL.md").write_text("plan v1\n")
    (repo / "tools" / "session-ui").mkdir(parents=True)
    (repo / "tools" / "session-ui" / "help.md").write_text("help\n")
    (repo / "tools" / "agent-turn").mkdir(parents=True)
    (repo / "tools" / "agent-turn" / "workflow_next.py").write_text("print('x')\n")
    (repo / "skills" / "agent-turn" / "hooks").mkdir(parents=True)
    (repo / "skills" / "agent-turn" / "hooks" / "register.tsx").write_text("export {}\n")
    (repo / "tools" / "session-ui" / "__pycache__").mkdir()
    (repo / "tools" / "session-ui" / "__pycache__" / "junk.pyc").write_text("junk")
    (repo / "AGENTS.md").write_text("# Shared rules\n")
    (repo / "scripts").mkdir()
    (repo / install.RULES_SOURCE).write_text(RULES)
    return repo


def run(repo: Path, target: Path, *flags: str) -> int:
    return install.main(["--repo", str(repo), "--root", str(target), *flags])


class WithRules(unittest.TestCase):
    def test_first_run_wraps_inline_section_and_keeps_personal_sections(self):
        text = ("# Session Workflow (global default)\n\nbody\n```markdown\n# Plan — inside a fence\n```\n"
                "more body\n\n# Commit messages\n\nno footer\n")
        out = install.with_rules(text, "# Session Workflow (global default)\n\nnew rules\n")
        self.assertIn(install.START, out)
        self.assertIn("new rules", out)
        self.assertNotIn("inside a fence", out)
        self.assertNotIn("more body", out)
        self.assertTrue(out.endswith("# Commit messages\n\nno footer\n"))

    def test_later_runs_replace_only_between_markers(self):
        once = install.with_rules("# Top\n\n" + RULES + "\n# Personal\n\nx\n", RULES)
        twice = install.with_rules(once, RULES.replace("rule text", "rule v2"))
        self.assertIn("rule v2", twice)
        self.assertNotIn("rule text", twice)
        self.assertTrue(twice.startswith("# Top\n"))
        self.assertTrue(twice.endswith("# Personal\n\nx\n"))
        self.assertEqual(install.with_rules(once, RULES), once)

    def test_adds_block_when_missing(self):
        out = install.with_rules("# Personal\n\nx\n", RULES)
        self.assertTrue(out.startswith("# Personal"))
        self.assertIn(install.START + "\n" + RULES.strip("\n"), out)

    def test_crlf_file_keeps_crlf(self):
        text = "# Personal\r\n\r\nx\r\n\r\n" + RULES.replace("\n", "\r\n")
        out = install.with_rules(text, RULES)
        self.assertNotIn("\n", out.replace("\r\n", ""))
        self.assertIn("# Personal\r\n", out)

    def test_heading_inside_a_fence_is_not_the_section(self):
        text = "# Personal\n\n```\n# Session Workflow (global default)\n```\n\nkeep\n"
        before, block, _ = install.split_rules(text)
        self.assertIsNone(block)
        self.assertIn("keep", install.with_rules(text, RULES))

    def test_empty_file(self):
        self.assertEqual(install.with_rules("", RULES), f"{install.START}\n{RULES.strip()}\n{install.END}\n")


class Install(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.repo = make_repo(root)
        self.target = root / "claude"
        self.target.mkdir()
        (self.target / "CLAUDE.md").write_text(RULES + "\n# Commit messages\n\nmine\n")

    def tearDown(self):
        self.tmp.cleanup()

    def test_fresh_install_copies_files_and_writes_manifest(self):
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertEqual((self.target / "skills/session-plan/SKILL.md").read_text(), "plan v1\n")
        self.assertFalse((self.target / "tools/session-ui/__pycache__").exists())
        claude = (self.target / "CLAUDE.md").read_text()
        self.assertIn(install.START, claude)
        self.assertIn("rule text", claude)
        self.assertIn("mine", claude)
        manifest = json.loads((self.target / install.MANIFEST_NAME).read_text())
        self.assertIn("skills/session-plan/SKILL.md", manifest)

    def test_dry_run_writes_nothing(self):
        self.assertEqual(run(self.repo, self.target, "--dry-run"), 0)
        self.assertFalse((self.target / "skills").exists())
        self.assertNotIn(install.START, (self.target / "CLAUDE.md").read_text())

    def test_repo_change_after_install_is_an_update_not_a_conflict(self):
        run(self.repo, self.target)
        (self.repo / "skills/session-plan/SKILL.md").write_text("plan v2\n")
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertEqual((self.target / "skills/session-plan/SKILL.md").read_text(), "plan v2\n")

    def test_live_edit_since_install_is_replaced_and_backed_up(self):
        run(self.repo, self.target)
        (self.target / "skills/session-plan/SKILL.md").write_text("edited live\n")
        (self.repo / "skills/session-plan/SKILL.md").write_text("plan v2\n")
        self.assertEqual(run(self.repo, self.target, "--dry-run"), 0)
        self.assertEqual((self.target / "skills/session-plan/SKILL.md").read_text(), "edited live\n")
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertEqual((self.target / "skills/session-plan/SKILL.md").read_text(), "plan v2\n")
        self.assertIn("edited live\n", self.zipped("skills/session-plan/SKILL.md"))

    def test_differing_file_with_no_manifest_is_replaced_and_backed_up(self):
        (self.target / "skills/session-plan").mkdir(parents=True)
        (self.target / "skills/session-plan/SKILL.md").write_text("older live\n")
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertEqual((self.target / "skills/session-plan/SKILL.md").read_text(), "plan v1\n")
        self.assertIn("older live\n", self.zipped("skills/session-plan/SKILL.md"))

    def zipped(self, rel):
        """The versions of `rel` in the backup zips."""
        out = []
        for path in (self.target / "backups").glob("*.zip"):
            with zipfile.ZipFile(path) as z:
                if rel in z.namelist():
                    out.append(z.read(rel).decode())
        return out

    def test_agent_turn_is_installed_and_the_old_plugin_and_tool_copies_are_left_alone(self):
        old_plugin = self.target / "skills/session-turn/hooks/register.tsx"
        old_tool = self.target / "tools/session-ui/workflow_next.py"
        for f in (old_plugin, old_tool):
            f.parent.mkdir(parents=True)
            f.write_text("old\n")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(run(self.repo, self.target), 0)
        self.assertTrue((self.target / "tools/agent-turn/workflow_next.py").exists())
        self.assertTrue((self.target / "skills/agent-turn/hooks/register.tsx").exists())
        self.assertEqual((old_plugin.read_text(), old_tool.read_text()), ("old\n", "old\n"))
        self.assertIn("live-only skills/session-turn/hooks/register.tsx", out.getvalue())
        self.assertIn("live-only tools/session-ui/workflow_next.py", out.getvalue())
        self.assertIn("disable it", out.getvalue())

    def test_overwritten_files_are_backed_up_and_live_only_files_kept(self):
        run(self.repo, self.target)
        extra = self.target / "skills/session-plan/notes.md"
        extra.write_text("keep me\n")
        (self.repo / "skills/session-plan/SKILL.md").write_text("plan v2\n")
        run(self.repo, self.target)
        self.assertEqual(extra.read_text(), "keep me\n")
        backed_up = []
        for path in (self.target / "backups").glob("session-workflow-install-*.zip"):
            with zipfile.ZipFile(path) as z:
                if "skills/session-plan/SKILL.md" in z.namelist():
                    backed_up.append(z.read("skills/session-plan/SKILL.md").decode())
        self.assertEqual(backed_up, ["plan v1\n"])
        with zipfile.ZipFile(max((self.target / "backups").glob("*.zip"), key=lambda p: p.stat().st_mtime_ns)) as z:
            self.assertIn(install.MANIFEST_NAME, z.namelist())

    def test_an_edited_rules_block_is_replaced_and_personal_edits_stay(self):
        run(self.repo, self.target)
        claude = self.target / "CLAUDE.md"
        claude.write_text(claude.read_text().replace("mine", "mine, edited"))
        (self.repo / install.RULES_SOURCE).write_text(RULES.replace("rule text", "rule v2"))
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertIn("mine, edited", claude.read_text())
        claude.write_text(claude.read_text().replace("rule v2", "rule edited live"))
        (self.repo / install.RULES_SOURCE).write_text(RULES.replace("rule text", "rule v3"))
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertIn("rule v3", claude.read_text())
        self.assertNotIn("rule edited live", claude.read_text())
        self.assertIn("mine, edited", claude.read_text())
        self.assertTrue(any("rule edited live" in t for t in self.zipped("CLAUDE.md")))

    def test_manifest_from_before_the_rename_still_guards_the_rules_block(self):
        run(self.repo, self.target)
        mpath = self.target / install.MANIFEST_NAME
        manifest = json.loads(mpath.read_text())
        manifest[install.OLD_RULES_KEY] = manifest.pop(install.RULES_KEY)
        mpath.write_text(json.dumps(manifest))
        # Unedited live block under the old key: a repo change is an update, not a conflict.
        (self.repo / install.RULES_SOURCE).write_text(RULES.replace("rule text", "rule v2"))
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertIn("rule v2", (self.target / "CLAUDE.md").read_text())
        manifest = json.loads(mpath.read_text())
        self.assertIn(install.RULES_KEY, manifest)
        self.assertNotIn(install.OLD_RULES_KEY, manifest)

    def test_allow_rule_is_added_once_and_other_settings_are_kept(self):
        settings = self.target / "settings.json"
        settings.write_text(json.dumps({"model": "x", "permissions": {"allow": ["Bash(ls *)"], "deny": ["Read(.env)"]}}))
        self.assertEqual(run(self.repo, self.target), 0)
        rule = install.allow_rule(self.target)
        self.assertEqual(rule, f"Bash(python3 {self.target.resolve().as_posix()}/tools/agent-turn/agent_turn.py *)")
        data = json.loads(settings.read_text())
        self.assertEqual(data, {"model": "x", "permissions": {"allow": ["Bash(ls *)", rule], "deny": ["Read(.env)"]}})
        # The user's later edits to settings.json are never a conflict, and the rule is not added twice.
        data["model"] = "y"
        settings.write_text(json.dumps(data))
        (self.repo / "skills/session-plan/SKILL.md").write_text("plan v2\n")
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertEqual(json.loads(settings.read_text()), data)

    def test_allow_rule_is_inserted_with_the_smallest_change(self):
        rule = install.allow_rule(self.target)
        quoted = json.dumps(rule)
        cases = {
            '{\n\t"model": "x",\n\t"permissions": {\n\t\t"allow": [\n\t\t\t"Bash(ls *)",\n\t\t\t"Read(a]b)"\n\t\t]\n\t}\n}\n':
                '{\n\t"model": "x",\n\t"permissions": {\n\t\t"allow": [\n\t\t\t"Bash(ls *)",\n\t\t\t"Read(a]b)",\n\t\t\t'
                + quoted + '\n\t\t]\n\t}\n}\n',
            '{"permissions":{"allow":["Bash(ls *)"]},"model":"x"}': '{"permissions":{"allow":["Bash(ls *)", ' + quoted + ']},"model":"x"}',
        }
        for before, after in cases.items():
            self.assertEqual(install.with_allow_rule(before, [rule]), after)
        # No safe place in the text (an empty list, no list, or another "allow" key first): written again, still right.
        for before in ('{"permissions": {"allow": []}}', '{"model": "x"}', "",
                       '{"hooks": {"allow": ["x"]}, "permissions": {"allow": ["Bash(ls *)"]}}'):
            out = json.loads(install.with_allow_rule(before, [rule]))
            self.assertEqual(out["permissions"]["allow"][-1], rule)
            self.assertEqual(out.get("hooks", {}).get("allow", ["x"]), ["x"])

    def test_allow_rule_in_the_absolute_form_is_not_doubled(self):
        home_form, absolute = install.allow_rules(Path.home() / ".claude")
        self.assertEqual(absolute, f"Bash(python3 {(Path.home() / '.claude').resolve().as_posix()}/tools/agent-turn/agent_turn.py *)")
        for present in (home_form, absolute):
            text = json.dumps({"permissions": {"allow": [present]}})
            self.assertEqual(install.with_allow_rule(text, [home_form, absolute]), text)

    def test_settings_write_is_atomic_and_keeps_the_file_mode(self):
        settings = self.target / "settings.json"
        settings.write_text('{"permissions": {"allow": ["Bash(ls *)"]}}')
        settings.chmod(0o600)
        with unittest.mock.patch("os.replace", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                run(self.repo, self.target)
        self.assertEqual(settings.read_text(), '{"permissions": {"allow": ["Bash(ls *)"]}}')
        self.assertEqual(list(self.target.rglob("*.tmp")), [])
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertIn(install.allow_rule(self.target), json.loads(settings.read_text())["permissions"]["allow"])
        self.assertEqual(settings.stat().st_mode & 0o777, 0o600)
        self.assertEqual(list(self.target.rglob("*.tmp")), [])

    def test_allow_rule_makes_settings_when_missing_and_skips_a_broken_file(self):
        self.assertEqual(run(self.repo, self.target), 0)
        allow = json.loads((self.target / "settings.json").read_text())["permissions"]["allow"]
        self.assertEqual(allow, [install.allow_rule(self.target)])
        (self.target / "settings.json").write_text("{broken")
        self.assertEqual(run(self.repo, self.target), 0)
        self.assertEqual((self.target / "settings.json").read_text(), "{broken")

    def test_allow_rule_uses_the_home_form_under_the_home_folder(self):
        self.assertEqual(install.allow_rule(Path.home() / ".claude"),
                         "Bash(python3 ~/.claude/tools/agent-turn/agent_turn.py *)")

    def test_second_run_with_no_changes_writes_nothing(self):
        run(self.repo, self.target)
        writes, conflicts, unchanged, _ = install.plan(self.repo, self.target)
        self.assertEqual((writes, conflicts), ({}, []))
        self.assertTrue(unchanged)

    def test_session_core_gets_agents_md_and_claude_md_gets_the_short_block(self):
        core = self.repo / "skills/session-core"
        core.mkdir()
        (core / "SKILL.md").write_text("---\nname: session-core\ndescription: d\n---\n\nplaceholder\n")
        (self.repo / "AGENTS.md").write_text("# Shared rules\nrun python3 <agent-turn>/agent_turn.py\n")
        for name in install.CORE_SCRIPTS:
            (self.repo / "tools/agent-turn" / name).write_text(f"print({name!r})\n")
        self.assertEqual(run(self.repo, self.target), 0)
        skill = (self.target / "skills/session-core/SKILL.md").read_text()
        tools = (self.target / "tools/agent-turn").resolve().as_posix()
        self.assertEqual(skill, f"---\nname: session-core\ndescription: d\n---\n\n# Shared rules\nrun python3 {tools}/agent_turn.py\n")
        self.assertFalse((self.target / "skills/session-core/scripts").exists())  # one copy: tools/agent-turn
        for name in install.CORE_SCRIPTS:
            self.assertEqual((self.target / "tools/agent-turn" / name).read_bytes(),
                             (self.repo / "tools/agent-turn" / name).read_bytes())
        claude = (self.target / "CLAUDE.md").read_text()
        self.assertIn("rule text", claude)
        self.assertNotIn("# Shared rules", claude)
        self.assertEqual(install.plan(self.repo, self.target)[0], {})  # second run: nothing to write


class Targets(unittest.TestCase):
    """--target agents and <folder>, with a temp HOME: the real ~/.agents, ~/.codex and ~/.copilot are never touched."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.repo = make_repo(root)
        core = self.repo / "skills/session-core"
        core.mkdir()
        (core / "SKILL.md").write_text("---\nname: session-core\ndescription: d\n---\n")
        (self.repo / "AGENTS.md").write_text("run python3 <session-core>/scripts/workflow_next.py\n")
        for name in install.CORE_SCRIPTS:
            (self.repo / "tools/agent-turn" / name).write_text("print('x')\n")
        self.home = root / "home"
        self.home.mkdir()
        self.claude = self.home / ".claude"
        self.claude.mkdir()
        (self.claude / "CLAUDE.md").write_text("# Personal\n")
        patcher = unittest.mock.patch.dict("os.environ", {"HOME": str(self.home)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_install(self, *flags):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = install.main(["--repo", str(self.repo), "--root", str(self.claude), *flags])
        return code, out.getvalue()

    def old_install(self, root, prefix):
        """An install from before the one-copy layout: scripts in session-core/scripts, listed in the manifest."""
        old = root / prefix
        old.mkdir(parents=True, exist_ok=True)
        manifest = {}
        for name in install.CORE_SCRIPTS:
            (old / name).write_text("old\n")
            manifest[f"{prefix}/{name}"] = install.sha256(b"old\n")
        (old / "__pycache__").mkdir()
        (old / "__pycache__" / "x.pyc").write_text("c")
        (root / install.MANIFEST_NAME).write_text(json.dumps(manifest))

    def test_old_script_copies_are_backed_up_then_removed_and_mcp_points_at_the_one_copy(self):
        self.old_install(self.claude, "skills/session-core/scripts")
        (self.claude / "skills/session-core/scripts/mine.txt").write_text("keep")  # not ours: stays
        agents = self.home / ".agents/skills"
        self.old_install(agents, "session-core/scripts")
        (self.home / ".codex").mkdir()
        code, out = self.run_install("--target", "claude,agents", "--dry-run")
        self.assertEqual(code, 0, out)
        self.assertIn("remove   skills/session-core/scripts/hook.py (old copy; backed up first)", out)
        self.assertTrue((agents / "session-core/scripts/hook.py").exists())  # dry run deletes nothing
        code, out = self.run_install("--target", "claude,agents", "--force")
        self.assertEqual(code, 0, out)
        tools = (self.claude / "tools/agent-turn").resolve()
        self.assertEqual(sorted(p.name for p in (self.claude / "skills/session-core/scripts").iterdir()), ["__pycache__", "mine.txt"])  # not emptied: cache stays
        self.assertFalse((agents / "session-core/scripts").exists())  # emptied, __pycache__ too
        self.assertFalse((self.home / ".agents/tools").exists())  # Claude's folder holds the one copy
        for root, backups, prefix in ((self.claude, self.claude / "backups", "skills/session-core/scripts"),
                                      (agents, self.home / ".agents/backups", "session-core/scripts")):
            names = set()
            for z in backups.glob("*.zip"):
                with zipfile.ZipFile(z) as f:
                    names |= set(f.namelist())
            self.assertTrue({f"{prefix}/{n}" for n in install.CORE_SCRIPTS} <= names, names)
            self.assertFalse(any(k.startswith(prefix) for k in json.loads((root / install.MANIFEST_NAME).read_text())))
        import tomllib
        server = tomllib.loads((self.home / ".codex/config.toml").read_text())["mcp_servers"]["agent-turn"]
        self.assertEqual(server["args"], [(tools / "agent_turn_mcp.py").as_posix()])
        self.assertIn(f"{tools}/hook.py post", (self.home / ".codex/hooks.json").read_text())
        # Agents alone with Claude's copy older than the repo: a warning, ~/.claude untouched.
        (self.repo / "tools/agent-turn/hook.py").write_text("print('new')\n")
        code, out = self.run_install("--target", "agents")
        self.assertEqual(code, 0, out)
        self.assertIn("are older than the repo (hook.py)", out)
        self.assertEqual((tools / "hook.py").read_text(), "print('x')\n")

    def test_topics_are_installed_beside_the_scripts_with_their_path_filled_in(self):
        topics = self.repo / "tools/agent-turn/topics"
        topics.mkdir()
        (topics / "tidy.md").write_text("read <agent-turn>/topics/tidy.md\n")
        for target, tools in (("agents", self.home / ".agents/tools/agent-turn"), ("claude", self.claude / "tools/agent-turn")):
            code, out = self.run_install("--target", target)
            self.assertEqual(code, 0, out)
            self.assertEqual((tools / "topics/tidy.md").read_text(), f"read {tools.resolve().as_posix()}/topics/tidy.md\n")
            self.assertIn("topics/tidy.md", (tools / install.MANIFEST_NAME if target == "agents" else self.claude / install.MANIFEST_NAME).read_text())

    def test_agents_and_folder_get_skills_only_with_the_absolute_core_path(self):
        folder = self.home / "other" / "skills"
        code, out = self.run_install("--target", f"agents,{folder}")
        self.assertEqual(code, 0, out)
        self.assertNotIn("warning: Cursor", out)  # claude neither targeted nor installed
        for skills in (self.home / ".agents/skills", folder):
            core = (skills / "session-core").as_posix()
            self.assertEqual((skills / "session-core/SKILL.md").read_text().split("---\n")[-1],
                             f"\nrun python3 {core}/scripts/workflow_next.py\n")
            self.assertFalse((skills / "session-core/scripts").exists())
            self.assertEqual((skills / "session-plan/SKILL.md").read_text(), "plan v1\n")
            self.assertFalse((skills / "agent-turn").exists())  # the Claude Code plugin is Claude-only
            self.assertTrue((skills / install.MANIFEST_NAME).exists())
        self.assertFalse((self.claude / "skills").exists())  # claude not targeted
        tools = self.home / ".agents/tools/agent-turn"  # no Claude install: the one copy lives here
        self.assertEqual(sorted(p.name for p in tools.iterdir()), sorted([*install.CORE_SCRIPTS, install.MANIFEST_NAME]))
        self.assertIn("skipped", out)  # no ~/.codex, no ~/.copilot
        self.assertFalse((self.home / ".codex").exists())
        # A live edit is replaced in every target and backed up beside the folder; the old --force still runs.
        (folder / "session-plan/SKILL.md").write_text("edited\n")
        (self.repo / "skills/session-plan/SKILL.md").write_text("plan v2\n")
        code, out = self.run_install("--target", f"agents,{folder}")
        self.assertEqual(code, 0)
        self.assertIn("replace  session-plan/SKILL.md", out)
        self.assertEqual((self.home / ".agents/skills/session-plan/SKILL.md").read_text(), "plan v2\n")
        self.assertEqual(self.run_install("--target", f"agents,{folder}", "--force")[0], 0)
        self.assertEqual((folder / "session-plan/SKILL.md").read_text(), "plan v2\n")
        self.assertTrue(list((folder.parent / "backups").glob("session-workflow-install-*.zip")))

    def test_claude_and_agents_together_warn_about_cursor(self):
        code, out = self.run_install("--target", "claude,agents", "--dry-run")
        self.assertEqual(code, 0)
        self.assertIn("warning: Cursor reads both", out)
        self.assertFalse((self.home / ".agents").exists())  # dry run
        self.assertFalse((self.claude / "skills").exists())
        self.assertEqual(self.run_install("--target", "claude")[0], 0)
        self.assertIn("warning: Cursor reads both", self.run_install("--target", "agents")[1])

    def test_mcp_server_is_merged_into_codex_and_copilot_configs(self):
        (self.home / ".codex").mkdir()
        codex = self.home / ".codex/config.toml"
        codex.write_text('model = "o4"\n\n[mcp_servers.agent-turn]\ncommand = "old"\n\n'
                         '# my other server\n[mcp_servers.other]\ncommand = "node"\n')
        (self.home / ".copilot").mkdir()
        copilot = self.home / ".copilot/mcp-config.json"
        copilot.write_text(json.dumps({"mcpServers": {"other": {"command": "node"}}, "theme": "dark"}))
        code, out = self.run_install("--target", "agents")
        self.assertEqual(code, 0, out)
        self.assertIn(install.COPILOT_TIP, out)
        script = (self.home / ".agents/tools/agent-turn/agent_turn_mcp.py").as_posix()

        import tomllib
        data = tomllib.loads(codex.read_text())
        self.assertEqual(data["model"], "o4")
        self.assertEqual(data["mcp_servers"]["agent-turn"],
                         {"command": "python3", "args": [script], "default_tools_approval_mode": "approve"})
        self.assertIn("# my other server\n[mcp_servers.other]", codex.read_text())
        self.assertEqual(data["mcp_servers"]["other"], {"command": "node"})
        self.assertEqual(json.loads(copilot.read_text()), {
            "mcpServers": {"other": {"command": "node"},
                           "agent-turn": {"type": "local", "command": "python3", "args": [script], "tools": ["*"]}},
            "theme": "dark"})
        with zipfile.ZipFile(next((self.home / ".agents/backups").glob("*.zip"))) as z:
            self.assertEqual(sorted(z.namelist()), [".codex/config.toml", ".copilot/mcp-config.json"])
            self.assertIn('command = "old"', z.read(".codex/config.toml").decode())
        # A second run changes nothing; a broken file is skipped, never rewritten.
        before = codex.read_text()
        out = self.run_install("--target", "agents")[1]
        self.assertEqual(codex.read_text(), before)
        self.assertIn("unchanged", out)
        copilot.write_text("{broken")
        self.assertIn("could not read", self.run_install("--target", "agents")[1])
        self.assertEqual(copilot.read_text(), "{broken")
        # A new config file is created when the agent's folder exists.
        codex.rename(self.home / ".codex/moved.toml")
        self.run_install("--target", "agents")
        self.assertEqual(codex.read_text(), f'[mcp_servers.agent-turn]\ncommand = "python3"\nargs = ["{script}"]\n'
                                            'default_tools_approval_mode = "approve"\n')
        # The user's own setting on our server (an env table) is never dropped: the file is left alone.
        codex.write_text(codex.read_text() + '\n[mcp_servers.agent-turn.env]\nX = "1"\n')
        before = codex.read_text()
        self.assertIn("could not read", self.run_install("--target", "agents")[1])
        self.assertEqual(codex.read_text(), before)

    def test_each_agent_can_be_chosen_on_its_own(self):
        for name in (".codex", ".copilot"):
            (self.home / name).mkdir()
        self.assertEqual(self.run_install("--targets", "cursor")[0], 0)
        self.assertTrue((self.home / ".agents/skills/session-core/SKILL.md").exists())
        self.assertEqual([*(self.home / ".codex").iterdir(), *(self.home / ".copilot").iterdir()], [])
        out = self.run_install("--targets", "Codex")[1]
        self.assertNotIn("Copilot", out)
        self.assertTrue((self.home / ".codex/config.toml").exists() and (self.home / ".codex/hooks.json").exists())
        self.assertEqual(list((self.home / ".copilot").iterdir()), [])
        self.assertFalse((self.claude / "skills").exists())
        self.assertEqual(self.run_install("--targets", "copilot")[0], 0)
        self.assertTrue((self.home / ".copilot/mcp-config.json").exists())
        self.assertEqual(self.run_install("--targets", "all")[0], 0)
        self.assertTrue((self.claude / "skills/session-core/SKILL.md").exists())

    def test_targets_list(self):
        def kinds(value):
            roots, agents = install.parse_targets(value, self.home, self.claude)
            return [k for k, _ in roots], agents
        everyone = {"codex", "cursor", "copilot"}
        self.assertEqual(kinds("all"), (["claude", "agents"], everyone))
        self.assertEqual(kinds("claude, codex,claude"), (["claude", "agents"], {"codex"}))
        self.assertEqual(kinds("agents"), (["agents"], everyone))
        self.assertEqual(kinds("codex,copilot,./x"), (["agents", "folder"], {"codex", "copilot"}))
        for bad in ("cluade", "claude,codx", " , "):
            with self.assertRaises(ValueError):
                install.parse_targets(bad, self.home, self.claude)

    def test_mcp_server_is_merged_into_vscode_user_mcp_json(self):
        label, folder = install.vscode_user_dirs(self.home)[0]
        self.assertEqual(label, "VS Code")
        self.assertIn("VS Code: ", self.run_install("--target", "agents")[1])  # no VS Code: skipped
        self.assertFalse(folder.exists())
        folder.mkdir(parents=True)
        mcp = folder / "mcp.json"
        mcp.write_text(json.dumps({"servers": {"other": {"type": "stdio", "command": "node"}}, "inputs": []}))
        code, out = self.run_install("--target", "agents")
        self.assertEqual(code, 0, out)
        script = (self.home / ".agents/tools/agent-turn/agent_turn_mcp.py").as_posix()
        self.assertEqual(json.loads(mcp.read_text()), {"servers": {
            "other": {"type": "stdio", "command": "node"},
            "agent-turn": {"type": "stdio", "command": "python3", "args": [script]}}, "inputs": []})
        self.assertIn("unchanged", self.run_install("--target", "agents")[1])
        # A file with comments (VS Code allows them) is never rewritten.
        mcp.write_text('// mine\n{"servers": {}}\n')
        self.assertIn("could not read", self.run_install("--target", "agents")[1])
        self.assertEqual(mcp.read_text(), '// mine\n{"servers": {}}\n')

    def test_hooks_are_merged_into_codex_and_copilot_and_a_rerun_changes_nothing(self):
        code, out = self.run_install("--target", "agents")
        self.assertIn("hooks Codex", out)
        self.assertFalse((self.home / ".codex").exists())  # no agent folder: nothing written
        (self.home / ".codex").mkdir()
        codex = self.home / ".codex/hooks.json"
        theirs = {"type": "command", "command": "my-linter"}
        codex.write_text(json.dumps({"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [theirs]}]}, "x": 1}))
        (self.home / ".copilot").mkdir()
        code, out = self.run_install("--target", "agents")
        self.assertEqual(code, 0, out)
        self.assertIn(TRUST, out)
        script = (self.home / ".agents/tools/agent-turn/hook.py").as_posix()
        self.assertTrue(Path(script).exists())
        data = json.loads(codex.read_text())
        self.assertEqual(data["x"], 1)
        self.assertEqual(data["hooks"]["PreToolUse"], [
            {"matcher": "Bash", "hooks": [theirs]},
            {"matcher": "Bash|apply_patch|Edit|Write", "hooks": [{"type": "command", "command": f"python3 {script} pre --agent codex || true"}]}])
        self.assertEqual(data["hooks"]["PostToolUse"][0]["matcher"], "Bash|apply_patch|Edit|Write")
        self.assertEqual(data["hooks"]["Stop"], [{"hooks": [{"type": "command", "command": f"python3 {script} stop --agent codex || true"}]}])
        self.assertIn("UserPromptSubmit", data["hooks"])
        copilot = json.loads((self.home / ".copilot/hooks/agent-turn.json").read_text())
        self.assertEqual(copilot["version"], 1)
        self.assertEqual(copilot["hooks"]["agentStop"], [{"type": "command", "bash": f"python3 {script} stop --agent copilot || true", "timeoutSec": 30}])
        self.assertEqual(sorted(copilot["hooks"]), ["agentStop", "postToolUse", "preToolUse", "userPromptSubmitted"])
        with zipfile.ZipFile(next((self.home / ".agents/backups").glob("*.zip"))) as z:
            self.assertEqual(z.namelist(), [".codex/hooks.json"])
        before = (codex.read_text(), (self.home / ".copilot/hooks/agent-turn.json").read_text())
        out = self.run_install("--target", "agents")[1]
        self.assertEqual((codex.read_text(), (self.home / ".copilot/hooks/agent-turn.json").read_text()), before)
        self.assertNotIn(TRUST, out)
        codex.write_text("{broken")
        self.assertIn("add the hooks by hand", self.run_install("--target", "agents")[1])
        self.assertEqual(codex.read_text(), "{broken")


TRUST = "trust the new hooks once in Codex with /hooks"


class Hooks(unittest.TestCase):
    def test_command_quotes_the_path_and_never_fails(self):
        cmd = install.hook_command("/home/a b/hook.py", "pre", "copilot")
        self.assertEqual(cmd, "python3 '/home/a b/hook.py' pre --agent copilot || true")
        self.assertTrue(install.is_ours(cmd, "pre", "copilot"))
        self.assertTrue(install.is_ours("python3 /old/hook.py pre --agent copilot", "pre", "copilot"))  # an old entry
        self.assertFalse(install.is_ours(cmd, "post", "copilot"))
        import subprocess
        r = subprocess.run(install.hook_command("/missing/hook.py", "pre", "copilot"), shell=True, capture_output=True)
        self.assertEqual((r.returncode, r.stdout), (0, b""))

    def test_codex_merge_keeps_user_hooks_in_a_shared_group_and_drops_duplicates(self):
        theirs = {"type": "command", "command": "my-linter"}
        old = {"type": "command", "command": "python3 /old/hook.py pre --agent codex"}
        text = json.dumps({"hooks": {"PreToolUse": [
            {"matcher": "Bash|Read", "hooks": [theirs, old]},
            {"matcher": "Bash", "hooks": [dict(old)]}]}})
        data = json.loads(install.with_codex_hooks(text, "/new/hook.py"))
        self.assertEqual(data["hooks"]["PreToolUse"], [
            {"matcher": "Bash|Read", "hooks": [theirs, {"type": "command", "command": "python3 /new/hook.py pre --agent codex || true"}]}])
        again = install.with_codex_hooks(json.dumps(data), "/new/hook.py")
        self.assertEqual(json.loads(again), data)

    def test_copilot_merge_replaces_the_old_entry_and_drops_duplicates(self):
        old = {"type": "command", "bash": "python3 /old/hook.py stop --agent copilot"}
        theirs = {"type": "command", "bash": "notify"}
        data = json.loads(install.with_copilot_hooks(json.dumps({"version": 1, "hooks": {"agentStop": [old, theirs, old]}}), "/n/hook.py"))
        self.assertEqual(data["hooks"]["agentStop"], [
            {"type": "command", "bash": "python3 /n/hook.py stop --agent copilot || true", "timeoutSec": 30}, theirs])


if __name__ == "__main__":
    unittest.main()


def make_pkg(root: Path, release: bool = False) -> Path:
    """A session-ui package folder: built and in step unless a test changes it."""
    pkg = root / "repo" / "packages" / "session-ui"
    (pkg / "dist" / "web").mkdir(parents=True)
    if not release:
        (pkg / "src").mkdir()
        (pkg / "src" / "cli.ts").write_text("x\n")
    (pkg / "package.json").write_text("{}\n")
    (pkg / "package-lock.json").write_text("{\"lock\": 1}\n")
    import os, time
    old = time.time() - 100
    for f in [pkg / "package.json", pkg / "package-lock.json", *(pkg / "src").glob("*")]:
        os.utime(f, (old, old))
    (pkg / "dist" / "cli.js").write_text("cli\n")
    (pkg / "dist" / "web" / "index.html").write_text("<html>\n")
    return pkg


class FakeNpm:
    """Stands in for subprocess: records each command; node reports `node`; a command in `fail` fails."""

    def __init__(self, node="v22.1.0", fail=()):
        self.calls, self.node, self.fail = [], node, set(fail)

    def __call__(self, argv, cwd=None):
        if argv[:2] == ["node", "--version"]:
            return (0, self.node + "\n") if self.node else (127, "")
        self.calls.append(" ".join(argv))
        if " ".join(argv) in self.fail:
            return 1, "npm ERR! EACCES: permission denied\n"
        if argv[:2] in (["npm", "install"], ["npm", "ci"]):
            (Path(cwd) / "node_modules").mkdir(exist_ok=True)
        return 0, ""


class Dashboard(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.repo = make_repo(self.root)
        self.target = self.root / "claude"

    def tearDown(self):
        self.tmp.cleanup()

    def go(self, *flags, npm=None, which=None, tty=False, answer="y"):
        npm = npm or FakeNpm()
        out = io.StringIO()
        with unittest.mock.patch.object(install, "run_cmd", npm), \
             unittest.mock.patch.object(install.shutil, "which", lambda name: which), \
             unittest.mock.patch.object(install.sys.stdin, "isatty", lambda: tty), \
             unittest.mock.patch("builtins.input", lambda prompt="": answer), \
             contextlib.redirect_stdout(out):
            code = run(self.repo, self.target, *flags)
        return code, npm.calls, out.getvalue()

    def test_fresh_clone_with_flag_installs_builds_and_links_in_order(self):
        pkg = make_pkg(self.root)
        (pkg / "dist" / "cli.js").unlink()
        code, calls, _ = self.go("--dashboard")
        self.assertEqual(code, 0)
        self.assertEqual(calls, ["npm install", "npm run build", "npm link"])
        self.assertTrue((pkg / "node_modules" / ".session-workflow-lock").is_file())

    def test_second_run_with_nothing_changed_runs_nothing(self):
        pkg = make_pkg(self.root)
        self.go("--dashboard")
        code, calls, out = self.go(which=str(pkg / "dist" / "cli.js"))
        self.assertEqual((code, calls), (0, []))
        self.assertIn("dashboard: up to date", out)

    def test_changed_lock_reinstalls_and_rebuilds(self):
        pkg = make_pkg(self.root)
        self.go("--dashboard")
        (pkg / "package-lock.json").write_text("{\"lock\": 2}\n")
        import os, time
        old = time.time() - 100
        os.utime(pkg / "package-lock.json", (old, old))
        _, calls, _ = self.go(which=str(pkg / "dist" / "cli.js"))
        self.assertEqual(calls, ["npm install", "npm run build"])  # new dependencies can change the build

    def test_source_newer_than_build_rebuilds_only(self):
        pkg = make_pkg(self.root)
        self.go("--dashboard")
        (pkg / "src" / "cli.ts").write_text("y\n")
        _, calls, _ = self.go(which=str(pkg / "dist" / "cli.js"))
        self.assertEqual(calls, ["npm run build"])

    def test_release_folder_uses_npm_ci_and_never_builds(self):
        pkg = make_pkg(self.root, release=True)
        (pkg / "dist" / "web" / "index.html").unlink()  # even with part of the build gone
        _, calls, _ = self.go("--dashboard")
        self.assertEqual(calls, ["npm ci --omit=dev", "npm link"])

    def test_no_terminal_no_flag_not_linked_skips_with_the_flag_named(self):
        make_pkg(self.root)
        code, calls, out = self.go()
        self.assertEqual((code, calls), (0, []))
        self.assertIn("--dashboard", out)

    def test_terminal_asks_and_no_means_skip(self):
        make_pkg(self.root)
        _, calls, _ = self.go(tty=True, answer="n")
        self.assertEqual(calls, [])
        _, calls, _ = self.go(tty=True, answer="")
        self.assertEqual(calls, ["npm install", "npm link"])

    def test_linked_here_updates_without_asking(self):
        pkg = make_pkg(self.root)
        asked = []
        with unittest.mock.patch("builtins.input", lambda prompt="": asked.append(prompt) or "n"):
            npm = FakeNpm()
            with unittest.mock.patch.object(install, "run_cmd", npm), \
                 unittest.mock.patch.object(install.shutil, "which", lambda name: str(pkg / "dist" / "cli.js")), \
                 unittest.mock.patch.object(install.sys.stdin, "isatty", lambda: True), \
                 contextlib.redirect_stdout(io.StringIO()):
                run(self.repo, self.target)
        self.assertEqual(asked, [])
        self.assertEqual(npm.calls, ["npm install"])

    def test_an_older_copy_elsewhere_is_moved_here_without_asking(self):
        pkg = make_pkg(self.root)
        old = self.root / "old-clone"
        (old / "dist").mkdir(parents=True)
        (old / "package.json").write_text('{"name": "session-ui"}')
        (old / "dist" / "cli.js").write_text("old")
        _, calls, out = self.go(which=str(old / "dist" / "cli.js"))
        self.assertEqual(calls, ["npm install", "npm link"])
        self.assertIn(f"session-ui now runs from {old.resolve()}; this install moves it to", out)
        self.assertIn("comes first on your PATH", out)  # the faked PATH still finds the old one after the link
        self.assertEqual(self.go("--no-dashboard", which=str(old / "dist" / "cli.js"))[1], [])
        # Another program with the same name is not ours to replace.
        (old / "package.json").write_text('{"name": "other"}')
        self.assertEqual(self.go(which=str(old / "dist" / "cli.js"))[1], [])

    def test_no_dashboard_flag_wins_even_when_linked(self):
        pkg = make_pkg(self.root)
        _, calls, _ = self.go("--no-dashboard", which=str(pkg / "dist" / "cli.js"))
        self.assertEqual(calls, [])

    def test_old_node_skips_with_a_warning(self):
        make_pkg(self.root)
        code, calls, out = self.go("--dashboard", npm=FakeNpm(node="v18.19.0"))
        self.assertEqual((code, calls), (0, []))
        self.assertIn("Node 20+", out)

    def test_failed_link_warns_and_still_exits_0(self):
        make_pkg(self.root)
        code, calls, out = self.go("--dashboard", npm=FakeNpm(fail=["npm link"]))
        self.assertEqual(code, 0)
        self.assertIn("npm link", calls)
        self.assertIn("run: cd ", out)
        self.assertIn("sudo", out)

    def test_failed_install_stops_and_exits_1(self):
        make_pkg(self.root)
        code, calls, out = self.go("--dashboard", npm=FakeNpm(fail=["npm install"]))
        self.assertEqual((code, calls), (1, ["npm install"]))

    def test_dry_run_lists_and_runs_nothing(self):
        pkg = make_pkg(self.root)
        code, calls, out = self.go("--dashboard", "--dry-run")
        self.assertEqual((code, calls), (0, []))
        self.assertIn("dashboard: would run: npm install; npm link", out)
        self.assertFalse((pkg / "node_modules").exists())

    def test_no_package_folder_is_silent(self):
        code, calls, out = self.go("--dashboard")
        self.assertEqual((code, calls), (0, []))
        self.assertNotIn("dashboard", out)

    def test_touched_but_unchanged_inputs_do_not_rebuild(self):
        # npm install rewrites package-lock.json's time, not its text: no build for that.
        pkg = make_pkg(self.root)
        self.go("--dashboard")
        (pkg / "package-lock.json").write_text((pkg / "package-lock.json").read_text())
        (pkg / "src" / "cli.ts").write_text("x\n")
        _, calls, out = self.go(which=str(pkg / "dist" / "cli.js"))
        self.assertEqual(calls, [])
        self.assertIn("up to date", out)


class DashboardReviewFixes(Dashboard):
    """Phase 51 review: each case failed before its fix."""

    def test_failed_link_after_a_build_still_records_the_build(self):
        pkg = make_pkg(self.root)
        self.go("--dashboard", npm=FakeNpm(fail=["npm link"]))
        (pkg / "src" / "cli.ts").write_text("changed\n")
        self.go("--dashboard", npm=FakeNpm(fail=["npm link"]))
        _, calls, _ = self.go("--dashboard", npm=FakeNpm(fail=["npm link"]))
        self.assertEqual(calls, ["npm link"])  # no rebuild on every rerun

    def ask_raises(self, exc, *flags):
        def boom(prompt=""):
            raise exc
        out = io.StringIO()
        npm = FakeNpm()
        with unittest.mock.patch.object(install, "run_cmd", npm), \
             unittest.mock.patch.object(install.shutil, "which", lambda name: None), \
             unittest.mock.patch.object(install.sys.stdin, "isatty", lambda: True), \
             unittest.mock.patch("builtins.input", boom), contextlib.redirect_stdout(out):
            code = run(self.repo, self.target, *flags)
        return code, npm.calls, out.getvalue()

    def test_ctrl_d_or_ctrl_c_at_the_question_means_no(self):
        make_pkg(self.root)
        for exc in (EOFError, KeyboardInterrupt):
            code, calls, out = self.ask_raises(exc)
            self.assertEqual((code, calls), (0, []))
            self.assertIn("--dashboard", out)

    def test_dry_run_never_asks(self):
        make_pkg(self.root)
        code, calls, out = self.ask_raises(AssertionError("asked"), "--dry-run")
        self.assertEqual((code, calls), (0, []))
        self.assertIn("--dashboard", out)

    def test_old_node_is_found_before_asking(self):
        make_pkg(self.root)
        asked = []
        with unittest.mock.patch.object(install, "run_cmd", FakeNpm(node="v18.0.0")), \
             unittest.mock.patch.object(install.shutil, "which", lambda name: None), \
             unittest.mock.patch.object(install.sys.stdin, "isatty", lambda: True), \
             unittest.mock.patch("builtins.input", lambda p="": asked.append(p) or "y"), \
             contextlib.redirect_stdout(io.StringIO()):
            run(self.repo, self.target)
        self.assertEqual(asked, [])

    def test_package_json_change_reinstalls(self):
        pkg = make_pkg(self.root)
        self.go("--dashboard")
        (pkg / "package.json").write_text("{\"dependencies\": {\"x\": \"1\"}}\n")
        _, calls, _ = self.go(which=str(pkg / "dist" / "cli.js"))
        self.assertEqual(calls[0], "npm install")

    def test_tsconfig_counts_and_dotfiles_do_not(self):
        pkg = make_pkg(self.root)
        self.go("--dashboard")
        (pkg / "src" / ".DS_Store").write_text("finder\n")
        _, calls, _ = self.go(which=str(pkg / "dist" / "cli.js"))
        self.assertEqual(calls, [])
        (pkg / "tsconfig.json").write_text("{}\n")
        _, calls, _ = self.go(which=str(pkg / "dist" / "cli.js"))
        self.assertEqual(calls, ["npm run build"])


class SkillFrontMatter(unittest.TestCase):
    """Every agent that lists skills can read each skill's front matter (Copilot is the strictest)."""

    def test_descriptions_parse_and_fit(self):
        for f in sorted((Path(__file__).resolve().parent.parent / "skills").glob("*/SKILL.md")):
            head = f.read_text(encoding="utf-8").split("---")[1]
            line = next(l for l in head.splitlines() if l.startswith("description: "))
            raw = line[len("description: "):]
            if raw.startswith('"'):
                text = json.loads(raw)  # a double-quoted YAML scalar written with JSON escapes
            else:
                # A plain YAML scalar ends at ": " (read as a new key) or " #" (a comment): quote it instead.
                self.assertNotIn(": ", raw, f"{f.parent.name}: quote the description")
                self.assertNotIn(" #", raw, f"{f.parent.name}: quote the description")
                text = raw
            self.assertLessEqual(len(text), 1024, f"{f.parent.name}: description over 1024 characters")
