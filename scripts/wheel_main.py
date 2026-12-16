"""The `session-workflow` command of the release wheel: unpack the bundle, then run its installer.

The wheel only carries the files. They are unpacked into ~/.session-workflow/app, one fixed folder, so the
dashboard that `install` links there goes on working when the Python environment is removed or replaced.
"""
import json
import subprocess
import sys
from pathlib import Path

import click

HERE = Path(__file__).resolve().parent
LIST = ".bundle-files.json"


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


@click.group(context_settings={"help_option_names": ["-h", "--help"]})
@click.version_option(version(), message="%(version)s")
def main() -> None:
    """Agent skills that plan, build and review features with you."""


@main.command()
@click.option("--targets", "--target", default="claude", show_default=True, metavar="LIST",
              help="Where to install: claude, codex, cursor, copilot, a comma list of them, or all. A skills folder works too.")
@click.option("--dry-run", is_flag=True, help="Show what would change; install nothing.")
@click.option("--dashboard/--no-dashboard", default=None, help="Install the session-ui dashboard, or leave it alone. Asks when neither is given.")
@click.option("--force", is_flag=True, help="Overwrite installed files you edited (they are backed up first).")
@click.pass_context
def install(ctx, targets, dry_run, dashboard, force) -> None:
    """Install, update or reinstall the skills, agent-turn and the dashboard.

    \b
    session-workflow install --targets all
    session-workflow install --targets claude,codex
    """
    args = [f"--targets={targets}"]
    args += ["--dry-run"] * dry_run + ["--force"] * force
    if dashboard is not None:
        args.append("--dashboard" if dashboard else "--no-dashboard")
    app = unpack(Path.home() / ".session-workflow" / "app")
    ctx.exit(subprocess.run([sys.executable, str(app / "scripts" / "install.py"), *args]).returncode)


if __name__ == "__main__":
    main(prog_name="session-workflow")
