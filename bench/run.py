#!/usr/bin/env python3
"""Runs the same two tasks with Claude Code, with and without the session skills, and scores them.

  python3 bench/run.py --out <folder> [--runs 3] [--model sonnet] [--only with|without]

Each run is a fresh git repo made from bench/task/repo. Session 1 gets task/build.md; session 2, a new
conversation, gets task/followup.md. The hidden tests are run after each session and never shown to the
agent. Both sides use the same model and flags; the only difference is the skills and the agent-turn tools. Needs the `claude` command, signed in. Costs real tokens.
"""
import argparse
import concurrent.futures as cf
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
ASK = {
    "without": ("{task}\n\nWork to the end without asking questions. Run the tests. Commit locally when done.", ) * 2,
    "with": (
        "Use the session workflow for this: create a session named `jobq` on the current branch, mode loop. The plan and the designs are approved in advance and the choices are yours.{full} "
        "Work to the end without asking questions. Run the tests. Commit locally.\n\n{task}",
        "Continue the session `jobq` in mode loop: add this as the next phase, approved in advance, the choices are yours.{full} "
        "Work to the end without asking questions. Run the tests. Commit locally.\n\n{task}"),
}


FULL = (" Follow the skills in full, reading each one before its part: a plan in phases of short steps, a design topic, one Implementation.md per build step, "
        "cards on the code and the plan, the stage reports, and a journal line per step.")


# For comparing two versions of the skills: says nothing about what the workflow consists of, so each follows its own text.
NEUTRAL = " Follow the skills in full, reading each one before its part."


def sh(cmd, cwd, **kw):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, **kw)


def install_skills(home: pathlib.Path, source: pathlib.Path = ROOT):
    """The real installer, into a throwaway home; the run's repo gets a copy of the skills from there."""
    home.mkdir(parents=True, exist_ok=True)
    r = sh([sys.executable, str(source / "scripts/install.py"), "--no-dashboard"], source, env={**os.environ, "HOME": str(home)})
    if r.returncode:
        sys.exit(r.stdout + r.stderr)


def score(repo, names):
    out = {}
    for name in names:
        r = sh([sys.executable, "-m", "unittest", "-v", name], HERE / "task/hidden",
               env={**os.environ, "PYTHONPATH": os.pathsep.join([str(repo), str(HERE / "task/hidden")]), "PYTHONDONTWRITEBYTECODE": "1"}, timeout=300)
        ran = re.search(r"Ran (\d+) test", r.stderr)
        bad = sorted(set(re.findall(r"^(?:FAIL|ERROR): (\w+)", r.stderr, re.M)))
        out[name] = {"ran": int(ran[1]) if ran else 0, "failed": bad}
    return out


def one(side, n, a):
    base = a.out / f"{side}-{n}"
    repo = base / "repo"
    if base.exists():
        sys.exit(f"{base} exists: use a new --out")
    shutil.copytree(HERE / "task/repo", repo)
    extra = []
    if side == "with":
        home = a.out / "home"
        shutil.copytree(home / ".claude/skills", repo / ".claude/skills", ignore=shutil.ignore_patterns("agent-turn"))
        (repo / "CLAUDE.md").write_text((home / ".claude/CLAUDE.md").read_text().replace("~/.claude/skills", ".claude/skills"))
        # The plugin's tools are not offered in `claude -p`, so the same tools come from the MCP server.
        server = {"command": sys.executable, "args": [str(home / ".claude/tools/agent-turn/agent_turn_mcp.py")]}
        (base / "mcp.json").write_text(json.dumps({"mcpServers": {"agent-turn": server}}))
        extra = ["--mcp-config", str(base / "mcp.json")]
    (repo / ".gitignore").write_text("__pycache__/\n.claude/skills/\n")
    sh(["git", "init", "-q", "-b", "feature/jobq"], repo)
    sh(["git", "add", "-A"], repo)
    sh(["git", "-c", "user.name=bench", "-c", "user.email=bench@localhost", "commit", "-qm", "start"], repo)
    sh(["git", "config", "user.name", "bench"], repo)
    sh(["git", "config", "user.email", "bench@localhost"], repo)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "ANTHROPIC"))}
    res = {"side": side, "run": n, "sessions": []}
    for i, (task, hidden) in enumerate((("build", ["test_build"]), ("followup", ["test_build", "test_followup"]))):
        prompt = ASK[side][i].format(task=(HERE / f"task/{task}.md").read_text(), full="" if a.light else NEUTRAL if a.neutral else FULL)
        cmd = ["claude", "-p", "--model", a.model, "--setting-sources", "project", "--strict-mcp-config", "--permission-mode", "auto",
               "--max-budget-usd", str(a.budget), "--output-format", "stream-json", "--verbose", *extra]
        t = time.time()
        with open(base / f"{task}.jsonl", "w") as f:
            p = subprocess.run(cmd, cwd=repo, input=prompt, text=True, stdout=f, stderr=subprocess.PIPE, env=env, timeout=a.minutes * 60)
        res["sessions"].append({"task": task, "seconds": round(time.time() - t), "exit": p.returncode, "stderr": p.stderr[-400:], "hidden": score(repo, hidden)})
        (base / "result.json").write_text(json.dumps(res, indent=1))
    return res


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=pathlib.Path, required=True)
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--first", type=int, default=1, help="number of the first run")
    ap.add_argument("--model", default="sonnet")
    ap.add_argument("--only", choices=["with", "without"])
    ap.add_argument("--light", action="store_true", help="leave it to the model how much of the workflow the task needs")
    ap.add_argument("--neutral", action="store_true", help="follow the skills in full, without naming their parts: to compare two versions")
    ap.add_argument("--source", type=pathlib.Path, default=ROOT, help="the checkout whose skills are installed (default: this one)")
    ap.add_argument("--budget", type=float, default=10, help="most dollars per session")
    ap.add_argument("--minutes", type=int, default=60, help="most minutes per session")
    a = ap.parse_args()
    a.out = a.out.resolve()
    if not (a.out / "home/.claude").exists():
        install_skills(a.out / "home", a.source.resolve())
    jobs = [(s, n) for n in range(a.first, a.first + a.runs) for s in ([a.only] if a.only else ["without", "with"])]
    with cf.ThreadPoolExecutor(len(jobs)) as ex:
        for r in ex.map(lambda j: one(*j, a), jobs):
            print(json.dumps(r))


if __name__ == "__main__":
    main()
