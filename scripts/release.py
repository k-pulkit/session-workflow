#!/usr/bin/env python3
"""Build the release zip: what install.py needs, plus the built session-ui.

  python3 scripts/release.py                  # version from git describe
  python3 scripts/release.py --version v1.2.0

Writes dist/session-workflow-<version>.zip with every entry under one folder,
session-workflow-<version>/, so `python3 scripts/install.py` runs from the
unzipped folder. CI (.github/workflows/release.yml) runs the same script on a
v* tag. Packing stops when a file holds a personal path or an email address.
"""

import argparse
import base64
import getpass
import hashlib
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
NAME = "session-workflow"
RELEASES = "https://github.com/k-pulkit/session-workflow/releases/download"
DOCS = ("docs/install.md", "docs/workflow.md", "docs/cost.md")
# Git-tracked paths packed as they are; install.py reads only these.
INCLUDE = (
    "AGENTS.md", "README.md", "LICENSE", *DOCS,
    "scripts/install.py", "scripts/claude-block.md",
    "skills", "tools",
    "packages/session-ui/package.json", "packages/session-ui/package-lock.json",
    "packages/session-ui/help.md", "packages/session-ui/demo.mjs",  # demo.mjs: session-ui --demo
)
# What the wheel needs, for the lock. click 8.1.8 is the last one for Python 3.9; on Windows it needs colorama.
NEEDS = (
    "click==8.1.8 --hash=sha256:63c132bbbed01578a06712a2d1f497bb62d9c1c0d329b7903a866228027263b2",
    'colorama==0.4.6 ; platform_system == "Windows" --hash=sha256:4f1d9991f5acc0ca119f9d443620b77f9d6b33703e51011c16baf57afb285fc6',
)
DIST = "packages/session-ui/dist"  # built, not tracked
SKIP_PARTS = {"__pycache__", "node_modules", ".pytest_cache"}

# /home/u/ is the stub home in the agent-turn tests, not a person.
PERSONAL = (
    (re.compile(r"/home/(?!u/)[A-Za-z0-9._-]+/"), "home path"),
    (re.compile(r"/Users/[A-Za-z0-9._-]+/"), "home path"),
    (re.compile(r"C:\\\\?Users\\\\?", re.I), "home path"),
    (re.compile(r"[A-Za-z0-9._%+-]+@(?!anthropic\.com)[A-Za-z0-9-]+\.[A-Za-z.]{2,}"), "email address"),
)


def pictures(repo: Path) -> list:
    """The images the packed README and docs show, so they also show from the zip."""
    found = set()
    for rel in ("README.md", *DOCS):
        page = repo / rel
        if page.is_file():
            for target in re.findall(r"!\[[^\]]*\]\(([^)\s:]+\.png)\)", page.read_text(encoding="utf-8")):
                found.add((page.parent / target).resolve().relative_to(repo.resolve()).as_posix())
    return sorted(found)


def files(repo: Path) -> list:
    """Paths (relative to repo) to pack: tracked include paths, then the built dist."""
    out = subprocess.run(["git", "ls-files", "-z", "--", *INCLUDE, *pictures(repo)], cwd=repo,
                         check=True, capture_output=True).stdout.decode("utf-8")
    rels = [r for r in out.split("\0") if r and not SKIP_PARTS & set(Path(r).parts)]
    dist = repo / DIST
    if not (dist / "cli.js").is_file():
        raise SystemExit(f"{DIST}/cli.js is missing: run `npm ci && npm run build` in packages/session-ui first")
    rels += [f.relative_to(repo).as_posix() for f in sorted(dist.rglob("*")) if f.is_file()]
    return sorted(set(rels))


def scan(repo: Path, rels: list, user: str = "") -> list:
    """Findings as 'path:line: what' for personal data in the text files."""
    found = []
    checks = list(PERSONAL)
    if len(user) >= 3:  # a short name like "u" would match everywhere
        checks.append((re.compile(re.escape(user), re.I), "user name"))
    for rel in rels:
        data = (repo / rel).read_bytes()
        if b"\0" in data[:4096]:
            continue  # binary (fonts, images)
        text = data.decode("utf-8", errors="replace")
        for n, line in enumerate(text.splitlines(), 1):
            for pattern, what in checks:
                if pattern.search(line):
                    found.append(f"{rel}:{n}: {what}")
    return found


def build(repo: Path, version: str, out: Path, user: str = "") -> Path:
    rels = files(repo)
    found = scan(repo, rels, user)
    if found:
        raise SystemExit("personal data found, no zip written:\n  " + "\n  ".join(found))
    top = f"{NAME}-{version}"
    out.mkdir(parents=True, exist_ok=True)
    dest = out / f"{top}.zip"
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for rel in rels:
            z.write(repo / rel, f"{top}/{rel}")
    return dest


def wheel(repo: Path, version: str, out: Path) -> Path:
    """A pip-installable wheel with the same files (without pictures) and the `session-workflow` command.

    Written by hand: there is no Python package to compile, so no build tool is needed. It needs click, for its command.
    """
    number = version.removeprefix("v")
    info = f"session_workflow-{number}.dist-info"
    entries = {"session_workflow/__init__.py": b"", "session_workflow/VERSION": number.encode() + b"\n",
               "session_workflow/__main__.py": (repo / "scripts/wheel_main.py").read_bytes()}
    for rel in files(repo):
        if not rel.endswith(".png"):
            entries[f"session_workflow/bundle/{rel}"] = (repo / rel).read_bytes()
    entries[f"{info}/METADATA"] = (f"Metadata-Version: 2.1\nName: session-workflow\nVersion: {number}\n"
                                   "Summary: Agent skills that plan, build and review features with you\n"
                                   "License: MIT\nRequires-Python: >=3.9\nRequires-Dist: click>=8.1\n").encode()
    entries[f"{info}/WHEEL"] = b"Wheel-Version: 1.0\nGenerator: scripts/release.py\nRoot-Is-Purelib: true\nTag: py3-none-any\n"
    entries[f"{info}/entry_points.txt"] = b"[console_scripts]\nsession-workflow = session_workflow.__main__:main\n"
    record = ""
    for name, data in entries.items():
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
        record += f'"{name}",sha256={digest},{len(data)}\n'
    entries[f"{info}/RECORD"] = (record + f"{info}/RECORD,,\n").encode()
    dest = out / f"session_workflow-{number}-py3-none-any.whl"
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in entries.items():
            z.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)  # same input, same hash
    return dest


def lock(whl: Path, url: str) -> Path:
    """requirements.lock: the published wheel and what it needs, pinned by hash."""
    dest = whl.parent / "requirements.lock"
    dest.write_text("# pip install --require-hashes -r requirements.lock\n"
                    + "".join(f"{need}\n" for need in NEEDS) +
                    f"session-workflow @ {url}/{whl.name} --hash=sha256:{hashlib.sha256(whl.read_bytes()).hexdigest()}\n", encoding="utf-8")
    return dest


def git_version(repo: Path) -> str:
    r = subprocess.run(["git", "describe", "--tags", "--always", "--dirty"], cwd=repo,
                       capture_output=True, text=True)
    return r.stdout.strip() or "dev"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--version", help="version in the zip name (default: git describe)")
    ap.add_argument("--out", type=Path, default=REPO / "dist", help="output folder (default: dist/)")
    ap.add_argument("--url", help="where the wheel will be served, for the lock (default: this version's GitHub release)")
    ap.add_argument("--repo", type=Path, default=REPO, help=argparse.SUPPRESS)
    args = ap.parse_args(argv)
    version = args.version or git_version(args.repo)
    if not re.fullmatch(r"[A-Za-z0-9._-]+", version):
        raise SystemExit(f"bad version {version!r}: letters, digits, . _ - only")
    # On a CI runner the user is a word like "runner"; only a local build checks it.
    user = "" if os.environ.get("CI") else getpass.getuser()
    dest = build(args.repo, version, args.out, user)
    print(dest)
    if re.fullmatch(r"v?\d+(\.\d+)*", version):  # pip takes only a real version number, not "v0.7.1-3-gabc"
        whl = wheel(args.repo, version, args.out)
        print(whl, lock(whl, args.url or f"{RELEASES}/{version}"), sep="\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
