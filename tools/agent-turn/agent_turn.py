#!/usr/bin/env python3
"""agent-turn: the agent says what it is doing; the views show what it said.

Writes `<sessions>/.state/<session>/turn.json` (one file per session, replaced whole on each
write). The Claude Code pane and the dashboard read that file. The top-level
fields are the latest turn written; `turns`, keyed by conversation, keeps the
latest turn of each chat (at most MAX_TURNS), so two chats never overwrite
each other's plan.

    agent_turn.py plan "<item>" ... --step P2/S2 --stage BUILD [--now N] [--done N]
    agent_turn.py plan --advance | --done-all
    agent_turn.py wrap --recap "<one line>" --next "<option>" ... [--tests "<result>"]
    agent_turn.py interrupt
    agent_turn.py show [--conversation <id>]
    agent_turn.py note --json '{"notes": [...], "remove": [...], "brief": "...", "order": [...], "check": "..."}' [--step P5/S1] [--commit <sha>]

Every call takes `--session <name>` and `--conversation <id>`. A call that
writes prints `agent-turn <absolute session path>` first, then the text view
that `show` prints.

`plan` also runs the stage rules (workflow_next.py, same folder) when
`--step`, `--stage`, `--event`, `--open-pair-items` or `--last-in-phase` is
given, and stores the output under `rules`. A rules error is stored, never
raised.

Exit codes: 0 ok; 1 the write failed, or `show` found an unreadable file;
2 bad arguments, or no single session found (the candidates are printed and
nothing is written). A turn.json from a newer version is never replaced: exit 1.

`note` writes `<session>/notes/<step>.json`: the agent's notes on the code it
wrote, in cognitune's Guide shape (design/notes.md). It never touches turn.json.

Standard library only, matching every other tool in this folder.
"""

import argparse
import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    import fcntl  # POSIX: serializes two calls on one turn.json (the app's list copy and a stage call in one message)
except ImportError:  # Windows: no lock; the last write wins as before
    fcntl = None

VERSION = 1
TURN_FILE = "turn.json"
STATE_DIR = ".state"  # <sessions>/.state/: runtime state, gitignored as one folder (design/state.md)
MAX_TURNS = 5
MARKS = {"done": "[x]", "now": "[>]", "todo": "[ ]"}
NOTES_DIR = "notes"
MAX_NOTES = 20  # per step; design/notes.md "Capture"
ANCHOR_MAX = 120  # cognitune's ANCHOR_MAX
# ~/.session-workflow/settings.json (design/state.md "Settings"); the same keys and defaults as
# packages/session-ui/src/shared/settings.ts. Only the keys this tool reads are checked here.
SETTINGS = {"notes.cap": (MAX_NOTES, 1, 200), "notes.required": (True,), "push.guard": (True,), "turn.keep": (MAX_TURNS, 1, 50)}


def setting(key):
    """One setting from the settings file; a missing file, key or bad value gives the default."""
    default = SETTINGS[key][0]
    home = os.environ.get("SESSION_WORKFLOW_HOME") or os.path.join(os.path.expanduser("~"), ".session-workflow")
    try:
        with open(os.path.join(home, "settings.json"), encoding="utf-8") as f:
            v = json.load(f).get(key, default)
    except (OSError, ValueError, AttributeError):
        return default
    if isinstance(default, bool):
        return v if isinstance(v, bool) else default
    lo, hi = SETTINGS[key][1:]
    if isinstance(v, float) and v.is_integer():
        v = int(v)  # JSON 5.0 is 5 in JavaScript; read it the same way here
    return v if isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi else default
WEIGHTS = ("minor", "core", "attention")
# Card kinds (design/cards.md). An old `weight` maps to a kind; a kind maps back to a weight for old readers.
KINDS = ("why", "decision", "core", "risk", "data", "yours", "note")
WEIGHT_KIND = {"core": "core", "attention": "risk", "minor": "note"}
KIND_WEIGHT = {"risk": "attention", "note": "minor"}
SESSION = "session:"  # key prefix for a session-file card in `touched`, apart from repo files
FLAGS = ("behavior", "api", "data", "error", "test", "perf", "security", "todo")


class Stop(Exception):
    """Ends the call with an exit code and a message; nothing was written."""

    def __init__(self, code, message, candidates=()):
        super().__init__(message)
        self.code, self.candidates = code, list(candidates)


# --- finding the session -------------------------------------------------

def session_names(root):
    """Session names under `root`/.claude/sessions (folders with a Plan.md), longest first."""
    base = root / ".claude" / "sessions"
    names = [p.parent.relative_to(base).as_posix() for p in base.rglob("Plan.md")
             if p.parent != base and "archive" not in p.relative_to(base).parts]
    return sorted(names, key=lambda n: (-len(n), n))


def git_info(cwd):
    """(repo root, branch) of the git repo holding `cwd`, read from .git/HEAD; (None, None) outside one."""
    for d in (cwd, *cwd.parents):
        git = d / ".git"
        if not git.exists():
            continue
        try:
            if git.is_file():  # a worktree: "gitdir: <path>"
                git = (d / git.read_text(encoding="utf-8").split(":", 1)[1].strip()).resolve()
            head = (git / "HEAD").read_text(encoding="utf-8").strip()
        except (OSError, IndexError):
            return d, None
        return d, head[len("ref: refs/heads/"):] if head.startswith("ref: refs/heads/") else None
    return None, None


def on_branch(plan_md, branch):
    """True when Plan.md's **Repos:** line says `(branch <branch>)`. Same rule as core.ts onBranch."""
    try:
        m = re.search(r"^\*\*Repos?:\*\*(.*)$", plan_md.read_text(encoding="utf-8"), re.M)
    except (OSError, UnicodeDecodeError):
        return False
    return bool(m and re.search(r"\bbranch\s+`?" + re.escape(branch) + r"`?(?=[\s,;)]|$)", m.group(1)))


def names_repo(plan_md, rel):
    """True when Plan.md's **Repos:** / **Repo:** header names `rel` as a whole path.

    The header is the line itself, or the `- ` bullets under a bare `**Repos:**`,
    up to a blank line or the next `**Key:**` line.
    """
    whole = re.compile(r"(?<![\w./-])" + re.escape(rel) + r"(?![\w/-])")
    try:
        lines = plan_md.read_text(encoding="utf-8").splitlines()
    except OSError:
        return False
    in_bullets = False
    for line in lines:
        header = re.match(r"\*\*Repos?:\*\*(.*)", line)
        if header:
            in_bullets = not header.group(1).strip()
        elif not (in_bullets and line.lstrip().startswith("- ")):
            in_bullets = False
            continue
        if whole.search(line):
            return True
    return False


def resolve(cwd, pick=None, home=None):
    """(sessions folder, session name), by the rules in AGENTS.md "Resolving the session".

    Raises Stop(2) with the candidates when there is no session or more than one; never guesses.
    """
    home = home or Path.home()
    roots = []
    for d in (cwd, *cwd.parents):
        if d == home or d == Path(d.anchor):  # stop before $HOME and /
            break
        if (d / ".claude" / "sessions").is_dir():
            roots.append(d)
    if pick:
        pick = pick.strip("/")
        for root in roots:
            if pick in session_names(root):
                return root / ".claude" / "sessions", pick
        # Opened from a workspace above the repo that holds the session (repos/ -> experiments/x/.claude/sessions).
        below = sorted({m.parent for depth in ("*", "*/*", "*/*/*")
                        for m in cwd.glob(f"{depth}/.claude/sessions/{pick}/Plan.md")})
        if len(below) == 1:
            return below[0].parents[len(pick.split("/")) - 1], pick
        raise Stop(2, f"no session named {pick!r}", [n for r in roots for n in session_names(r)])
    if not roots:
        raise Stop(2, "no .claude/sessions in this folder or above")

    root, names = roots[0], session_names(roots[0])
    repo, branch = git_info(cwd)
    if repo == root:  # a git repo with its own sessions: the branch names the session
        if branch in names:
            return root / ".claude" / "sessions", branch
        # A session named after its feature on a shared branch: `**Repos:** . (branch main)`.
        on = [n for n in names if branch and on_branch(root / ".claude" / "sessions" / n / "Plan.md", branch)]
        if len(on) == 1:
            return root / ".claude" / "sessions", on[0]
        raise Stop(2, f"no session folder for branch {branch!r}" if branch
                   else "detached HEAD: no branch to name the session", names)

    # A multi-repo workspace: sessions whose Plan.md names this repo, plus one named after the branch.
    found = []
    if repo and root in repo.parents:
        rel = repo.relative_to(root).as_posix()
        found = [n for n in names if names_repo(root / ".claude" / "sessions" / n / "Plan.md", rel)]
        if branch in names and branch not in found:
            found.append(branch)
    if len(found) == 1:
        return root / ".claude" / "sessions", found[0]
    # Repos below with their own sessions are reachable by name (the pick branch above), so list them too.
    below = sorted({m.parent.name for depth in ("*", "*/*", "*/*/*")
                    for m in cwd.glob(f"{depth}/.claude/sessions/*/Plan.md")
                    if "worktrees" not in m.parts} - set(names))
    raise Stop(2, "several sessions match" if found else "no session matches this folder", found or names + below)


# --- the stage rules ------------------------------------------------------

def plan_md_facts(plan_md, step):
    """What the rules need from Plan.md: the mode (or old pace) and the step's type."""
    try:
        text = plan_md.read_text(encoding="utf-8")
    except OSError:
        text = ""
    facts = {}
    for key in ("mode", "pace"):  # mode wins; workflow_next still reads the old pace
        m = re.search(rf"^\*\*{key.capitalize()}:\*\*\s*(\w+)", text, re.M)
        if m:
            facts[key] = m.group(1).lower()
            break
    m = re.fullmatch(r"P(\w+)/S(\w+)", step or "", re.I)
    if m:
        phase = re.search(rf"^## Phase {m.group(1)}\b(.*?)(?=^## |\Z)", text, re.M | re.S | re.I)
        line = phase and re.search(rf"^.*?\bStep\s+{m.group(2)}\b(.*)$", phase.group(1), re.M | re.I)
        # plan.js: an optional `(repo)` then the tag; learn, ship and build+hole are all build to the rules.
        kind = line and re.search(r"\[\s*(build\s*\+\s*hole|build|quick|spike|learn|ship)\s*\]", line.group(1), re.I)
        if kind:
            t = re.sub(r"\s+", "", kind.group(1)).lower()
            facts["type"] = t if t in ("quick", "spike") else "build"
    return facts


def step_type(session_dir, step, args):
    """The step's type: --type, else Plan.md's `Step N [type]`, else build."""
    return args.type or plan_md_facts(session_dir / "Plan.md", step).get("type") or "build"


# Staged files that need no note: lockfiles, built output, and the session's own files.
NO_NOTE = re.compile(r"(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|uv\.lock|poetry\.lock|Cargo\.lock|[^/]*\.min\.(js|css))$"
                     r"|(^|/)(dist|build|node_modules|vendor)/|(^|/)\.claude/")
MIN_NOTE_LINES = 5  # a staged file with fewer changed lines needs no note


def unnoted_staged(numstat, noted):
    """Files of `git diff --cached --numstat -z` output with 5+ changed lines that need a note and have none."""
    noted = {f.removeprefix("./") for f in noted}
    out = []
    for row in numstat.split("\0"):
        added, deleted, name = (row.split("\t", 2) + ["", ""])[:3]
        size = (int(added) if added.isdigit() else 0) + (int(deleted) if deleted.isdigit() else 0)
        if name and size >= MIN_NOTE_LINES and not NO_NOTE.search(name) and name.removeprefix("./") not in noted:
            out.append(name)
    return out


def notes_missing(session_dir, step, cwd):
    """(what the step's notes lack for the staged batch, waived?) for the batch_ready rule."""
    data = load_notes(notes_path(session_dir, step), step)
    repo = workspace_of(session_dir) / data["repo"] if data["repo"] else (git_info(cwd)[0] or cwd)
    # -z: raw paths (no quoting); --no-renames: one path per row; d: a deleted file cannot carry a note.
    r = subprocess.run(["git", "-C", str(repo), "diff", "--cached", "--numstat", "-z", "--no-renames", "--diff-filter=d"],
                       capture_output=True, text=True, timeout=5)
    noted = {n["file"] for n in data["notes"] if n.get("in") != "session"}
    # No repo, or git failed: say so, never pass silently (a workspace cwd is not a repo).
    missing = (unnoted_staged(r.stdout, noted) if r.returncode == 0
               else [f"staged files (no git repo at {repo}; leave a note on a file first)"])
    if not data["brief"]:
        missing.append("brief")
    if not data["order"]:
        missing.append("order")
    return missing, bool(data.get("waived"))


# Stages that need the reported step to be Plan.md's [~] step (session-core: [~] from SPEC through REVIEW for a
# build step, during BUILD for quick and spike). CLOSE is left out: session-plan may already have set [x].
NOT_IN_FOCUS_STAGES = ("SPEC", "BUILD", "REVIEW", "DEBUG")
# Planning between steps: no step, no stage rules, no skill warning (session-plan owns it).
PLAN_STAGE = "PLAN"
# The notes id of cards left while no step is in focus (plan cards for new phases): notes/PLAN.json.
PLAN_NOTES = "PLAN"


def not_in_focus(session_dir, step, stage):
    """The refusal when `step` is reported at an in-focus stage but is not Plan.md's [~] step, else None."""
    if not step or (stage or "").upper() not in NOT_IN_FOCUS_STAGES:
        return None
    # Only a P<phase>/S<step> id can be matched with focus_step; an old phase-less plan is not checked.
    if not re.fullmatch(r"P\w+/S\w+", step, re.I):
        return None
    focus = focus_step(session_dir)
    if focus == step.upper() or step_closed(session_dir, step):
        return None
    where = f"the step in focus is {focus}" if focus else "no step is in focus"
    return {"ok": False, "stage": stage.upper(), "required_now": [],
            "message": f"{step.upper()} is not the [~] step in Plan.md ({where}). session-plan marks it [~] first "
                       "(\"Marking a step in focus\"), then report it again.",
            "valid_next_events": [], "error": "not_in_focus"}


def step_closed(session_dir, step):
    """True when `step` is [x] or [-] in Plan.md or PlanDone.md: a late report from a step that already closed."""
    m = re.fullmatch(r"P(\w+)/S(\w+)", step, re.I)
    if not m:
        return False
    for name in ("Plan.md", "PlanDone.md"):
        try:
            text = (session_dir / name).read_text(encoding="utf-8")
        except OSError:
            continue
        for ph in re.finditer(rf"^## Phase {re.escape(m.group(1))}\b(.*?)(?=^## |\Z)", text, re.M | re.S | re.I):
            if re.search(rf"^\s*- \[[x-]\] Step\s+{re.escape(m.group(2))}\b", ph.group(1), re.M | re.I):
                return True
    return False


GUIDE_SKILL_DIRS = ("~/.claude/skills/cognitune-guide", "~/.agents/skills/cognitune-guide")


def guides_state(plan_md):
    """(on, skill_found): Plan.md says **Guides:** cognitune; the cognitune-guide skill is installed.

    Read on every call, never stored: the skill may come and go between machines and days.
    """
    try:
        text = plan_md.read_text(encoding="utf-8")
    except OSError:
        text = ""
    on = bool(re.search(r"^\*\*Guides:\*\*\s*cognitune\b", text, re.M | re.I))
    found = any(Path(os.path.expanduser(d), "SKILL.md").is_file() for d in GUIDE_SKILL_DIRS)
    return on, found


COGNITUNE_URL = "https://github.com/k-pulkit/cognitune"
NUDGES = {
    "skill": ("Guides are on, but cognitune's guide skill is not installed here. Tell the user once: cognitune is a free "
              "app on their own computer that shows your notes inside the code. Start it with `npx cognitune <repo>`, then "
              "turn on the guide skill at http://127.0.0.1:4711/settings#skills (about: " + COGNITUNE_URL + "). "
              "An option for the user: go on without guides."),
    "app": ("Guides are on, but cognitune is not running. Tell the user once: start it from VS Code, or run "
            "`npx cognitune <repo>`. An option for the user: skip the guide for this step."),
    "old": ("Guides are on, but cognitune's guide skill is out of date and may not work. Tell the user once: update it in "
            "cognitune under Settings > Agent skills (/settings#skills). An option for the user: go on without guides."),
}
NUDGE_END_PAIR = (" Do not wait for an answer. Without a guide, explain the code in chat before the user designs a (pair) task "
                  "(topic pair-design); at REVIEW the summary is enough.")
NUDGE_END = " Do not wait for an answer: without a guide, the report is enough."


def _version(text):
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(map(int, m.groups())) if m else None


def guide_problem():
    """What stops a cognitune guide now: "skill", "old", "app", or None. Any doubt gives None."""
    text = next((Path(p).read_text(encoding="utf-8") for p in
                 (os.path.join(os.path.expanduser(d), "SKILL.md") for d in GUIDE_SKILL_DIRS) if os.path.isfile(p)), None)
    if text is None:
        return "skill"
    m = re.search(r'^\s*"?([^"\n]*cognitune)"?\s+guide import', text, re.M)
    if not m:
        return None
    command = m.group(1).strip()
    if "/" in command and not os.path.exists(command):
        return "old"  # the skill names a copy of cognitune that is gone
    try:
        up = subprocess.run([command, "status"], capture_output=True, text=True, timeout=5)
        if up.returncode != 0:
            return "app"
        skill = _version((re.search(r"cognitune-skill-version:\s*(\S+)", text) or [None, ""])[1])
        app = _version(subprocess.run([command, "--version"], capture_output=True, text=True, timeout=5).stdout)
    except (OSError, subprocess.SubprocessError):
        return None
    return "old" if skill and app and skill[:2] < app[:2] else None


# --- topics: the instructions update_plan hands out ------------------------

TOPICS_DIR = Path(__file__).resolve().parent / "topics"
STAGE_TOPICS = {"SPEC": "spec", "BUILD": "build", "REVIEW": "review", "CLOSE": "close"}


def topic_names():
    return sorted(p.stem for p in TOPICS_DIR.glob("*.md"))


def topic_text(name):
    """A topic's text; an unknown name gives the list."""
    name = re.sub(r"[^a-z-]", "", (name or "").strip().lower())
    path = TOPICS_DIR / f"{name}.md"
    if name and path.is_file():
        return path.read_text(encoding="utf-8").replace("<agent-turn>", str(TOPICS_DIR.parent)).strip()
    return f"no topic {name!r}. Topics: {', '.join(topic_names()) or 'none installed'}"


def stage_topic(kind, stage, mode):
    """The topic for a stage; mode pair has its own for SPEC, BUILD and REVIEW."""
    if stage == PLAN_STAGE:
        return "plan"
    if stage == "CLOSE":
        return "close"
    if kind != "build":
        return "quick" if stage == "BUILD" else None
    name = STAGE_TOPICS.get(stage)
    return f"pair-{name}" if name and mode == "pair" else name


def step_repo(session_dir, step, cwd):
    """The repo the step works in: its `Repo:` line, the plan's first repo, else the one at `cwd`."""
    import hook
    workspace = workspace_of(session_dir)
    for rel in (hook.step_status(session_dir, step)[1], hook.plan_repo(session_dir / "Plan.md")):
        if rel and (workspace / rel).is_dir() and git_info(workspace / rel)[0]:
            return workspace / rel
    return git_info(cwd)[0] or cwd


def git_out(repo, *args):
    r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, timeout=5)
    return r.stdout.strip() if r.returncode == 0 else ""


def mark_base(session_dir, step, cwd):
    """At "go": the commit the step starts from, so its own commits are known later."""
    path = notes_path(session_dir, step)
    data = load_notes(path, step)
    repo = step_repo(session_dir, step, cwd)
    head = git_out(repo, "rev-parse", "--short", "HEAD")
    if not head or data.get("base"):
        return
    data["base"] = head
    if not data["repo"]:
        try:
            data["repo"] = repo.resolve().relative_to(workspace_of(session_dir).resolve()).as_posix()
        except ValueError:
            return  # a repo outside the workspace: its commits cannot be found later
    write_json(path, data)


def stamp_step(session_dir, step):
    """Adds every commit since the step's base to its notes file. Returns the base, or None when none was marked."""
    path = notes_path(session_dir, step)
    if not path.exists():
        return None
    data = load_notes(path, step)
    if not data.get("base") or not data["repo"]:
        return None
    new = [s for s in git_out(workspace_of(session_dir) / data["repo"], "rev-list", "--reverse", "--abbrev-commit",
                              f"{data['base']}..HEAD").split() if s not in data["commits"]]
    for sha in new:
        add_commit(data, sha)
    if new:
        write_json(path, data)
    return data["base"]


def run_rules(session_dir, step, stage, args, cwd=None):
    """The workflow_next.py output for this step and stage. An error is returned, not raised."""
    refused = not_in_focus(session_dir, step, stage)
    if refused:
        return refused
    data = {**plan_md_facts(session_dir / "Plan.md", step), "type": step_type(session_dir, step, args),
            "stage": stage}
    if args.event:
        data["event"] = args.event
    import workflow_next
    if args.open_pair_items is not None:
        data["open_pair_items"] = args.open_pair_items
    elif step:  # skills pass no count; read it from Implementation.md's ### Code section
        try:
            n = workflow_next._open_pair_items(session_dir, step)
            if n is not None:
                data["open_pair_items"] = n
        except Exception:  # noqa: BLE001 - a read failure must never stop the work
            pass
    if stage == "SPEC" and step:
        try:
            data["spec_written"] = workflow_next._spec_written(session_dir, step)
        except Exception:  # noqa: BLE001
            pass
    if step:
        try:
            data.update(workflow_next.step_facts(session_dir, step, stage) if data["type"] == "build"
                        else {"open_tasks": workflow_next.open_tasks(session_dir, step)})
        except Exception:  # noqa: BLE001
            pass
    if args.last_in_phase:
        data["last_in_phase"] = True
    elif step:
        try:
            data["last_in_phase"] = workflow_next._last_in_phase(session_dir, step)
        except Exception:  # noqa: BLE001
            pass
    if getattr(args, "more_batches", False):
        data["more_batches"] = True
    if args.event == "batch_ready" and stage == "REVIEW" and step and setting("notes.required"):
        try:
            data["notes_missing"], data["notes_waived"] = notes_missing(session_dir, step, cwd)
        except Exception:  # noqa: BLE001 - a notes check failure must never stop the work
            pass
    guide_note = ""
    if args.event == "batch_ready" and stage == "REVIEW" and step and guides_state(session_dir / "Plan.md")[0]:
        given = (getattr(args, "guide", None) or "").strip()
        problem = None if given else guide_problem()
        # No working cognitune: no guide is required, and the nudge (once per chat) says how to get one.
        data["guide_missing"] = not given and problem is None
        if problem:
            guide_note = "No guide required: cognitune cannot take one now. "
    try:
        out = workflow_next.step(data)
        if guide_note and out.get("ok"):
            out["message"] = guide_note + out.get("message", "")
        return out
    except Exception as e:  # a rules failure must never stop the agent's work
        return {"ok": False, "stage": stage, "required_now": [], "message": f"rules failed: {e}",
                "valid_next_events": [], "error": "rules_failed"}


# --- state ----------------------------------------------------------------

def now_utc():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def well_formed(state):
    """True when `state` has the shape this command writes."""
    plan = state.get("plan")
    return (isinstance(plan, list)
            and all(isinstance(item, dict) and isinstance(item.get("text"), str) and item.get("state") in MARKS
                    for item in plan)
            and all(state.get(key) is None or isinstance(state[key], dict) for key in ("rules", "wrap"))
            and all(state.get(key) is None or isinstance(state[key], str) for key in ("step", "stage")))


def load(path):
    """The state in turn.json; None when it is missing or unreadable (bad JSON or a bad shape).

    Raises Stop(1) for a newer version: a newer command wrote it, so this one must not replace it.
    """
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(state, dict):
        return None
    version = state.get("version")
    if isinstance(version, int) and not isinstance(version, bool) and version > VERSION:
        raise Stop(1, f"{path} has version {version}, newer than this command (version {VERSION}); "
                      "nothing was written. Update agent-turn (scripts/install.py).")
    if version != VERSION or not well_formed(state):
        return None
    turns = state.pop("turns", None)
    turns = {conv: {**new_state(None, conv), **turn, "version": VERSION}
             for conv, turn in (turns.items() if isinstance(turns, dict) else ())
             if isinstance(turn, dict) and well_formed(turn) and turn.get("conversation") == conv}
    top = {**new_state(None, None), **state}
    if isinstance(top.get("conversation"), str):
        turns.setdefault(top["conversation"], top)  # a file from before `turns` existed
    return {**top, "turns": turns}


def new_state(session, conversation):
    return {"version": VERSION, "at": "", "conversation": conversation, "session": session,
            "step": None, "stage": None, "rules": None, "plan": [], "wrap": None, "interrupted": False}


def turn_paths(sessions_dir, name):
    """(where turn.json is written, the old place still read when the new one is missing)."""
    return sessions_dir / STATE_DIR / name / TURN_FILE, sessions_dir / name / TURN_FILE


def ignore_in_git(sessions_dir):
    """In a git repo, list `.state/` in the sessions folder's .gitignore (runtime state is never committed)."""
    if git_info(sessions_dir)[0] is None:
        return
    path = sessions_dir / ".gitignore"
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    entry = STATE_DIR + "/"
    if entry not in text.split():
        path.write_text(text + ("" if not text or text.endswith("\n") else "\n") + entry + "\n",
                        encoding="utf-8")


def with_turn(turns, state):
    """The file content: `state` on top and as its conversation's entry; the oldest past MAX_TURNS drop out."""
    turns = {**turns, state["conversation"]: state}
    # The conversation being written always stays, even when several share its `at` second.
    keep = sorted(turns, key=lambda conv: (conv == state["conversation"], turns[conv].get("at") or ""),
                  reverse=True)[:setting("turn.keep")]
    return {**state, "turns": {conv: turns[conv] for conv in keep}}


def save(sessions_dir, path, state):
    """Replace turn.json whole: write a temp file, then rename, so a reader never sees half a file."""
    if not path.exists():
        try:
            ignore_in_git(sessions_dir)
        except OSError:
            pass  # the ignore entry is a convenience; the state still gets written
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".turn-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, indent=1)
            f.write("\n")
        umask = os.umask(0)
        os.umask(umask)
        os.chmod(tmp, 0o666 & ~umask)  # mkstemp makes it 0600; other tools and users read this file
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def next_open_step(session_dir):
    """The first `[ ]` step of Plan.md as P<phase>/S<step>, or None."""
    phase = None
    try:
        lines = (session_dir / "Plan.md").read_text(encoding="utf-8").splitlines()
    except (OSError, TypeError):
        return None
    for line in lines:
        m = re.match(r"##\s+Phase\s+(\w+)", line)
        if m:
            phase = m.group(1)
        m = re.match(r"\s*- \[ \] Step\s+(\w+)", line)
        if m and phase:
            return f"P{phase}/S{m.group(1)}".upper()
    return None


def task_place(session_dir, step):
    """"task 1.2, 1 of 3 done" for a step with numbered tasks, else ""."""
    try:
        import workflow_next
        block, number = workflow_next._phase_block(session_dir, step)
        left = workflow_next.open_tasks(session_dir, step)
        done = len(re.findall(rf"^\s+[-*+]\s+\[[xX]\]\s+(?:\*\*)?{re.escape(number)}\.\d+\b", block, re.M | re.I))
    except Exception:  # noqa: BLE001 - a nicety of the answer, never a reason to fail
        return ""
    total = len(left) + done
    if not total:
        return ""
    return f"task {left[0]}, {done} of {total} done" if left else f"all {total} tasks done"


def where(state, session_dir=None):
    """The step and stage, or with no step in focus what to do instead (never "? ?")."""
    if state.get("step"):
        tasks = task_place(session_dir, state["step"]) if session_dir else ""
        return f"{state['step']} {state.get('stage') or '?'}" + (f" ({tasks})" if tasks else "")
    if state.get("stage") == PLAN_STAGE:
        return PLAN_STAGE  # planning: no step yet, by design
    nxt = next_open_step(session_dir) if session_dir else None
    return f"pick a step ({nxt} next)" if nxt else "no open step"


def answer(state, session_dir=None):
    """update_plan's answer: one line. The list, the recap and Next are not repeated (show and --list have them)."""
    rules = state.get("rules")
    if rules and not rules.get("ok"):
        need = f" Required: {', '.join(rules['required_now'])}." if rules.get("required_now") else ""
        return f"NOT OK ({rules.get('error')}): {rules.get('message')}{need}"
    out = f"ok · {where(state, session_dir)}"
    if state.get("stage") == PLAN_STAGE and session_dir:
        try:
            planned = re.search(r"^- \[.\] ", (session_dir / "Plan.md").read_text(encoding="utf-8"), re.M)
        except (OSError, UnicodeDecodeError):
            planned = None
        out += (" · required now: the user's approval of each change" if planned else
                " · required now: the user's split (unless given), drafts/Plan.draft.md, the user's approval")
    if rules:
        out += (f" · required now: {', '.join(rules.get('required_now') or []) or '-'}"
                f" · next: {', '.join(rules.get('valid_next_events') or []) or '-'}")
    return out


def told(state, key):
    """True when this chat already got `key` (a topic or a nudge); marks it as given."""
    seen = state.get("told") if isinstance(state.get("told"), list) else []
    state["told"] = seen if key in seen else [*seen, key]
    return key in seen


def extras(args, state, session_dir):
    """What follows the one-line answer: the stage's instructions and the cognitune nudge, each once per chat."""
    out = []
    rules = state.get("rules") or {}
    if getattr(args, "again", False):  # the chat was summarised: what it was given is gone
        state["told"] = [k for k in state.get("told") or [] if not str(k).startswith("topic:")]
    if args.topic:  # asked for by name: given even when the rules refuse the rest
        out.append(topic_text(args.topic))
        told(state, f"topic:{args.topic.strip().lower()}")
    if rules.get("error") in ("not_in_focus", "bad_type", "bad_stage", "rules_failed"):
        return out
    step, stage = state.get("step"), state.get("stage")
    if not (args.step or args.stage or args.event):
        return out
    if rules.get("ok") and rules.get("message"):
        out.insert(0, rules["message"])
    if rules.get("ok") and step and re.match(r"P\w+/S\w+$", step):
        try:
            import record
            line = record.where(session_dir, step)
            if line:
                out.append(line)
        except Exception:  # noqa: BLE001 - a hint only
            pass
    plan_md = session_dir / "Plan.md"
    facts = plan_md_facts(plan_md, step)
    mode = facts.get("mode") or {"loop": "loop"}.get(facts.get("pace"), "pair")
    kind = step_type(session_dir, step, args) if step else "build"
    name = stage_topic(kind, stage, mode)
    if name and (TOPICS_DIR / f"{name}.md").is_file() and not told(state, f"topic:{name}"):
        out.append(f"How to do this stage ({name}; shown once, help: \"{name}\" shows it again):\n\n{topic_text(name)}")
    designing = any(str(r).startswith("task_design") for r in rules.get("required_now") or [])
    if designing and (TOPICS_DIR / "pair-design.md").is_file() and not told(state, "topic:pair-design"):
        out.append(f"How to do this (pair-design; shown once, help: \"pair-design\" shows it again):\n\n{topic_text('pair-design')}")
    if step and kind == "build" and (stage in ("SPEC", "REVIEW") or designing) and args.guide is None and guides_state(plan_md)[0]:
        problem = guide_problem()
        if problem and not told(state, f"nudge:{problem}"):
            out.append("cognitune: " + NUDGES[problem] + (NUDGE_END_PAIR if mode == "pair" else NUDGE_END))
    return out


def lumped(state, session_dir, step, event):
    """Mode batch: one refusal per step when more tasks are ticked than the step has commits: each task gets its own."""
    if event not in ("task_done", "done"):
        return None
    try:
        import workflow_next
        done = workflow_next.done_tasks(session_dir, step)
        path = notes_path(session_dir, step)
        data = load_notes(path, step) if path.exists() else {}
        if not data.get("base") or not data["repo"]:
            return None
        count = int(git_out(workspace_of(session_dir) / data["repo"], "rev-list", "--count", f"{data['base']}..HEAD") or 0)
    except Exception:  # noqa: BLE001 - not known: never held
        return None
    if count >= len(done) or told(state, f"commits:{step}"):
        return None
    return {"ok": False, "stage": "BUILD", "required_now": ["a commit per task"], "error": "not_committed",
            "message": f"{len(done)} task{'' if len(done) == 1 else 's'} of {step} ticked, {count} commit{'' if count == 1 else 's'} since its go. "
                       "Each task gets its own commit with its tests, so the user can read one alone. Commit what is open task by task "
                       "and go on that way. The code of two tasks cannot be told apart: call again (asked only once) and say so in the report.",
            "valid_next_events": ["task_done", "done"]}


def jumped(state, step, stage, event, mode):
    """The refusal when a build step in batch or loop would close before its review, else None.

    Only this chat's own last report is compared: a new chat that resumes a step is trusted.
    """
    if mode == "pair" or state.get("step") != step or state.get("stage") not in NOT_IN_FOCUS_STAGES:
        return None
    asked = state.get("shown") == step
    if stage == "CLOSE" or (mode == "batch" and stage == "REVIEW" and event in ("approved", "commit") and not asked):
        return {"ok": False, "stage": state["stage"], "required_now": ["report"], "error": "not_reviewed",
                "message": f"{step} was not reviewed yet (it is at {state['stage']}). Finish BUILD with event=done, then "
                           "stage=REVIEW, event=batch_ready with the report" +
                           ("; the user approves it." if mode == "batch" else "."),
                "valid_next_events": ["done"] if state["stage"] != "REVIEW" else ["batch_ready"]}
    return None


def view(state, session_dir=None):
    """The text view of a state, as `show` prints it."""
    head = f"[{state.get('session')}] {where(state, session_dir)}"
    lines = [f"{head} · {state.get('at')} · conversation {state.get('conversation')}"]
    lines += [f"  {MARKS.get(item.get('state'), '[ ]')} {item.get('text')}" for item in state.get("plan") or []]
    rules = state.get("rules")
    if rules and rules.get("ok"):
        lines.append(f"rules: required now: {', '.join(rules.get('required_now') or []) or '-'}"
                     f" | next events: {', '.join(rules.get('valid_next_events') or []) or '-'}")
    elif rules:
        need = f" Required: {', '.join(rules['required_now'])}." if rules.get("required_now") else ""
        lines.append(f"rules: NOT OK ({rules.get('error')}): {rules.get('message')}{need}")
    wrap = state.get("wrap")
    if wrap:
        lines.append(f"recap: {wrap.get('recap')}")
        if wrap.get("tests"):
            lines.append(f"tests: {wrap['tests']}")
        lines.append("Next: " + " | ".join(wrap.get("next") or []))
    if state.get("interrupted"):
        lines.append("INTERRUPTED")
    return "\n".join(lines)


# --- subcommands ----------------------------------------------------------

class TurnLock:
    """An exclusive lock beside turn.json, held from its read to its write."""

    def __init__(self, path):
        self.path, self.fh = Path(str(path) + ".lock"), None

    def __enter__(self):
        if fcntl is not None:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                self.fh = open(self.path, "a")
                fcntl.flock(self.fh, fcntl.LOCK_EX)
            except OSError:
                self.fh = None  # an unwritable folder: go on unlocked; the write reports its own error
        return self

    def __exit__(self, *exc):
        if self.fh is not None:
            self.fh.close()  # closing releases the lock
        return False


def mark(plan, now, done):
    """Apply --now N (earlier items done, later ones todo unless done) and --done N, 1-based."""
    for n in [now, *done]:
        if n is not None and not 1 <= n <= len(plan):
            raise Stop(2, f"item {n} does not exist; the plan has {len(plan)} item(s)")
    if now is not None:
        for i, item in enumerate(plan, 1):
            item["state"] = "done" if i < now else "now" if i == now else \
                "done" if item["state"] == "done" else "todo"
    for n in done:
        plan[n - 1]["state"] = "done"


MARKS_IN = {"x": "done", ">": "now", ".": "todo"}


def set_marks(plan, marks):
    """--marks: one character per item, x done, > in progress, . to do (the Claude app's list, exactly)."""
    if len(marks) != len(plan) or any(c not in MARKS_IN for c in marks):
        raise Stop(2, f"--marks needs one mark per item (x done, > now, . to do): {len(plan)} item(s), got {marks!r}")
    for item, c in zip(plan, marks):
        item["state"] = MARKS_IN[c]


def start(plan, n):
    """--start N: item N is the current one; an earlier current item goes back to to-do; nothing else changes."""
    if not 1 <= n <= len(plan):
        raise Stop(2, f"item {n} does not exist; the plan has {len(plan)} item(s)")
    for i, item in enumerate(plan, 1):
        if i == n:
            item["state"] = "now"
        elif item["state"] == "now":
            item["state"] = "todo"


def advance(plan):
    """Tick the current item and start the next one."""
    states = [item["state"] for item in plan]
    if "now" in states:
        plan[states.index("now")]["state"] = "done"
        states[states.index("now")] = "done"
    if "todo" in states:
        plan[states.index("todo")]["state"] = "now"


def do_plan(args, state, mine, session_dir, cwd=None):
    done = args.done or []
    if args.items:
        if args.advance or args.done_all:
            raise Stop(2, "give a new item list, or --advance / --done-all, not both")
        state.update(plan=[{"text": t, "state": "todo"} for t in args.items], wrap=None, interrupted=False)
        if args.marks is not None:
            set_marks(state["plan"], args.marks)
            mark(state["plan"], None, done)
        else:
            mark(state["plan"], 1 if args.now is None else args.now, done)
    elif args.marks is not None:
        raise Stop(2, "--marks goes with a new item list")
    else:
        changes = args.advance or args.done_all or done or args.now is not None or args.start is not None
        says_stage = args.step or args.stage or args.event  # a stage-only call (the Claude app keeps the list)
        if (changes or not (says_stage or args.topic)) and not (mine and state["plan"]):
            raise Stop(2, "no plan from this conversation; give the full item list")
        if args.advance:
            advance(state["plan"])
        if args.done_all:
            mark(state["plan"], None, range(1, len(state["plan"]) + 1))
        mark(state["plan"], args.now, done)
        if args.start is not None:
            start(state["plan"], args.start)

    if args.step:
        # "p2/s3" or "P2/S3 build" names the same step as Plan.md's "P2/S3".
        args.step = (args.step.split() or [""])[0].upper() or None
    rules_asked = (args.step or args.stage or args.event or args.type
                   or args.open_pair_items is not None or args.last_in_phase or getattr(args, "more_batches", False))
    if (args.stage or "").upper() == PLAN_STAGE:
        # Planning has no step and no stage rules; an event there is a mistake, refused with the turn unchanged.
        if args.event:
            state["rules"] = {"ok": False, "stage": PLAN_STAGE, "required_now": [], "error": "bad_event",
                              "message": f"event {args.event!r} does not fit stage PLAN (planning has no events).",
                              "valid_next_events": []}
        else:
            state.update(step=None, stage=PLAN_STAGE, rules=None)
        return
    step = args.step or state["step"]
    if args.step and args.step != state["step"] and not args.stage:
        # A new step never inherits the old step's stage: it starts at its type's first stage.
        stage = "SPEC" if step_type(session_dir, args.step, args) == "build" else "BUILD"
    else:
        stage = (args.stage or state["stage"] or "").upper() or None
    old = state.get("rules") or {}
    if not rules_asked and stage == "SPEC" and step and old.get("ok"):
        rules_asked = True  # the files it asked for may be there by now
    if not (rules_asked and stage):
        state.update(step=step, stage=stage)
        return
    facts = plan_md_facts(session_dir / "Plan.md", step)
    mode = facts.get("mode") or {"loop": "loop"}.get(facts.get("pace"), "pair")
    if args.event == "go" and stage == "BUILD" and mode != "pair" and step and step_type(session_dir, step, args) == "build":
        stage = "SPEC"  # "go" ends SPEC; the stage named is the one it leads to
    early = jumped(state, step, stage, args.event, mode) if step and step_type(session_dir, step, args) == "build" else None
    if not early and step and stage == "BUILD" and mode == "batch" and not not_in_focus(session_dir, step, stage):
        early = lumped(state, session_dir, step, args.event)
    kind = step_type(session_dir, step, args) if step else None
    before = None if early or kind != "build" or not_in_focus(session_dir, step, stage) else record_before(session_dir, step, args.event, mode)
    state["rules"] = early or run_rules(session_dir, step, stage, args, cwd)
    if before is not None:
        record_after(session_dir, step, args, mode, state["rules"], before, cwd)
    if state["rules"].get("ok") and step and mode != "pair":
        try:  # which commits are the step's: a convenience for the review and the dashboard
            if args.event in (None, "go") and state["rules"].get("stage") == "BUILD":  # at "go", or the first report from BUILD; kept once set
                mark_base(session_dir, step, cwd)
            if args.event in ("task_done", "done", "batch_ready", "approved", "commit"):
                base = stamp_step(session_dir, step)
                if base and state["rules"].get("stage") == "REVIEW":
                    state["rules"]["message"] += f" The step's commits: {base}..HEAD."
        except Exception:  # noqa: BLE001
            pass
    if state["rules"].get("ok") and step:
        now = state["rules"].get("stage")
        if state["rules"].get("required_now") == ["user_review"]:
            state["shown"] = step  # the user has the report: a later report without an event does not undo that
        elif now != "REVIEW":
            state.pop("shown", None)
        elif not args.event and state.get("shown") == step:
            state["rules"].update(required_now=["user_review"], valid_next_events=["approved", "batch_ready"],
                                  message="The user has the report. Make the changes they ask for as new commits, then "
                                          "event=batch_ready again; when they approve, event=approved.")
    if state["rules"].get("ok"):
        # Step and stage are stored only once the rules accept them: a refused call keeps the last good
        # ones, so the banner never shows a stage the step is not in. An event can move it on (SPEC + go -> BUILD).
        state.update(step=step, stage=state["rules"].get("stage") or stage)


# --- the record: files the tool writes from the agent's reports -------------

def record_before(session_dir, step, event, mode):
    """Ticks before the rules run, which count open tasks: "task_done" the task in progress, "done" every open one
    (pair, loop; batch ticks one per task_done). Returns (Plan.md as it was, ids ticked, hand-back lines)."""
    import record
    plan = session_dir / "Plan.md"
    text = plan.read_text(encoding="utf-8") if plan.exists() else None
    which = "first" if event == "task_done" else "all" if event == "done" and mode != "batch" else None
    if which is None or text is None:
        return text, [], []
    if which == "all" and mode == "pair":
        import workflow_next
        if (workflow_next._open_pair_items(session_dir, step) or 0) > 0:
            return text, [], []  # "done" is refused while pair items are open: tick nothing
    try:
        ids, back = record.tick_tasks(session_dir, step, which)
    except Exception as e:  # noqa: BLE001 - never block the report
        ids, back = [], f"I could not tick the task in Plan.md ({e}). Do it yourself (topic plan-edits)."
    return text, ids, [back] if back else []


def record_after(session_dir, step, args, mode, rules, before, cwd):
    """After the rules: the Status line, the journal line at "done", the close at "closed". Hand-backs join the message."""
    import record
    import workflow_next
    text, ids, backs = before
    event, now = args.event, rules.get("stage")
    if not rules.get("ok"):
        if ids and text is not None:
            (session_dir / "Plan.md").write_text(text, encoding="utf-8")  # the rules refused: undo the ticks
        return
    said = [f"Ticked {', '.join(ids)} in Plan.md."] if ids else []
    try:
        path = notes_path(session_dir, step)
        data = load_notes(path, step)
        status = None
        if event in ("go", "task_done", "move_done", "undo", "cause_found") and now == "BUILD":
            items = workflow_next._open_pair_items(session_dir, step) or 0
            tasks = workflow_next.open_tasks(session_dir, step)
            status = (f"BUILD, {items} pair item{'' if items == 1 else 's'} open" if mode == "pair" and items
                      else f"BUILD, task {tasks[0]}" if tasks else "BUILD")
            if event in ("move_done", "undo") and mode == "pair":
                data["moves"] = max(0, int(data.get("moves") or 0) + (1 if event == "move_done" else -1))
                write_json(path, data)
        elif event == "done" and now == "REVIEW":
            status = "REVIEW"
            summary, tests = (getattr(args, "summary", None) or "").strip(), (getattr(args, "tests", None) or "").strip()
            if summary and tests:
                import hook
                repo = hook.step_status(session_dir, step)[1] or hook.plan_repo(session_dir / "Plan.md")
                how = f"paired ({data.get('moves') or 0} moves)" if mode == "pair" and data.get("moves") else f"mode {mode}"
                back = record.journal_line(session_dir, step, repo, summary, tests, how)
                backs += [back] if back else []
                said += [] if back else ["Journal line written."]
                data.update(tests=tests, summary=summary)
                write_json(path, data)
            else:
                backs.append("No journal line written: pass summary and tests with event done. Write it yourself now (topic close).")
        elif event in ("commit", "approved", "batch_ready") and now == "CLOSE":
            status = "REVIEW, last batch committed" if mode == "pair" else "REVIEW, approved"
        elif event == "closed" and now == "CLOSE":
            repo = step_repo(session_dir, step, cwd)
            head = git_out(repo, "rev-parse", "--short", "HEAD")
            base = data.get("base")
            count = int(git_out(repo, "rev-list", "--count", f"{base}..HEAD") or 0) if base else 0
            commits = (f"{count} commits {base}..{head}" if count > 1 else f"commit {head}") if head else ""
            outcome = ", ".join(x for x in (data.get("tests") or "", commits) if x) or "done"
            final = "REVIEW, last batch committed" if mode == "pair" else "REVIEW, approved"
            back = record.archive(session_dir, step, final)
            backs += [back] if back else []
            moved = record.check_off(session_dir, step, outcome)
            backs += [m for m in moved if m.startswith("I could not")]
            said += (["Design archived to ImplementationDone.md."] if not back else []) + [m for m in moved if not m.startswith("I could not")]
            if not moved or moved[0].startswith("The phase"):
                said.insert(0, f"Step checked off: {outcome}.")
        if status:
            back = record.set_status(session_dir, step, status)
            backs += [back] if back else []
    except Exception as e:  # noqa: BLE001 - never block the report
        backs.append(f"I could not update the session files ({e}). Do it yourself (topic close).")
    extra = " ".join(said + backs)
    if extra:
        rules["message"] = (rules.get("message") or "") + " " + extra


# --- notes ----------------------------------------------------------------

def focus_step(session_dir):
    """The `[~]` step of Plan.md as P<phase>/S<step>, or None."""
    phase = None
    try:
        lines = (session_dir / "Plan.md").read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    for line in lines:
        m = re.match(r"##\s+Phase\s+(\w+)", line)
        if m:
            phase = m.group(1)
        m = re.match(r"\s*- \[~\] Step\s+(\w+)", line)
        if m and phase:
            return f"P{phase}/S{m.group(1)}".upper()
    return None


def refocus(state, session_dir):
    """Drop a stored step that is no longer Plan.md's [~] step (wrap after a step closed or a phase moved).

    The banner then never shows a closed step. A planning turn (stage PLAN, no step) is kept as it is.
    """
    if not re.match(r"P\w+/S\w+$", state.get("step") or ""):
        return  # no step, or a phase-less id that Plan.md's [~] line cannot be compared with
    focus = focus_step(session_dir)
    if focus != state["step"]:
        state.update(step=focus, stage=None, rules=None)


def notes_path(session_dir, step):
    return session_dir / NOTES_DIR / (step.replace("/", "-") + ".json")


def load_notes(path, step):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = None
    data = data if isinstance(data, dict) else {}
    lists = {k: data[k] if isinstance(data.get(k), list) else [] for k in ("commits", "order", "notes", "route", "committed")}
    lists["notes"] = [n for n in lists["notes"] if isinstance(n, dict) and isinstance(n.get("id"), str)
                      and isinstance(n.get("file"), str)]
    lists["order"] = [o for o in lists["order"] if isinstance(o, dict)]
    lists["commits"] = [c for c in lists["commits"] if isinstance(c, str)]
    lists["route"] = [r for r in lists["route"] if isinstance(r, str)]
    lists["committed"] = [c for c in lists["committed"] if isinstance(c, str)]
    return {**{k: v for k, v in data.items() if k != "version"}, "version": VERSION, "step": step,
            "brief": data["brief"] if isinstance(data.get("brief"), str) else "",
            "repo": data["repo"] if isinstance(data.get("repo"), str) else "",
            "next_id": data["next_id"] if isinstance(data.get("next_id"), int) else 1, **lists}


def write_json(path, obj):
    """Write a temp file, then rename, so a reader never sees half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".notes-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(obj, f, indent=1, ensure_ascii=False)
            f.write("\n")
        umask = os.umask(0)
        os.umask(umask)
        os.chmod(tmp, 0o666 & ~umask)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def anchor_of(text):
    return text.strip()[:ANCHOR_MAX]


def place(note, lines):
    """Where a note's line is now: its line if the text there is still its anchor, else the nearest
    line with that text, else None (stale). cognitune's placeAt, for one side."""
    def at(i):
        return 1 <= i <= len(lines) and anchor_of(lines[i - 1]) == note.get("anchor")
    line = note.get("line") if isinstance(note.get("line"), int) else 0
    if at(line):
        return line
    hits = [i for i in range(1, len(lines) + 1) if at(i)]
    return min(hits, key=lambda i: abs(i - line)) if hits else None


def file_lines(path):
    try:
        # split on \n only, as the browser does: splitlines() also breaks on form feeds and \x85.
        lines = path.read_text(encoding="utf-8", errors="replace").split("\n")
        return [x[:-1] if x.endswith("\r") else x for x in (lines[:-1] if lines and lines[-1] == "" else lines)]
    except OSError:
        return None


def note_file(name, cwd, session_dir=None):
    """(absolute path, path stored in the note) for a note's `file`; Stop(2) when it is not a file in a repo.

    A relative path is tried from cwd's repo (or cwd), then from the repo that holds the session folder:
    the MCP server's cwd can be a multi-repo workspace while the session lives inside one repo.
    """
    if not isinstance(name, str) or not name.strip():
        raise Stop(2, "no file")
    bases = [git_info(cwd)[0] or cwd]
    if session_dir is not None:
        own = git_info(Path(session_dir).resolve())[0]
        if own and own not in bases:
            bases.append(own)
    path = base = None
    for b in bases:
        p = (b / name).resolve() if not os.path.isabs(name) else Path(name).resolve()
        try:
            p.relative_to(b)
        except ValueError:
            continue
        if p.is_file():
            path, base = p, b
            break
    if path is None:
        p = (bases[0] / name).resolve() if not os.path.isabs(name) else Path(name).resolve()
        if not any(_under(p, b) for b in bases):
            raise Stop(2, f"{name}: outside {bases[0]}")
        raise Stop(2, f"{name}: no such file")
    top = git_info(path.parent)[0] or base
    # shortcut: stored relative to the file's own repo; a multi-repo session with two same paths would clash.
    return path, path.relative_to(top).as_posix()


def _under(path, base):
    try:
        path.relative_to(base)
        return True
    except ValueError:
        return False


def session_file(name, session_dir):
    """(absolute path, path from the session folder) of a card's session file; Stop(2) when it is not a .md in it."""
    if not isinstance(name, str) or not name.strip() or session_dir is None:
        raise Stop(2, "no session file")
    base = Path(session_dir).resolve()
    path = (base / name).resolve()
    try:
        rel = path.relative_to(base).as_posix()
    except ValueError:
        raise Stop(2, f"{name}: outside the session folder")
    if path.suffix != ".md" or not path.is_file():
        raise Stop(2, f"{name}: not a markdown file in the session folder")
    return path, rel


def heading_line(lines, heading):
    """1-based line of the one markdown heading whose text is `heading` (leading and trailing #'s and case ignored,
    fenced code skipped); None when there is none; Stop(2) when several match, so a card never lands on the wrong one."""
    want = " ".join(re.sub(r"^#+\s*", "", str(heading)).split()).lower()
    hits, fence = [], False
    for i, text in enumerate(lines, 1):
        if re.match(r"^\s*(```|~~~)", text):
            fence = not fence
            continue
        m = not fence and re.match(r"^#{1,6}\s+(.*?)\s*#*\s*$", text)
        if m and " ".join(m.group(1).split()).lower() == want:
            hits.append(i)
    if len(hits) > 1:
        raise Stop(2, f"{len(hits)} headings {heading!r} (lines {', '.join(map(str, hits))}): give `line`")
    return hits[0] if hits else None


def clean_note(x, cwd, old, old_path=None, session_dir=None):
    """(file path, note in the stored shape) from the agent's input, or Stop(2) with why it was refused."""
    if not isinstance(x, dict):
        raise Stop(2, "not an object")
    where = x.get("in", (old or {}).get("in", "repo"))
    if where not in ("repo", "session"):
        raise Stop(2, f"in {where!r}: use repo or session")
    name = x.get("file", (old or {}).get("file"))
    if where == "session":
        path, rel = session_file(name, session_dir)
    else:
        # A rewrite without `file` keeps the note's file, found where the notes' repo is.
        path, rel = note_file(str(old_path) if old and "file" not in x and old_path else name, cwd, session_dir)
    lines = file_lines(path) or []
    line = x.get("line")
    if line is None and where == "session" and x.get("heading"):
        line = heading_line(lines, x["heading"])
        if line is None:
            raise Stop(2, f"{rel}: no heading {x['heading']!r}")
    if line is None and old:
        line = place(old, lines)  # the old line may have moved: find it by its anchor first
        if line is None:
            raise Stop(2, f"{old['id']}: stale (its line changed); give `line` to rewrite it")
    if not isinstance(line, int) or isinstance(line, bool) or not 1 <= line <= len(lines):
        raise Stop(2, f"{rel}: line {line} is not in the file ({len(lines)} lines)")
    text = x.get("text", old.get("text") if old else "")
    if not isinstance(text, str) or not text.strip():
        raise Stop(2, f"{rel}:{line}: no text")
    title = x.get("title") if isinstance(x.get("title"), str) and x["title"].strip() else \
        (old or {}).get("title") or " ".join(text.split()[:6])
    weight = x.get("weight", (old or {}).get("weight"))
    # A rewrite that gives only `weight` re-derives the kind from it; otherwise the old kind would hide the change.
    kind = x.get("kind", None if "weight" in x else (old or {}).get("kind"))
    if kind not in KINDS:
        kind = WEIGHT_KIND.get(weight, "core")
    if "kind" in x or weight not in WEIGHTS:
        weight = KIND_WEIGHT.get(kind, "core")
    who = x.get("who", (old or {}).get("who"))
    flags = x.get("flags", (old or {}).get("flags")) or []
    flags = list(dict.fromkeys(f for f in flags if f in FLAGS))[:2] if isinstance(flags, list) else []
    links, given = [], x.get("links", (old or {}).get("links")) or []
    for link in given if isinstance(given, list) else []:
        if isinstance(link, str):
            links.append({"to": link, "label": ""})
        elif isinstance(link, dict) and isinstance(link.get("to"), str):
            links.append({"to": link["to"], "label": str(link.get("label") or "")})
    return path, {"id": (old or {}).get("id"), "file": rel, "line": line, "side": "new", "anchor": anchor_of(lines[line - 1]),
            "title": title.strip(), "weight": weight if weight in WEIGHTS else "core", "flags": flags,
            "text": text.strip(), "links": links, "stale": False, "at": now_utc(),
            "kind": kind, **({"who": who.strip()} if isinstance(who, str) and who.strip() else {}),
            **({"in": "session"} if where == "session" else {})}


def do_note(payload, data, cwd, repo_dir=None, session_dir=None):
    """Applies one `note` call to a step's notes; returns (refused lines, files touched)."""
    written = []  # ids of the cards this call wrote, new or rewritten, for the answer
    refused, touched = [], {}
    cap = setting("notes.cap")
    by_id = {n["id"]: n for n in data["notes"]}
    # The cap is per batch: notes a commit already covers do not count against the next batch.
    sealed = set(data.get("committed") or [])
    # Ids are never reused, even after a remove: links and route keep meaning one note.
    used = [int(i[1:]) for i in by_id if re.fullmatch(r"n\d+", i)]
    next_id = max([data["next_id"], *[u + 1 for u in used]])
    remove = payload.get("remove") or []
    for rid in remove if isinstance(remove, list) else [remove]:
        if not isinstance(rid, str) or by_id.pop(rid, None) is None:
            refused.append(f"remove {rid!r}: no such note")
    notes = payload.get("notes") or []
    for x in notes if isinstance(notes, list) else [notes]:
        if not isinstance(x, dict):
            refused.append(f"{x!r}: not a note object")
            continue
        if "id" in x and (not isinstance(x["id"], str) or x["id"] not in by_id):
            refused.append(f"id {x['id']!r}: no such note (leave id out for a new note)")
            continue
        old = by_id.get(x.get("id"))
        # The cap counts code notes; cards on session files have only the skill's soft limit.
        code_ids = {i for i, n in by_id.items() if n.get("in") != "session"}
        if old is None and x.get("in") != "session" and len(code_ids - sealed) >= cap:
            refused.append(f"{x.get('file') if isinstance(x, dict) else x}: over the cap of {cap} notes per batch")
            continue
        try:
            path, note = clean_note(x, cwd, old, (repo_dir or git_info(cwd)[0] or cwd) / old["file"] if old else None,
                                    session_dir)
        except Stop as e:
            refused.append(str(e))
            continue
        if not note["id"]:
            note["id"], next_id = f"n{next_id}", next_id + 1
        by_id[note["id"]] = note
        written.append(note["id"])
        touched[(SESSION if note.get("in") == "session" else "") + note["file"]] = path
    data["notes"], data["next_id"] = list(by_id.values()), next_id
    if isinstance(payload.get("waive"), str) and payload["waive"].strip():
        data["waived"] = payload["waive"].strip()  # the user said "skip notes"; the reason is kept
    if isinstance(payload.get("brief"), str):
        data["brief"] = payload["brief"].strip()
    if isinstance(payload.get("check"), str) and payload["check"].strip():
        # One trace question for the batch under review now (the staged one); a commit stamp re-keys it.
        checks = data["checks"] if isinstance(data.get("checks"), dict) else {}
        data["checks"] = {**checks, "staged": payload["check"].strip()}
    if isinstance(payload.get("order"), list):
        # Stored like a note's file (relative to its repo), so the Review page can match it to git's paths.
        order = []
        for o in payload["order"]:
            if not (isinstance(o, dict) and isinstance(o.get("file"), str)):
                continue
            try:
                order.append({"file": note_file(o["file"], cwd, session_dir)[1], "why": str(o.get("why") or "")})
            except Stop as e:
                refused.append(f"order: {e}")
        data["order"] = order
    route = payload.get("route") if isinstance(payload.get("route"), list) else data["route"]
    route = [i for i in route if isinstance(i, str)]
    data["route"] = [i for i in dict.fromkeys(route) if i in by_id] + [i for i in by_id if i not in route]
    # Lines move while the step is open: re-place every note in a file this call touched.
    for n in data["notes"]:
        key = (SESSION if n.get("in") == "session" else "") + n["file"]
        if key in touched:
            where = place(n, file_lines(touched[key]) or [])
            n["stale"] = where is None
            if where:
                n["line"] = where
    return refused, touched, written


def stamp_commit(session_dir, step, cwd, sha=None):
    """Adds `sha` (default: HEAD of the notes' repo, else cwd's) to the step's notes file, when it exists."""
    path = notes_path(session_dir, step)
    if not path.exists():
        return None
    data = load_notes(path, step)
    repo = workspace_of(session_dir) / data["repo"] if data["repo"] else cwd
    if not sha:
        r = subprocess.run(["git", "-C", str(repo), "rev-parse", "--short", "HEAD"],
                           capture_output=True, text=True, timeout=5)
        sha = r.stdout.strip() if r.returncode == 0 else None
    if not sha:
        return None
    if sha not in data["commits"]:
        add_commit(data, sha)
        write_json(path, data)
        move_staged_answer(path, sha)
    return sha


def add_commit(data, sha):
    """Stamps `sha`; the staged batch's check question moves to that commit's batch id (`<sha>:1`)."""
    data["commits"].append(sha)
    data["committed"] = sorted(set(data.get("committed") or []) | {n["id"] for n in data["notes"]})
    checks = data.get("checks")
    if isinstance(checks, dict) and "staged" in checks:
        checks[f"{sha}:1"] = checks.pop("staged")


def move_staged_answer(path, sha):
    """After a commit stamp: the user's answer to the staged batch (the dashboard's `<step>.answers.json`, written
    by another process) moves to `<sha>:1`. Read right before the write, so the window for a lost answer is small."""
    answers_path = path.with_name(path.stem + ".answers.json")
    try:
        answers = json.loads(answers_path.read_text(encoding="utf-8"))
        if isinstance(answers, dict) and "staged" in answers:
            answers[f"{sha}:1"] = answers.pop("staged")
            write_json(answers_path, answers)
    except (OSError, ValueError):
        pass


def workspace_of(session_dir):
    """The folder holding `.claude/sessions` for this session."""
    for parent in session_dir.parents:
        if parent.name == "sessions" and parent.parent.name == ".claude":
            return parent.parent.parent
    return session_dir


def notes_view(data, refused, touched, written=()):
    notes = data["notes"]
    att = sum(n.get("weight") == "attention" for n in notes)
    lines = [f"notes {data['step']}: {len(notes)} ({att} attention) · brief {'yes' if data['brief'] else 'no'}"
             + f" · order {len(data['order'])} file(s)"
             + (f" · commits {', '.join(data['commits'])}" if data["commits"] else "")
             + (f" · waived: {data['waived']}" if data.get("waived") else "")]
    if touched:
        lines.append("noted: " + ", ".join(sorted(touched)))
    by_id = {n["id"]: n for n in notes}
    cards = [f'{i} {by_id[i]["file"]}:{by_id[i].get("line", "?")} "{by_id[i].get("title") or ""}"' for i in written if i in by_id]
    if cards:  # the ids, so a later call can rewrite (same id) or remove a card
        lines.append("cards: " + ", ".join(cards))
    lines += [f"refused: {r}" for r in refused]
    stale = [n for n in notes if n.get("stale") and (SESSION if n.get("in") == "session" else "") + n["file"] in touched]
    lines += [f"stale: {n['id']} {n['file']}:{n['line']} {n['title']} (rewrite it with the same id, or remove it)"
              for n in stale]
    return "\n".join(lines)


def build_parser():
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--session", help="session name; needed when the folder does not settle on one")
    common.add_argument("--conversation", help="chat id (default: $COPILOT_AGENT_SESSION_ID, $CODEX_THREAD_ID, "
                        "$CLAUDE_CODE_SESSION_ID, else 'unknown')")
    ap = argparse.ArgumentParser(prog="agent-turn", description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("plan", parents=[common], help="the turn's task list; also runs the stage rules")
    p.add_argument("items", nargs="*", help="the task list; omit on later calls")
    p.add_argument("--now", type=int, metavar="N", help="item N is the current one (default 1)")
    p.add_argument("--done", type=int, metavar="N", action="append", help="item N is done (repeatable)")
    p.add_argument("--advance", action="store_true", help="tick the current item, start the next")
    p.add_argument("--list", action="store_true", help="print the task list after the one-line answer")
    p.add_argument("--marks", help="with a new item list: each item's state, one character each (x done, > now, . to do)")
    p.add_argument("--start", type=int, metavar="N", help="item N becomes the current one; nothing else changes")
    p.add_argument("--done-all", action="store_true", help="tick every item")
    p.add_argument("--step", help="the step the agent is on, for example P2/S2")
    p.add_argument("--stage", help="its stage: SPEC, BUILD, REVIEW, DEBUG or CLOSE; PLAN (no step) while planning")
    p.add_argument("--type", choices=["build", "quick", "spike"], help="step type (default: from Plan.md)")
    p.add_argument("--event", help="rules: what just happened (go, move_done, undo, done, fail, commit, closed, ...)")
    p.add_argument("--open-pair-items", type=int, metavar="N", help="rules: pair items still open")
    p.add_argument("--last-in-phase", action="store_true", help="rules: the phase's last step")
    p.add_argument("--more-batches", action="store_true", help="rules, with --event commit: another batch still to review")
    p.add_argument("--topic", help="print the instructions for a topic (an unknown name lists them)")
    p.add_argument("--again", action="store_true", help="the chat was summarised: give the stage's instructions again")
    p.add_argument("--summary", help="rules, with --event done: what the step built, one sentence (for the journal line)")
    p.add_argument("--tests", help="rules, with --event done: the test result, e.g. \"12/12 tests\"")
    p.add_argument("--guide", help="rules, with --event batch_ready: the batch's cognitune guide link, or \"skip\"")

    w = sub.add_parser("wrap", parents=[common], help="the end of a turn that waits on the user")
    w.add_argument("--recap", required=True, help="one line: what this turn did")
    w.add_argument("--next", nargs="+", action="extend", default=[], metavar="OPTION",
                   help="what the user would type next")
    w.add_argument("--tests", help="the test result, as text")

    n = sub.add_parser("note", parents=[common], help="the agent's notes on code it wrote (notes/<step>.json)")
    n.add_argument("--json", default="{}", help='{"notes": [...], "remove": [ids], "brief": "...", "order": [...], "route": [ids], "check": "..."}, or @<file> holding it')
    n.add_argument("--step", help="the step (default: the [~] step of Plan.md)")
    n.add_argument("--commit", help="add this commit id to the step's notes")

    sub.add_parser("interrupt", parents=[common], help="mark the current state as interrupted (views call it)")
    sub.add_parser("show", parents=[common], help="print the latest turn (or --conversation's); writes nothing")
    return ap


# Each CLI's own chat id before Claude Code's: an MCP server started from inside Claude Code inherits its id.
CONVERSATION_ENV = ("COPILOT_AGENT_SESSION_ID", "CODEX_THREAD_ID", "CLAUDE_CODE_SESSION_ID")


def conversation_of(env):
    """The chat id from the environment, the first of CONVERSATION_ENV that is set, else 'unknown'."""
    return next((env[k] for k in CONVERSATION_ENV if env.get(k)), "unknown")


def main(argv=None, cwd=None, env=None):
    locks = []
    try:
        return _main(argv, cwd, env, locks)
    finally:
        for lock in locks:
            lock.__exit__(None, None, None)


def _main(argv, cwd, env, locks):
    env = os.environ if env is None else env
    try:
        args = build_parser().parse_args(argv)
    except SystemExit as e:  # argparse printed its usage line already
        return e.code if isinstance(e.code, int) else 2
    conversation = args.conversation or conversation_of(env)
    if args.cmd == "plan" and args.topic and not (args.items or args.step or args.stage or args.event or args.advance
                                                  or args.done or args.done_all or args.start or args.now):
        print(topic_text(args.topic))  # only a question: no session needed, nothing recorded
        return 0
    try:
        try:
            sessions_dir, name = resolve(Path(cwd or os.getcwd()).resolve(), args.session)
        except Stop as e:
            # Before session-plan made a folder, a planning turn's report has nowhere to go: say so, no error.
            if args.cmd in ("plan", "wrap") and str(e).startswith("no .claude/sessions"):
                planning = args.cmd == "plan" and (args.stage or "").upper() == PLAN_STAGE
                if not getattr(args, "topic", None) or args.items or planning:
                    print("agent-turn: no session yet: session-plan creates one; this turn is not recorded.")
                if args.cmd == "plan" and args.topic:
                    print(topic_text(args.topic))
                elif planning:  # `plan` comes with the first report inside the session
                    print("\n" + topic_text("create"))
                return 0
            raise
        session_dir = sessions_dir / name
        path, old_path = turn_paths(sessions_dir, name)
        if args.cmd in ("plan", "wrap", "interrupt"):  # read-modify-write: one call at a time
            locks.append(TurnLock(path).__enter__())
        # Old place, for turn.json files written before the move (read only; the next write goes to .state/).
        read_path = path if path.exists() or not old_path.exists() else old_path

        if args.cmd == "show":
            if not read_path.exists():
                print(f"[{name}] no turn reported yet")
                return 0
            state = load(read_path)
            if state and args.conversation:
                if args.conversation not in state["turns"]:
                    print(f"[{name}] no turn from conversation {args.conversation}")
                    return 0
                state = state["turns"][args.conversation]
            print(view(state, session_dir) if state else f"[{name}] turn state unreadable")
            return 0 if state else 1

        if args.cmd == "note":
            return run_note(args, session_dir, Path(cwd or os.getcwd()).resolve())

        loaded = load(read_path)
        turns = loaded["turns"] if loaded else {}
        mine = conversation in turns
        # Only this conversation's own entry is read: another chat's later write never replaces it.
        state = json.loads(json.dumps(turns[conversation])) if mine else new_state(name, conversation)
        if args.cmd == "plan":
            do_plan(args, state, mine, session_dir, Path(cwd or os.getcwd()).resolve())
            more = extras(args, state, session_dir)
            if args.event == "commit" and state["step"]:
                try:
                    stamp_commit(session_dir, state["step"], Path(cwd or os.getcwd()).resolve())
                except Exception:  # noqa: BLE001 - the stamp is a convenience
                    pass  # the stamp is a convenience; the turn still gets written
        elif args.cmd == "wrap":
            refocus(state, session_dir)
            state["wrap"] = {"recap": args.recap, "next": args.next, "tests": args.tests, "at": now_utc()}
        elif not mine:  # interrupt
            raise Stop(2, "no turn state from this conversation to interrupt")
        else:
            state["interrupted"] = True
    except Stop as e:
        print(f"agent-turn: {e}", file=sys.stderr)
        if e.candidates:
            print("candidates (call again with --session <name>): " + ", ".join(e.candidates), file=sys.stderr)
        return e.code

    state["at"] = now_utc()
    try:
        save(sessions_dir, path, with_turn(turns, state))
    except OSError as e:
        print(f"agent-turn: could not write {path}: {e}", file=sys.stderr)
        return 1
    print(f"agent-turn {session_dir}")  # the plugin and the MCP server read the session path here
    if args.cmd == "wrap":
        tests = f" · tests: {args.tests}" if args.tests else ""
        print(f"wrap saved · {where(state, session_dir)}{tests} · Next: {' | '.join(args.next or []) or '-'}")
    elif args.cmd == "plan":
        print("\n\n".join([answer(state, session_dir), *more]))
        if getattr(args, "list", False):
            print("\n".join(f"  {MARKS.get(i.get('state'), '[ ]')} {i.get('text')}" for i in state.get("plan") or []))
    else:
        print(view(state, session_dir))
    return 0


def run_note(args, session_dir, cwd):
    try:
        # --json @file reads the payload from a file: long notes break shell quoting.
        raw = Path(args.json[1:]).read_text(encoding="utf-8") if args.json.startswith("@") else args.json
        payload = json.loads(raw)
    except ValueError as e:
        raise Stop(2, f"--json is not JSON: {e}")
    if not isinstance(payload, dict):
        raise Stop(2, "--json must be an object")
    # No step in focus (planning new phases): the cards go to notes/PLAN.json, shown on the session files.
    step = ((args.step or "").split() or [""])[0].upper() or focus_step(session_dir) or PLAN_NOTES
    path = notes_path(session_dir, step)
    data = load_notes(path, step)
    refused, touched, written = do_note(payload, data, cwd, workspace_of(session_dir) / data["repo"] if data["repo"] else None,
                               session_dir)
    code = [p for k, p in touched.items() if not k.startswith(SESSION)]
    if code and not data["repo"]:
        # Where the notes' files live, from the workspace root ("." = the workspace itself): the commit stamp needs it.
        top = git_info(code[0].parent)[0]
        try:
            data["repo"] = top.relative_to(workspace_of(session_dir)).as_posix() if top else ""
        except ValueError:
            data["repo"] = ""
    stamped = bool(args.commit and args.commit not in data["commits"])
    if stamped:
        add_commit(data, args.commit)
    try:
        write_json(path, data)
    except OSError as e:
        print(f"agent-turn: could not write {path}: {e}", file=sys.stderr)
        return 1
    if stamped:
        move_staged_answer(path, args.commit)
    print(f"agent-turn {session_dir}")
    print(notes_view(data, refused, touched, written))
    return 0


if __name__ == "__main__":
    sys.exit(main())
