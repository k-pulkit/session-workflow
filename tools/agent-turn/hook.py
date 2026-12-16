#!/usr/bin/env python3
"""The notes rules of the Claude Code plugin (skills/agent-turn/hooks) as command hooks for Codex and Copilot CLI.

    hook.py post|pre|stop|prompt [--agent codex|copilot]     (the hook input JSON on stdin)

    post    after a file edit, or a shell call that changed files of the step repo (git status, size and
            mtime compared with the pre hook's snapshot): the plan reminder once per turn with no update_plan yet; at REVIEW: "no note on <file> yet" as context, once per file per turn
    pre     before an edit: mode pair waits for "go"; a chat that never called update_plan is told to, once
            before a shell call: a push, pull request or release the user's last message did not ask for is
            denied (setting push.guard); in mode pair at REVIEW, a `git commit` whose staged files lack notes too
    stop    the turn ended: changed files with no note leave a warning in .state/<session>/carry.txt
    prompt  the next prompt: that warning goes to the model once, then the file is cleared

Per chat: when the input names its chat (Codex `session_id`, Copilot `sessionId`), the per-turn
files (carry, reminded, plan-due, go) live in .state/<session>/chats/<id>/, so two chats in one
session never see each other's warnings; with no id they stay in .state/<session>/.

The rules apply only to a session found from the input's cwd, with a build step in focus,
`notes.required` on and no waiver. Both input shapes are read whatever --agent says (Codex:
tool_name / tool_input; Copilot: toolName / toolArgs); --agent only picks the output shape.
Neither CLI was at hand when this was written. With AGENT_TURN_HOOK_LOG=1 each input's shape
(mode, tool name, key names; never values) is appended to <sessions>/.state/hook-inputs.log, to check
the first real run. On any doubt or error the hook prints nothing and exits 0: it must never block
legitimate work.

Standard library only; the notes logic is agent_turn.py's, imported from the same folder.
"""

import datetime
import json
import math
import os
import re
import subprocess
import sys
import time
from pathlib import Path

at = None  # agent_turn, imported in main() so that a missing file still exits 0

LOG_NAME = "hook-inputs.log"
LOG_ENV = "AGENT_TURN_HOOK_LOG"  # "1" turns the input log on
LOG_KEEP = 50
LOG_MAX_BYTES = 64 * 1024  # past this, the log is cut to its last LOG_KEEP entries
CARRY = "carry.txt"
REMINDED = "reminded.txt"  # files reminded about this turn; cleared by the prompt hook
PLAN_DUE = "plan-due.txt"  # set by the prompt hook; the first edit after it, with no newer turn.json, gets the plan reminder
EDIT_TOOL = re.compile(r"edit|write|create|patch|replace|insert", re.I)  # Copilot's edit tool names are unconfirmed
SHELL_BEFORE = "shell-before.json"  # the pre hook's snapshot of the step repo, read and removed by the post hook
SHELL_TOOL = re.compile(r"bash|shell|exec|terminal|command", re.I)
CHATS_DIR = "chats"
CHAT_UNSAFE = re.compile(r"[^A-Za-z0-9._-]")
PATCH_FILE = re.compile(r"^\*\*\* (?:Update File|Add File|Move to): (.+?)\s*$", re.M)

# --- texts (the plugin's, register.tsx and core.ts carryText) ---------------


PLAN_NUDGE = ("agent-turn: no update_plan yet this turn. Load the session skill that owns this stage with the Skill tool "
              "(session-plan, session-design, session-executor, session-debug, session-flow), then call update_plan "
              "(items, step, stage); call wrap_up before a reply that waits on the user.")


def plan_nudge(state, session_state=None, chat=None):
    """The plan reminder once per turn: due since the prompt, and no turn written since.

    With a chat id, "written" means this chat's own entry in the session's turn.json; without
    one, the file's mtime (any chat's write counts).
    """
    due = state / PLAN_DUE
    if not due.exists():
        return None
    since = due_time(due)
    due.unlink(missing_ok=True)
    turn = (session_state or state) / at.TURN_FILE
    if chat:
        return None if chat_turn_time(turn, chat) >= math.floor(since) else PLAN_NUDGE
    return None if turn.exists() and turn.stat().st_mtime >= since else PLAN_NUDGE


def chat_turn_time(turn, chat):
    """Epoch seconds of `chat`'s latest turn in turn.json; 0 when it has none or it is unreadable."""
    try:
        entry = (at.load(turn) or {}).get("turns", {}).get(chat) if turn.exists() else None
        stamp = entry.get("at") if isinstance(entry, dict) else None
        return datetime.datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()
    except Exception:  # noqa: BLE001 - at.Stop, bad stamp: treat as no turn
        return 0.0


def raw_chat(data):
    """The chat id the input names (Codex `session_id`, Copilot `sessionId`), as turn.json keys it."""
    raw = data.get("session_id") or data.get("sessionId")
    return raw if isinstance(raw, str) and raw.strip() else None


def chat_of(data):
    """The input's chat id made safe for a folder name; None when it names none."""
    safe = CHAT_UNSAFE.sub("", raw_chat(data) or "")[:80].strip(".")
    return safe or None


FIRST_EDIT = "first-edit.txt"  # set when this chat's first edit was held once


def first_edit_text():
    topics = Path(__file__).resolve().parent / "topics"
    return ("agent-turn: call update_plan first (items, step, stage): its answer holds the instructions for this stage. "
            f"No such tool here? Read {topics}/build.md (or quick.md) and go on; this edit is held only once.")


# --- pushing: only on the user's word ---------------------------------------

PUSH = "push.txt"  # "yes" or "no": whether the user's last message asked for a push; no file: not known, never held
HELD = "push-held.txt"  # a push was held since the user's last message: their next "yes" is about it
OUTWARD = re.compile(r"^(?:(?:\S*/)?git(?:\s+(?:-C|-c)\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+push\b(?!.*(?:\s--dry-run|\s-n\b))"
                     r"|gh\s+pr\s+(?:create|merge)\b|gh\s+release\s+create\b|glab\s+mr\s+(?:create|merge)\b)")
# What may stand before a command: shell words, and programs that run the rest of the line.
WRAPPER = re.compile(r"^(?:[({!]\s*|(?:then|do|else|elif|if|while|until|command|exec|sudo|nohup|time|env|xargs|timeout\s+\S+)\s+)")
HEREDOC = re.compile(r"(?<!<)<<(?!<)-?\s*(['\"]?)(\w+)\1([^\n]*)\n[\s\S]*?(?:(?<=\n)[ \t]*\2(?=[ \t]*(?:\n|\)|$))|$(?!\n))")
SHELL_C = re.compile(r"\b(?:ba|z|da)?sh\s+-\w*c\s+(?:'([^']*)'|\"((?:[^\"\\]|\\.)*)\")")
PUSH_WORD = r"(?:push\w*|prs?|mrs?|pull requests?|merge requests?|merge|ship\w*|releas\w*|publish\w*)"
NOT_FORGET = re.compile(r"\b(?:don'?t|don’t|do not|never)\s+(?:forget|hesitate)\b", re.I)
# "don't push" anywhere holds it, whatever else the message says: a question is cheaper than an unwanted push.
DONT_PUSH = re.compile(rf"\b(?:don'?t|don’t|do not|never|not)\b[^.,:;!?\n]{{0,30}}?\b{PUSH_WORD}\b", re.I)
# "no PR", "without merging", "I'll push", "push it myself", "push later": not a request.
NO_PUSH = re.compile(rf"\b(?:no|without)\b[^.,:;!?\n]{{0,30}}?\b{PUSH_WORD}\b|\bI(?:['’]?ll| will| can)\b[^.,:;!?\n]{{0,20}}?\b{PUSH_WORD}\b"
                     rf"|\b{PUSH_WORD}(?:\s+\w+)?\s+(?:myself|later)\b", re.I)
YES = re.compile(r"^\s*[\"'`]?(?:y|yes|yep|yeah|ok|okay|sure|go|go ahead|do it|please do)\b.{0,20}$", re.I | re.S)
NOT_THE_USER = re.compile(r"^\s*<(?:task-notification|side-sessions-event|system)", re.I)


def outward_of(command):
    """"git push", "gh pr create", ... when the command sends work out; else None. Quoted text never counts, except
    what `bash -c` runs."""
    text = HEREDOC.sub(r"\3\n", command)
    for m in SHELL_C.finditer(text):
        inner = outward_of(m.group(1) or m.group(2) or "")
        if inner:
            return inner
    text = re.sub(r"'[^']*'|\"(?:[^\"\\]|\\.)*\"", Q, text)
    text = re.sub(r"(^|\s)#[^\n]*", r"\1", text)
    for raw in re.split(r"&&|\|\||;|\||\n|(?<![>&])&(?![>&])", text):
        seg = raw.strip()
        p = PREFIX.match(seg) or WRAPPER.match(seg)
        while p:
            seg = seg[p.end():]
            p = PREFIX.match(seg) or WRAPPER.match(seg)
        if OUTWARD.match(seg):
            return " ".join(seg.split()[:3]) if re.match(r"g(?:h|lab)\s", seg) else "git push"
    return None


def push_asked(prompt, offered=""):
    """True when the user's message asks for a push, or says yes to an offer (`offered`) that named one."""
    said = NOT_FORGET.sub(" ", prompt)
    if DONT_PUSH.search(said):
        return False
    text = NO_PUSH.sub(" ", said)
    word = re.compile(rf"\b{PUSH_WORD}\b", re.I)
    if word.search(text) or "<ci-monitor-event" in prompt:  # the app's own watch on a PR the user had opened
        return True
    return text == prompt and bool(YES.match(prompt) and word.search(offered))


def push_text(what):
    return (f"agent-turn: {what} waits for the user's word, and their last message did not ask for it. Finish the local "
            "work, then ask in one line (\"push?\"). Setting push.guard turns this off.")


def last_offer(turn, chat):
    """What this chat's last wrap_up offered (recap and Next), as one text."""
    try:
        state = at.load(turn) or {}
        wrap = (state.get("turns", {}).get(chat) if chat else state).get("wrap") or {}
        return " ".join([str(wrap.get("recap") or ""), *map(str, wrap.get("next") or [])])
    except Exception:  # noqa: BLE001 - no offer known
        return ""


def chat_state(session_state, chat):
    """The folder of one chat's per-turn files: .state/<session>/chats/<id>/, or the session's own without an id."""
    return session_state / CHATS_DIR / chat if chat else session_state


def due_time(due):
    try:
        return float(due.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return 0.0


def remind_text(rel):
    return f"agent-turn: no note on {rel} yet. Call the note tool on it (why, risks, guesses) before you move on."


def deny_text(files):
    return (f"agent-turn: these staged files have no note: {', '.join(files)}. Call the note tool on them, "
            'or ask the user; if they say "skip notes", call note with waive.')


def carry_text(count):
    warning = f"this turn changed {count} file{'' if count == 1 else 's'} and left no notes"
    return f"agent-turn: the last turn {warning.removeprefix('this turn ')}. Call the note tool on those files (why, risks, guesses)."


# --- `git commit` parsing (a port of core.ts gitCommitOf) ------------------

PREFIX = re.compile(r"^(?:[A-Za-z_]\w*=\S*\s+|npx\s+(?:-y\s+|--yes\s+)?|uv\s+run\s+|python3?\s+-m\s+)")
COMMIT_VALUE_OPTS = {"--author", "--date", "--fixup", "--squash", "--cleanup", "--trailer", "--reuse-message",
                     "--reedit-message", "--template", "--message", "--file"}
Q = "\0Q"


def git_commit_of(command):
    """{"dir": ...} or {} for a plain whole-index `git commit`; None for anything else or anything unclear."""
    text = re.sub(r"'[^']*'|\"(?:[^\"\\]|\\.)*\"", Q, command.split("<<")[0])  # quotes and heredocs are never commands

    def join(base, d):
        return d if d.startswith("/") or base is None else f"{base}/{d}"

    def unclear(d):
        return Q in d or bool(re.match(r"^[~-]", d)) or "$" in d

    folder, is_unclear = None, False
    for raw in re.split(r"&&|\|\||;|\||\n", text):
        seg = raw.strip()
        p = PREFIX.match(seg)
        while p:
            seg = seg[p.end():]
            p = PREFIX.match(seg)
        cd = re.fullmatch(r"cd(?:\s+(\S+))?\s*", seg)
        if cd:
            if not cd.group(1) or unclear(cd.group(1)):
                is_unclear = True
            else:
                folder = join(folder, cd.group(1))
            continue
        m = re.fullmatch(r"git((?:\s+(?:-C|-c)\s+\S+|\s+--?[\w-]+(?:=\S+)?)*)\s+commit(?:\s+(.*))?", seg)
        if not m:
            continue
        c = re.search(r"\s-C\s+(\S+)", m.group(1))
        if is_unclear or (c and unclear(c.group(1))):
            return None
        args = (m.group(2) or "").split()
        i = 0
        while i < len(args):
            a = args[i]
            if a in ("--", "-o", "--only", "--dry-run", "--help", "-h") or a.startswith("--pathspec-from-file"):
                return None
            if a in COMMIT_VALUE_OPTS or re.fullmatch(r"-[a-zA-Z]*[mFCct]", a):
                i += 1
            elif not a.startswith("-"):
                return None  # a bare (or quoted) path: a partial commit
            i += 1
        return {"dir": join(folder, c.group(1))} if c else ({"dir": folder} if folder is not None else {})
    return None


# --- reading the input -------------------------------------------------------


def tool_of(data):
    """(tool name, tool args as a dict, tool result) from either input shape."""
    name = data.get("tool_name") or data.get("toolName") or ""
    args = data.get("tool_input", data.get("toolArgs"))
    if isinstance(args, str):  # Copilot sends toolArgs as a JSON string
        try:
            args = json.loads(args)
        except ValueError:
            args = {"command": args}
    result = data.get("tool_response", data.get("toolResult"))
    return str(name), args if isinstance(args, dict) else {}, result


def edited_files(name, args, cwd):
    """Absolute paths a file edit touched: path keys, plus apply_patch's `*** Update/Add File:` lines."""
    if re.search(r"read|view|bash|shell", name, re.I) or not (EDIT_TOOL.search(name) or name in ("Edit", "Write")):
        return []
    out = [args[k] for k in ("file_path", "path", "filePath") if isinstance(args.get(k), str)]
    for v in args.values():
        if isinstance(v, str):
            out += PATCH_FILE.findall(v)
    return [os.path.normpath(os.path.join(cwd, p)) for p in dict.fromkeys(out) if p]


def command_of(name, args):
    """The shell command of a shell tool call, else ''. Codex once sent ["bash", "-lc", "<cmd>"]."""
    if re.search(r"patch|edit|write|create", name, re.I):
        return ""
    cmd = args.get("command", args.get("cmd", ""))
    if isinstance(cmd, list):
        cmd = cmd[-1] if len(cmd) >= 3 and cmd[1] in ("-lc", "-c") else " ".join(map(str, cmd))
    return cmd if isinstance(cmd, str) else ""


def failed(result):
    """True only when the result says so plainly (Copilot's resultType); unknown shapes count as success."""
    return isinstance(result, dict) and result.get("resultType") not in (None, "success")


# --- the session and the rule ------------------------------------------------


def sessions_dir_of(cwd):
    home = Path.home()
    for d in (cwd, *cwd.parents):
        if d == home or d == Path(d.anchor):
            return None
        if (d / ".claude" / "sessions").is_dir():
            return d / ".claude" / "sessions"
    return None


def step_status(session_dir, step):
    """The `Status:` line of the step's block in Implementation.md (or Design.md), and its `Repo:`."""
    m = re.fullmatch(r"P(\w+)/S(\w+)", step, re.I)
    for name in ("Implementation.md", "Design.md"):
        try:
            lines = (session_dir / name).read_text(encoding="utf-8").splitlines()
        except OSError:
            continue
        for i, line in enumerate(lines):
            if not re.match(rf"^#{{2,3}}\s+(?:\d{{4}}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+{m.group(1)}\s*/\s*Step\s+{m.group(2)}\b",
                            line, re.I):
                continue
            status = repo = None
            for line2 in lines[i + 1:]:
                if re.match(r"^#{1,3}\s", line2):
                    break
                st = re.match(r"^\s*(?:[-*+]\s+)?(?:\*\*)?Status(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$", line2)
                if st and status is None:
                    status = st.group(1).strip()
                rp = re.match(r"^\s*(?:[-*+]\s+)?(?:\*\*)?Repos?(?:\*\*)?\s*:(?:\*\*)?\s*`?([^`\s(,]+)", line2, re.I)
                if rp and repo is None:
                    repo = rp.group(1)
            return status, repo
        return None, None
    return None, None


HOLD_TOOLS = {"edit", "write", "multiedit", "notebookedit", "apply_patch", "create"}
GO = "go.txt"  # set by the prompt hook on a "go" turn, cleared on the next prompt
GO_PROMPT = re.compile(r"^\s*[\"'`]?go[.!]*[\"'`]?\s*$", re.I)


def spec_open(status):
    """The plugin's isSpecOpen: a status that starts with SPEC and is not "answered" (session-executor edits right after go)."""
    return bool(re.match(r"^SPEC\b", status.strip(), re.I)) and not re.search(r"answered", status, re.I)


def stage_of(status):
    """A build step's stage as the plugin's focusOf + shownStage read it; CLOSE when the last batch is committed."""
    m = re.match(r"^(SPEC|BUILD|REVIEW|CLOSE|DEBUG)\b[,:\s]*(.*)$", (status or "").strip(), re.I)
    if not m:
        return "SPEC"
    word = m.group(1).upper()
    if word == "CLOSE" or (word == "REVIEW" and re.search(r"last batch committed", m.group(2), re.I)):
        return "CLOSE"
    return "BUILD" if word == "DEBUG" else word


def plan_repo(plan_md):
    """The first repo path on Plan.md's `**Repos:**` line or the bullet under it (core.ts planRepo)."""
    try:
        lines = plan_md.read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    i = next((n for n, line in enumerate(lines) if re.match(r"^\s*\*\*Repos?:\*\*", line, re.I)), None)
    if i is None:
        return None

    def first(line):
        rest = re.sub(r"^\s*(?:[-*+]\s+)?(?:\*\*Repos?:\*\*)?\s*", "", line, flags=re.I)
        m = re.match(r"^`([^`]+)`", rest) or re.match(r"^([\w.@-]+/[\w./@-]+)", rest)
        return m and m.group(1)

    nxt = lines[i + 1] if i + 1 < len(lines) else ""
    return first(lines[i]) or (first(nxt) if re.match(r"^\s*[-*+]\s", nxt) else None)


class Rule:
    """The notes rule for the session at `cwd`, or `active` False when it does not apply."""

    def __init__(self, cwd, data=None):
        self.active = self.cards = False
        self.sessions, name = at.resolve(cwd)
        self.chat = raw_chat(data or {}) if chat_of(data or {}) else None  # the turn.json key
        self.session_state = self.sessions / at.STATE_DIR / name
        self.state = chat_state(self.session_state, chat_of(data or {}))
        self.session_dir = self.sessions / name
        self.step = at.focus_step(self.session_dir)
        if not self.step:
            return
        facts = at.plan_md_facts(self.session_dir / "Plan.md", self.step)
        kind = self.kind = facts.get("type") or "build"
        # Old `pace` names: full and light are pair, loop is loop; no line means pair (workflow_next's default).
        self.mode = facts.get("mode") or {"loop": "loop"}.get(facts.get("pace"), "pair")
        status, repo = step_status(self.session_dir, self.step)
        self.status = status or ""
        self.stage = stage_of(status)
        self.ws = at.workspace_of(self.session_dir)
        repo = repo or plan_repo(self.session_dir / "Plan.md")
        repo_dir = Path(repo) if repo and repo.startswith("/") else self.ws / repo.rstrip("/") if repo else None
        self.step_dir = repo_dir if repo_dir and repo_dir.exists() else (at.git_info(cwd)[0] or cwd)
        data = at.load_notes(at.notes_path(self.session_dir, self.step), self.step)
        self.noted = {n["file"].removeprefix("./") for n in data["notes"] if n.get("in") != "session"}
        self.notes_repo = data["repo"]
        self.active = kind == "build" and at.setting("notes.required") and not data.get("waived")
        self.cards = self.active and self.mode == "pair"  # batch and loop: cards are a choice, the report is the rule

    def rel(self, path):
        """`path` relative to the step repo, or None when it is outside it."""
        try:
            return Path(path).resolve().relative_to(self.step_dir.resolve()).as_posix()
        except ValueError:
            return None

    def base_rel(self, path):
        """`path` relative to the folder notes name files from: the notes file's repo, else the step repo."""
        base = (self.ws if self.notes_repo == "." else self.ws / self.notes_repo) if self.notes_repo else self.step_dir
        try:
            return Path(path).resolve().relative_to(base.resolve()).as_posix()
        except ValueError:
            return None

    def needs_note(self, path):
        """Inside the step repo, not a lock, built or session file, and no note names it (register.tsx needsNote)."""
        if self.rel(path) is None:
            return False
        rel = self.base_rel(path)
        return rel is not None and not at.NO_NOTE.search(rel) and rel not in self.noted


def git(folder, *args):
    r = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, timeout=5)
    return r.stdout if r.returncode == 0 else None


# --- the modes ---------------------------------------------------------------


def is_shell(name, args):
    return bool(SHELL_TOOL.search(name)) and bool(command_of(name, args).strip())


def snapshot(folder):
    """{"top": repo top, "files": {path: [status, size, mtime]}} of the changed and untracked files; None when git fails."""
    try:  # a slow repo must not cost the commit check that runs after the snapshot in do_pre
        top = git(folder, "rev-parse", "--show-toplevel")
        out = git(folder, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all")
    except (OSError, subprocess.SubprocessError):
        return None
    if top is None or out is None:
        return None
    top = top.strip()
    files = {}
    for entry in out.split("\0"):
        if len(entry) < 4:
            continue
        path = entry[3:]
        try:
            st = os.stat(os.path.join(top, path))
            files[path] = [entry[:2], st.st_size, st.st_mtime]
        except OSError:
            files[path] = [entry[:2], -1, 0]
    return {"top": top, "files": files}


def changed(before, after):
    """Absolute paths whose status, size or mtime differ between two snapshots of one repo, or that are new."""
    if not before or not after or before.get("top") != after.get("top"):
        return []
    old, new = before["files"], after["files"]
    paths = {p for p in old.keys() | new.keys() if old.get(p) != new.get(p)}
    return sorted(os.path.join(after["top"], p) for p in paths)


def shell_edits(rule):
    """The files the shell call changed, from the pre hook's snapshot (removed here); [] without one."""
    path = rule.state / SHELL_BEFORE
    if not path.exists():
        return []
    try:
        before = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        before = None
    path.unlink(missing_ok=True)
    return changed(before, snapshot(rule.step_dir))


def do_post(data, cwd):
    name, args, result = tool_of(data)
    shell = is_shell(name, args)
    edited = [] if shell or failed(result) else edited_files(name, args, str(cwd))
    if not edited and not shell:  # most tool calls: no session files read at all
        return None
    rule = Rule(cwd, data)
    if shell:  # a failed command may still have written files
        edited = shell_edits(rule)
    if not edited or not rule.active:
        return None
    texts = [t for t in [plan_nudge(rule.state, rule.session_state, rule.chat)] if t]
    if rule.cards and rule.stage == "REVIEW":  # notes come once per step at REVIEW, not per edit in BUILD
        reminded_path = rule.state / REMINDED
        reminded = set(reminded_path.read_text(encoding="utf-8").splitlines()) if reminded_path.exists() else set()
        paths = [p for p in edited if p not in reminded and rule.needs_note(p)]
        if paths:
            rule.state.mkdir(parents=True, exist_ok=True)
            reminded_path.write_text("".join(f"{p}\n" for p in sorted(reminded | set(paths))), encoding="utf-8")
            texts += [remind_text(rule.rel(p)) for p in paths]
    return ("PostToolUse", "additionalContext", " ".join(texts)) if texts else None


def do_pre(data, cwd):
    name, args, _ = tool_of(data)
    if is_shell(name, args):  # snapshot the step repo, so the post hook can tell which files the command changed
        rule = Rule(cwd, data)
        if rule.active:
            snap = snapshot(rule.step_dir)
            if snap is not None:
                rule.state.mkdir(parents=True, exist_ok=True)
                (rule.state / SHELL_BEFORE).write_text(json.dumps(snap), encoding="utf-8")
    # Only real file-edit tools: Copilot's preToolUse has no matcher, and other tools may carry a path.
    edited = edited_files(name, args, str(cwd)) if name.lower() in HOLD_TOOLS else []
    if edited:  # mode pair: source edits wait for the user's "go"
        rule = Rule(cwd, data)
        if (rule.step and rule.kind == "build" and rule.mode == "pair" and spec_open(rule.status)
                and not (rule.state / GO).exists()
                and any(rule.rel(p) is not None and "/.claude/" not in p.replace("\\", "/") for p in edited)):
            return ("PreToolUse", "deny", f"agent-turn: Session {rule.session_dir.relative_to(rule.sessions).as_posix()}: {rule.step} is still at SPEC; "
                    "source edits wait for 'go'. Finish the SPEC and ask for \"go\"; if the user already said go, "
                    "set the step's Status in Implementation.md past SPEC first.")
        held = rule.state / FIRST_EDIT
        if (rule.step and rule.chat and not held.exists()
                and any(rule.rel(p) is not None and "/.claude/" not in p.replace("\\", "/") for p in edited)
                and not chat_turn_time(rule.session_state / at.TURN_FILE, rule.chat)):
            rule.state.mkdir(parents=True, exist_ok=True)
            held.write_text("held\n", encoding="utf-8")
            return ("PreToolUse", "deny", first_edit_text())
        return None
    what = outward_of(command_of(name, args))
    if what and at.setting("push.guard"):
        sessions, session = at.resolve(cwd)
        asked = chat_state(sessions / at.STATE_DIR / session, chat_of(data)) / PUSH
        if asked.exists() and asked.read_text(encoding="utf-8").strip() == "no":
            (asked.parent / HELD).write_text("held\n", encoding="utf-8")
            return ("PreToolUse", "deny", push_text(what))
    commit = git_commit_of(command_of(name, args))
    if commit is None:
        return None
    rule = Rule(cwd, data)
    if not rule.cards or rule.stage != "REVIEW":
        return None
    d = commit.get("dir")
    folder = (Path(d) if d.startswith("/") else cwd / d) if d else rule.step_dir
    top, step_top = git(folder, "rev-parse", "--show-toplevel"), git(rule.step_dir, "rev-parse", "--show-toplevel")
    if not top or top.strip() != (step_top or "").strip():
        return None  # another repo (or none): not this step's commit
    top = Path(top.strip())
    numstat = git(top, "diff", "--cached", "--numstat", "-z", "--no-renames", "--diff-filter=d")
    if numstat is None:
        return None
    rows = []  # names are toplevel-relative; notes name files from rule.base()
    for row in numstat.split("\0"):
        parts = row.split("\t", 2)
        rel = rule.base_rel(top / parts[2]) if len(parts) == 3 else None
        if rel is not None:
            rows.append(f"{parts[0]}\t{parts[1]}\t{rel}")
    unnoted = at.unnoted_staged("\0".join(rows), rule.noted)
    return ("PreToolUse", "deny", deny_text(unnoted)) if unnoted else None


def do_stop(data, cwd):
    """Changed and untracked files of the step repo that need a note leave the plugin's carry text."""
    rule = Rule(cwd, data)
    if not rule.cards or rule.stage not in ("BUILD", "REVIEW"):
        return None
    diff = git(rule.step_dir, "diff", "--no-renames", "--numstat", "-z", "--diff-filter=d", "HEAD")
    untracked = git(rule.step_dir, "ls-files", "--others", "--exclude-standard", "--full-name", "-z")
    if diff is None or untracked is None:
        return None
    names = [row.split("\t", 2)[2] for row in diff.split("\0") if row.count("\t") >= 2] + untracked.split("\0")
    top = git(rule.step_dir, "rev-parse", "--show-toplevel")
    files = [n for n in names if n and top and rule.needs_note(os.path.join(top.strip(), n))]
    if files:
        rule.state.mkdir(parents=True, exist_ok=True)
        (rule.state / CARRY).write_text(carry_text(len(files)), encoding="utf-8")
    return None


def do_prompt(data, cwd):
    sessions, name = at.resolve(cwd)
    state = chat_state(sessions / at.STATE_DIR / name, chat_of(data))
    (state / REMINDED).unlink(missing_ok=True)  # a new turn: remind about each file again
    state.mkdir(parents=True, exist_ok=True)
    (state / PLAN_DUE).write_text(f"{time.time()}\n", encoding="utf-8")
    prompt = str(data.get("prompt") or "")
    if prompt.strip() and not NOT_THE_USER.match(prompt):  # a finished background task changes nothing the user said
        offered = last_offer(sessions / at.STATE_DIR / name / at.TURN_FILE, raw_chat(data))
        if (state / HELD).exists():
            offered += " push"
        (state / HELD).unlink(missing_ok=True)
        (state / PUSH).write_text("yes\n" if push_asked(prompt, offered) else "no\n", encoding="utf-8")
    if GO_PROMPT.match(str(data.get("prompt") or "")):
        state.mkdir(parents=True, exist_ok=True)
        (state / GO).write_text("go\n", encoding="utf-8")
    else:
        (state / GO).unlink(missing_ok=True)
    carry = state / CARRY
    text = carry.read_text(encoding="utf-8").strip() if carry.exists() else ""
    carry.unlink(missing_ok=True)
    return ("UserPromptSubmit", "additionalContext", text) if text else None


def output(result, agent):
    """The JSON the agent reads, or None."""
    if not result:
        return None
    event, kind, text = result
    if kind == "deny":
        body = {"permissionDecision": "deny", "permissionDecisionReason": text}
    else:
        # Copilot: additionalContext on postToolUse and userPromptSubmitted is unconfirmed (its docs
        # say the prompt hook's output is ignored); the shape is the flat one its preToolUse takes.
        body = {"additionalContext": text}
    return body if agent == "copilot" else {"hookSpecificOutput": {"hookEventName": event, **body}}


def log_input(data, mode, agent, cwd):
    """With AGENT_TURN_HOOK_LOG=1, append the input's shape (no values) to <sessions>/.state/hook-inputs.log."""
    if os.environ.get(LOG_ENV) != "1":
        return
    sessions = sessions_dir_of(cwd)
    if sessions is None:
        return
    path = sessions / at.STATE_DIR / LOG_NAME
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        at.ignore_in_git(sessions)
    name, args, _ = tool_of(data)
    entry = {"at": at.now_utc(), "mode": mode, "agent": agent, "tool": name[:80],
             "keys": sorted(map(str, data))[:40], "tool_keys": sorted(map(str, args))[:40]}
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")
    if path.stat().st_size > LOG_MAX_BYTES:
        lines = path.read_text(encoding="utf-8").splitlines()
        path.write_text("\n".join(lines[-LOG_KEEP:]) + "\n", encoding="utf-8")


MODES = {"post": do_post, "pre": do_pre, "stop": do_stop, "prompt": do_prompt}


def main(argv=None, stdin=None):
    global at
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import agent_turn
        at = agent_turn
        argv = sys.argv[1:] if argv is None else argv
        mode = argv[0] if argv and argv[0] in MODES else None
        agent = argv[argv.index("--agent") + 1] if "--agent" in argv[:-1] else "codex"
        raw = (stdin or sys.stdin).read()
        try:
            data = json.loads(raw)
        except ValueError:
            data = None
        data = data if isinstance(data, dict) else {}
        cwd = Path(data["cwd"] if isinstance(data.get("cwd"), str) and data["cwd"] else os.getcwd()).resolve()
        try:
            log_input(data, mode, agent, cwd)
        except Exception:  # noqa: BLE001 - the log is a help, never a reason to fail
            pass
        if mode is None or not data:
            return 0
        out = output(MODES[mode](data, cwd), agent)
        if out:
            print(json.dumps(out))
    except BaseException:  # noqa: BLE001 - any doubt lets the call run: no output, exit 0
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
