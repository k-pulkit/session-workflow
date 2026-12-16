#!/usr/bin/env python3
"""Tests for release.py. Run: python3 -m unittest discover -s scripts -v"""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

import release


def make_repo(root: Path, dist: bool = True) -> Path:
    """A git repo with the include layout, a test file and node_modules to leave out."""
    repo = root / "repo"
    for rel, text in {
        "AGENTS.md": "rules\n", "README.md": "readme ![a](pics/a.png)\n", "pics/a.png": "png", "pics/b.png": "png", "LICENSE": "MIT\n",
        "scripts/install.py": "import sys; print('install', *sys.argv[1:])\n", "scripts/claude-block.md": "block\n",
        "scripts/wheel_main.py": (release.REPO / "scripts/wheel_main.py").read_text(encoding="utf-8"),
        "scripts/test_install.py": "test\n",
        "skills/session-plan/SKILL.md": "plan\n", "tools/agent-turn/agent_turn.py": "x = 1\n",
        "packages/session-ui/package.json": "{}\n", "packages/session-ui/package-lock.json": "{}\n",
        "packages/session-ui/help.md": "help\n", "packages/session-ui/demo.mjs": "demo\n", "packages/session-ui/src/cli.ts": "src\n",
    }.items():
        (repo / rel).parent.mkdir(parents=True, exist_ok=True)
        (repo / rel).write_text(text)
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    subprocess.run(["git", "add", "."], cwd=repo, check=True)
    (repo / "skills/session-plan/node_modules").mkdir()
    (repo / "skills/session-plan/node_modules/x.js").write_text("x\n")
    if dist:
        (repo / "packages/session-ui/dist/web").mkdir(parents=True)
        (repo / "packages/session-ui/dist/cli.js").write_text("cli\n")
        (repo / "packages/session-ui/dist/web/index.html").write_text("<html>\n")
    return repo


class BuildTest(unittest.TestCase):
    def test_zip_holds_install_inputs_and_dist_under_one_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = make_repo(Path(tmp))
            dest = release.build(repo, "v9", Path(tmp) / "out")
            self.assertEqual(dest.name, "session-workflow-v9.zip")
            names = set(zipfile.ZipFile(dest).namelist())
            for rel in ("scripts/install.py", "skills/session-plan/SKILL.md",
                        "pics/a.png", "packages/session-ui/demo.mjs",
                        "packages/session-ui/dist/cli.js", "packages/session-ui/dist/web/index.html"):
                self.assertIn(f"session-workflow-v9/{rel}", names)
            self.assertTrue(all(n.startswith("session-workflow-v9/") for n in names))
            for left_out in ("scripts/test_install.py", "pics/b.png", "packages/session-ui/src/cli.ts",
                             "skills/session-plan/node_modules/x.js"):
                self.assertNotIn(f"session-workflow-v9/{left_out}", names)

    def test_wheel_installs_and_its_command_runs_the_installer(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            repo = make_repo(tmp)
            out = tmp / "out"
            release.main(["--repo", str(repo), "--version", "v9.1", "--out", str(out), "--url", out.as_uri()])
            whl = out / "session_workflow-9.1-py3-none-any.whl"
            self.assertIn(f"session-workflow @ {out.as_uri()}/{whl.name} --hash=sha256:{hashlib.sha256(whl.read_bytes()).hexdigest()}",
                          (out / "requirements.lock").read_text())
            self.assertEqual([x.split()[0].split("=")[0] for x in (out / "requirements.lock").read_text().splitlines()],
                             ["#", "click", "colorama", "session-workflow"])
            self.assertFalse([n for n in zipfile.ZipFile(whl).namelist() if n.endswith(".png")])
            subprocess.run([sys.executable, "-m", "venv", str(tmp / "venv")], check=True)
            bins = tmp / "venv" / ("Scripts" if os.name == "nt" else "bin")
            subprocess.run([str(bins / "python"), "-m", "pip", "install", "-q", "--disable-pip-version-check",
                            "--require-hashes", "-r", "requirements.lock"], cwd=out, check=True)
            env = {**os.environ, "HOME": str(tmp / "home"), "USERPROFILE": str(tmp / "home")}

            def run(*args):
                return subprocess.run([str(bins / "session-workflow"), *args], env=env, capture_output=True, text=True)

            self.assertEqual(run("--version").stdout, "9.1\n")
            self.assertEqual(run("install").stdout, "install --targets=claude\n")  # the stub install.py ran
            self.assertEqual(run("install", "--targets", "claude,codex", "--dry-run", "--no-dashboard", "--force").stdout,
                             "install --targets=claude,codex --dry-run --force --no-dashboard\n")
            self.assertIn("copilot", run("install", "--help").stdout)
            app = tmp / "home/.session-workflow/app"
            self.assertTrue((app / "packages/session-ui/dist/cli.js").is_file())
            # An update removes what the older version left there, and only that.
            (app / "gone.md").write_text("old")
            (app / "mine.md").write_text("not from the bundle")
            listed = app / ".bundle-files.json"
            listed.write_text(json.dumps([*json.loads(listed.read_text()), "gone.md"]))
            run("install")
            self.assertEqual(((app / "gone.md").exists(), (app / "mine.md").exists()), (False, True))
            self.assertEqual(run("nonsense").returncode, 2)

    def test_readme_installs_the_version_in_package_json(self):
        number = json.loads((release.REPO / "packages/session-ui/package.json").read_text())["version"]
        tags = set(re.findall(r"v\d+\.\d+\.\d+", (release.REPO / "README.md").read_text(encoding="utf-8")))
        self.assertEqual(tags, {f"v{number}"})
        self.assertIn(f"/v{number}/session_workflow-{number}-py3-none-any.whl", (release.REPO / "README.md").read_text(encoding="utf-8"))

    def test_missing_dist_names_the_build_command(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = make_repo(Path(tmp), dist=False)
            with self.assertRaises(SystemExit) as cm:
                release.build(repo, "v9", Path(tmp) / "out")
            self.assertIn("npm run build", str(cm.exception))

    def test_personal_path_stops_the_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = make_repo(Path(tmp))
            (repo / "README.md").write_text("ok\nsee /home/alice/notes\n")
            with self.assertRaises(SystemExit) as cm:
                release.build(repo, "v9", Path(tmp) / "out")
            self.assertIn("README.md:2: home path", str(cm.exception))
            self.assertFalse((Path(tmp) / "out" / "session-workflow-v9.zip").exists())


class ScanTest(unittest.TestCase):
    def scan(self, text: str, user: str = "") -> list:
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "f.md").write_text(text)
            return release.scan(Path(tmp), ["f.md"], user)

    def test_finds_home_paths_and_emails(self):
        self.assertEqual(self.scan("/home/alice/x\n"), ["f.md:1: home path"])
        self.assertEqual(self.scan("/Users/bob/x\n"), ["f.md:1: home path"])
        self.assertEqual(self.scan("C:\\Users\\bob\n"), ["f.md:1: home path"])
        self.assertEqual(self.scan("mail me@example.org\n"), ["f.md:1: email address"])

    def test_test_stub_home_and_noreply_pass(self):
        self.assertEqual(self.scan("/home/u/repos\nnoreply@anthropic.com\n"), [])

    def test_user_name_found_only_when_long_enough(self):
        self.assertEqual(self.scan("by Alice\n", "alice"), ["f.md:1: user name"])
        self.assertEqual(self.scan("u v w\n", "u"), [])

    def test_binary_files_are_skipped(self):
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "f.woff").write_bytes(b"\0\0/home/alice/")
            self.assertEqual(release.scan(Path(tmp), ["f.woff"]), [])


if __name__ == "__main__":
    unittest.main()
