"""The `session-workflow` command of the release wheel: unpack the bundle, then run its installer.

The wheel only carries the files. They are unpacked into ~/.session-workflow/app, one fixed folder, so the
dashboard that `install` links there goes on working when the Python environment is removed or replaced.
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIST = ".bundle-files.json"
HELP = """session-workflow %s

  session-workflow install [--dry-run] [--target claude,agents] [--dashboard | --no-dashboard] [--force]
        Install or update the skills, agent-turn and (if you want it) the dashboard.
        --dry-run shows what would change and installs nothing.
  session-workflow install --help    every option
  session-workflow --version
"""


def version() -> str:
    return (HERE / "VERSION").read_text(encoding="utf-8").strip()


def unpack(app: Path) -> Path:
    """Copy the bundle into app. Files an older version put there and this one lacks are removed; nothing else is."""
    bundle = HERE / "bundle"
    rels = sorted(p.relative_to(bundle).as_posix() for p in bundle.rglob("*") if p.is_file() and "__pycache__" not in p.parts)
    listed = app / LIST
    try:
        old = json.loads(listed.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        old = []
    app.mkdir(parents=True, exist_ok=True)
    # Both lists first: an unpack that stops half way still knows every file it may have written.
    listed.write_text(json.dumps(sorted(set(old) | set(rels))), encoding="utf-8")
    for rel in rels:
        data, dest = (bundle / rel).read_bytes(), app / rel
        if not dest.is_file() or dest.read_bytes() != data:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        if data.startswith(b"#!"):
            dest.chmod(0o755)  # pip drops the mode
    for rel in set(old) - set(rels):
        if (app / rel).resolve().is_relative_to(app.resolve()):
            (app / rel).unlink(missing_ok=True)
    listed.write_text(json.dumps(rels), encoding="utf-8")
    return app


def main(argv=None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args[:1] == ["--version"]:
        print(version())
        return 0
    if args[:1] != ["install"]:
        print(HELP % version(), end="")
        return 0 if not args or args[0] in ("-h", "--help") else 2
    app = unpack(Path.home() / ".session-workflow" / "app")
    return subprocess.run([sys.executable, str(app / "scripts" / "install.py"), *args[1:]]).returncode


if __name__ == "__main__":
    sys.exit(main())
