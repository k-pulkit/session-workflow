#!/usr/bin/env python3
"""agent-turn as an MCP server: the `update_plan`, `wrap_up` and `note` tools for agents other than Claude Code.

A stdio MCP server: JSON-RPC 2.0, one message per line on stdin and stdout.
It answers `initialize`, `ping`, `tools/list` and `tools/call`, and ignores
notifications. Each tool call runs the same code as the `agent_turn.py` command
(same folder) and returns its text output.

The session: the tool's optional `session` argument, else the folder in the
env var SESSION_DIR (a session folder, or a folder to resolve from), else the
server's working directory, resolved as agent_turn.py does.

The `session` tool (list, use, cd, status) gives these agents what `/agent-turn` does in
Claude Code, as text. A chat's pick lives in $SESSION_WORKFLOW_HOME/picks.json (default
~/.session-workflow/), keyed by its conversation id, and every later call of that chat with
no `session` argument resolves from it: session argument > pick > SESSION_DIR > cwd.

Conversation id: the call's `_meta.threadId` (Codex sends its chat id there), else
agent_turn.py's default ($COPILOT_AGENT_SESSION_ID, $CODEX_THREAD_ID, $CLAUDE_CODE_SESSION_ID).

Standard library only.
"""

import contextlib
import datetime
import io
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import agent_turn  # noqa: E402
import hook  # noqa: E402  (step_status: the Status line of Implementation.md)

PICKS_FILE = "picks.json"
MAX_PICKS = 50
STEP_LINE = re.compile(r"^\s*-\s*\[([ ~xX-])\]\s*Step\b", re.M)

PROTOCOL = "2025-06-18"
SESSION_PROP = {"type": "string", "description": "The session name, whole (feature/rate-limit). Needed only when the folder does not settle on one."}

NOTE_ITEM = {
    "type": "object",
    "properties": {
        "id": {"type": "string", "description": "Give it to rewrite an existing note; leave it out for a new one."},
        "in": {"type": "string", "enum": ["repo", "session"], "description": "repo (default): a code file. session: a markdown file in the session folder."},
        "file": {"type": "string", "description": "Repo-relative path of a file you wrote or changed; with in: session, the path from the session folder (Plan.md, design/load.md)."},
        "heading": {"type": "string", "description": "in: session only: the heading the card sits under, instead of line."},
        "line": {"type": "integer", "description": "The line the note is about (1-based, the file as it is now)."},
        "kind": {"type": "string", "enum": ["why", "decision", "core", "risk", "data", "yours", "note"], "description": "What the card is; replaces weight."},
        "who": {"type": "string", "description": "The skill writing it (session-plan, session-design, session-executor), or user for the user's decision."},
        "title": {"type": "string", "description": "3-8 words, shown when the note is folded."},
        "weight": {"type": "string", "enum": ["minor", "core", "attention"], "description": "minor: safe to skim; core: the main logic; attention: a risk, a guess or something left out."},
        "flags": {"type": "array", "items": {"type": "string", "enum": ["behavior", "api", "data", "error", "test", "perf", "security", "todo"]}, "description": "Up to 2."},
        "text": {"type": "string", "description": "1-3 sentences: why, not what."},
        "links": {"type": "array", "items": {"type": "string"}, "description": "Ids of notes this one leads to."},
    },
    "required": ["file", "text"],
}
NOTE_TOOL = {
    "name": "note",
    "description": "Leave short cards: on code you wrote (why a line is there, a risk, a guess, something left out), and, with in: session, on a heading of Plan.md, design/ or Implementation.md (why a step, a design choice, the user's decision). Follow the session-notes skill for when and how many. Before batch_ready, also give brief and order. Only the main agent calls it.",
    "inputSchema": {
        "type": "object",
        "properties": {
            "notes": {"type": "array", "items": NOTE_ITEM, "description": "New or rewritten notes."},
            "remove": {"type": "array", "items": {"type": "string"}, "description": "Ids of notes to drop (a stale note you will not rewrite)."},
            "brief": {"type": "string", "description": "3-5 sentences: what this step does. Give it at REVIEW."},
            "order": {"type": "array", "items": {"type": "object", "properties": {"file": {"type": "string"}, "why": {"type": "string"}}, "required": ["file"]}, "description": "The step's files in the order to read them, each with a few words on why. Give it at REVIEW."},
            "waive": {"type": "string", "description": "Only when the user said \"skip notes\": why. batch_ready then needs no notes for this step."},
            "check": {"type": "string", "description": "One trace question about the key behavior of the batch under review now, for the Review tick. Give it at REVIEW."},
            "step": {"type": "string", "description": "The step, for example P5/S1; default: the step in focus in Plan.md."},
            "session": SESSION_PROP,
        },
    },
}

# Same schemas as the Claude Code plugin (skills/agent-turn/hooks/register.tsx).
TOOLS = [
    {
        "name": "update_plan",
        "description": "Report this turn's task list for the session workflow pane. Call it when work starts (items, step, stage) and when an item finishes (advance: true, or done_all: true). Only the main agent calls it. A failed call never stops the work.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "items": {"type": "array", "items": {"type": "string"}, "description": "The turn's task list, short lines. Give it on the first call of a turn; leave it out on later calls."},
                "now": {"type": "integer", "description": "Item N (1-based) is the current one; default 1."},
                "done": {"type": "array", "items": {"type": "integer"}, "description": "Items (1-based) that are done."},
                "advance": {"type": "boolean", "description": "Tick the current item and start the next."},
                "done_all": {"type": "boolean", "description": "Tick every item."},
                "list": {"type": "boolean", "description": "Also print the task list (the answer is one line without it)."},
                "step": {"type": "string", "description": "The step you are on, for example P2/S3. Give it on the first call of a turn."},
                "stage": {"type": "string", "enum": ["PLAN", "SPEC", "BUILD", "REVIEW", "DEBUG", "CLOSE"], "description": "Its stage. Give it on the first call of a turn. PLAN, with no step, while planning."},
                "event": {"type": "string", "description": "What just happened, for the stage rules (go, task_done, move_done, undo, done, fail, batch_ready, approved, commit, closed)."},
                "more_batches": {"type": "boolean", "description": "With event commit: another batch is still to review, so the step stays at REVIEW."},
                "summary": {"type": "string", "description": "With event done: what the step built, one sentence. The tool writes the journal line from it."},
                "tests": {"type": "string", "description": "With event done: the test result, such as \"12/12 tests\"."},
                "guide": {"type": "string", "description": "With event batch_ready, when the session has cognitune guides on: the guide link, or \"skip\" when the user said \"skip guide\"."},
                "help": {"type": "string", "description": "Get the instructions for a topic again, or one this stage did not give (plan, spec, build, review, close, decisions, journal, ...). An unknown name lists them."},
                "session": SESSION_PROP,
            },
        },
    },
    {
        "name": "wrap_up",
        "description": "End a turn that waits on the user: one recap line and the 2-5 short options the user would type next (they become buttons). Call it before the reply. Only the main agent calls it.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "recap": {"type": "string", "description": "One line: what this turn did."},
                "next": {"type": "array", "items": {"type": "string"}, "description": "What the user can say next, 2-5 short options."},
                "tests": {"type": "string", "description": "The test result, as text (optional)."},
                "session": {"type": "string", "description": "The session name, whole. Needed only when the folder does not settle on one."},
            },
            "required": ["recap", "next"],
        },
    },
    NOTE_TOOL,
    {
        "name": "session",
        "description": "Which session this chat follows, as /agent-turn does in Claude Code. list: the sessions here, numbered, with progress. use: follow one (a number from list, a name or part of one; none clears). cd: follow the sessions folder at or above a path. status: the followed session's step, stage and this chat's last turn. The pick holds for this chat's later calls.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["list", "use", "cd", "status"], "description": "What to do; default status."},
                "name": {"type": "string", "description": "use: a number from list, a session name, a part that fits one name, or none."},
                "path": {"type": "string", "description": "cd: a folder (absolute, ~/..., or relative to the server's folder); leave out to stop following one."},
            },
        },
    },
]


def _strs(v):
    return [str(x) for x in v] if isinstance(v, list) else [v] if isinstance(v, str) and v else []


def _ints(v):
    vals = v if isinstance(v, list) else [] if v is None else [v]
    return [str(x) for x in vals if isinstance(x, int) and not isinstance(x, bool)]


def tool_argv(name, a):
    """agent_turn.py arguments for a tool call (same mapping as the plugin's turnArgs)."""
    if name == "note":
        payload = {k: a[k] for k in ("notes", "remove", "brief", "order", "route", "waive", "check") if k in a}
        step = ["--step", a["step"]] if isinstance(a.get("step"), str) and a["step"] else []
        return ["note", "--json", json.dumps(payload), *step]
    if name == "wrap_up":
        argv = ["wrap", f"--recap={a.get('recap', '')}"] + [f"--next={n}" for n in _strs(a.get("next"))]
        if isinstance(a.get("tests"), str) and a["tests"]:
            argv.append(f"--tests={a['tests']}")
        return argv
    argv = ["plan"]
    for n in _ints(a.get("now"))[:1]:
        argv += ["--now", n]
    for n in _ints(a.get("done")):
        argv += ["--done", n]
    if a.get("advance") is True:
        argv.append("--advance")
    if a.get("done_all") is True:
        argv.append("--done-all")
    if a.get("list") is True:
        argv.append("--list")
    if a.get("more_batches") is True:
        argv.append("--more-batches")
    for key in ("step", "stage", "event", "guide", "summary", "tests"):
        if isinstance(a.get(key), str) and a[key]:
            argv += [f"--{key}", a[key]]
    if isinstance(a.get("help"), str) and a["help"]:
        argv += ["--topic", a["help"]]
    items = _strs(a.get("items"))
    return argv + (["--", *items] if items else [])


def where(session, env, pick=None):
    """(cwd to resolve from, session name or None). A chat's pick comes before SESSION_DIR,
    which may name a session folder itself; a `session` argument still wins over the pick's session."""
    if pick:
        return Path(pick["root"]), session or pick.get("session")
    folder = env.get("SESSION_DIR")
    if not folder:
        return Path.cwd(), session
    path = Path(folder).expanduser().resolve()
    if not session and (path / "Plan.md").exists():
        for parent in path.parents:
            if parent.name == "sessions" and parent.parent.name == ".claude":
                return parent.parent.parent, path.relative_to(parent).as_posix()
    return path, session


def call_tool(name, a, env=None, thread=None):
    """(text, is_error) of one tool call; `thread` is the chat id from the call's `_meta`, when it has one."""
    env = os.environ if env is None else env
    if name not in ("update_plan", "wrap_up", "note", "session"):
        return f"unknown tool {name!r}", True
    a = a if isinstance(a, dict) else {}
    chat = thread or agent_turn.conversation_of(env)
    if name == "session":
        return session_tool(a, env, chat)
    pick = current_pick(env, chat)
    cwd, session = where(a.get("session") if isinstance(a.get("session"), str) and a.get("session") else None, env, pick)
    argv = tool_argv(name, a)
    head = argv[:1] + (["--session", session] if session else [])
    if thread:
        head += ["--conversation", thread]
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = agent_turn.main(head + argv[1:], cwd=cwd, env=env)
    if code != 0:
        return (err.getvalue() or out.getvalue()).strip() or f"agent-turn: exit {code}", True
    return without_path(out.getvalue()), False


def without_path(text):
    """The CLI's first line, `agent-turn <session path>`, is for the plugin; the agent does not need it."""
    lines = text.strip().splitlines()
    if lines and lines[0].startswith("agent-turn /"):
        lines = lines[1:]
    return "\n".join(lines).strip()


# --- the session tool -------------------------------------------------------


def picks_path(env):
    home = env.get("SESSION_WORKFLOW_HOME") or os.path.join(env.get("HOME") or os.path.expanduser("~"), ".session-workflow")
    return Path(home) / PICKS_FILE


def load_picks(env):
    """{chat id: {"root", "session", "at"}}; {} when the file is missing or unreadable."""
    try:
        data = json.loads(picks_path(env).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    return {k: v for k, v in data.items() if isinstance(v, dict) and isinstance(v.get("root"), str)
            and (v.get("session") is None or isinstance(v.get("session"), str))}


def save_pick(env, chat, pick):
    """Set (or with None, drop) one chat's pick; the newest MAX_PICKS chats stay."""
    picks = load_picks(env)
    picks.pop(chat, None)
    if pick:
        picks[chat] = {**pick, "at": agent_turn.now_utc()}
    keep = sorted(picks, key=lambda c: picks[c].get("at") or "", reverse=True)[:MAX_PICKS]
    path = picks_path(env)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({c: picks[c] for c in keep}, indent=2) + "\n", encoding="utf-8")


def current_pick(env, chat):
    """This chat's pick while its folder (and session) still exist; a stale one is dropped."""
    if chat == "unknown":
        return None
    pick = load_picks(env).get(chat)
    if not pick:
        return None
    base = Path(pick["root"]) / ".claude" / "sessions"
    if base.is_dir() and (not pick.get("session") or (base / pick["session"] / "Plan.md").exists()):
        return pick
    save_pick(env, chat, None)
    return None


def root_of(path, home=None):
    """The nearest folder at or above `path` that has .claude/sessions/, or None.

    Stops before $HOME and /, as agent_turn.resolve does: Claude Code keeps its own
    ~/.claude/sessions, which is not a session workspace.
    """
    home = home or Path.home()
    for d in (path, *path.parents):
        if d == home or d == Path(d.anchor):
            break
        if (d / ".claude" / "sessions").is_dir():
            return d
    return None


def list_root(env, pick):
    return Path(pick["root"]) if pick else root_of(where(None, env)[0].resolve())


def progress(session_dir):
    """(done, total) steps over Plan.md and PlanDone.md; a dropped step counts as done."""
    marks = []
    for name in ("Plan.md", "PlanDone.md"):
        try:
            marks += STEP_LINE.findall((session_dir / name).read_text(encoding="utf-8"))
        except OSError:
            pass
    return sum(m in "xX-" for m in marks), len(marks)


def session_rows(root, picked):
    """The numbered lines `list` prints, and the names in the same order."""
    names = agent_turn.session_names(root)
    lines = []
    for i, n in enumerate(names, 1):
        d = root / ".claude" / "sessions" / n
        done, total = progress(d)
        focus = agent_turn.focus_step(d) or "-"
        try:
            changed = datetime.date.fromtimestamp((d / "Journal.md").stat().st_mtime).isoformat()
        except OSError:
            changed = "-"
        mark = "●" if n == picked else " "
        lines.append(f"{mark} {i}. {n}  {done}/{total} steps  focus {focus}  changed {changed}")
    return lines, names


def match_name(names, word):
    """(name, None) for a number, a whole name or a part that fits one; (None, why) otherwise."""
    word = word.strip().strip("/")
    if word.isdigit():
        i = int(word)
        return (names[i - 1], None) if 1 <= i <= len(names) else (None, f"no session number {i}")
    if word in names:
        return word, None
    fits = [n for n in names if word.lower() in n.lower()]
    if len(fits) == 1:
        return fits[0], None
    return None, (f"{word!r} fits several sessions: {', '.join(fits)}" if fits else f"no session fits {word!r}")


def session_tool(a, env, chat):
    """(text, is_error) of the session tool."""
    action = a.get("action") if isinstance(a.get("action"), str) and a.get("action") else "status"
    pick = current_pick(env, chat)
    if action in ("use", "cd") and chat == "unknown":
        return ("agent-turn: this chat has no id here, so a pick cannot be kept; "
                "pass session on each update_plan, wrap_up and note call instead."), True
    if action == "cd":
        raw = a.get("path") if isinstance(a.get("path"), str) else ""
        if not raw.strip():
            save_pick(env, chat, None)
            return "agent-turn: no folder followed; sessions resolve from this folder again.", False
        path = Path(os.path.expanduser(raw.strip()))
        path = (path if path.is_absolute() else Path.cwd() / path).resolve()
        root = root_of(path)
        if root is None:
            return f"agent-turn: no .claude/sessions at or above {path}", True
        base = root / ".claude" / "sessions"
        inside = next((d for d in (path, *path.parents) if (d / "Plan.md").exists() and base in d.parents), None)
        session = inside.relative_to(base).as_posix() if inside else None
        save_pick(env, chat, {"root": str(root), "session": session})
        lines, _ = session_rows(root, session)
        head = f"agent-turn: following {base}" + (f", session {session}" if session else "")
        return "\n".join([head, *lines]), False
    root = list_root(env, pick)
    if root is None:
        return "agent-turn: no .claude/sessions in this folder or above; use cd <path> first.", True
    picked = pick.get("session") if pick else None
    lines, names = session_rows(root, picked)
    if action == "list":
        return "\n".join([f"agent-turn: sessions in {root / '.claude' / 'sessions'}", *lines]
                         or ["no sessions"]), False
    if action == "use":
        word = a.get("name") if isinstance(a.get("name"), str) else ""
        if word.strip().lower() == "none":
            save_pick(env, chat, {"root": str(root), "session": None} if pick else None)
            return "agent-turn: no session picked for this chat.", False
        name, why = match_name(names, word) if word.strip() else (None, "say which session (a number from list or a name)")
        if not name:
            return "\n".join([f"agent-turn: {why}", *lines]), True
        save_pick(env, chat, {"root": str(root), "session": name})
        return f"agent-turn: this chat follows {name}.\n" + status_text(root, name, env, chat), False
    if action != "status":
        return f"agent-turn: unknown action {action!r} (list, use, cd, status)", True
    cwd, session = where(None, env, pick)
    try:
        sessions_dir, name = agent_turn.resolve(cwd.resolve(), session)
    except agent_turn.Stop as e:
        return "\n".join([f"agent-turn: {e}; pick one with use <n>.", *lines]), True
    return status_text(sessions_dir.parent.parent, name, env, chat), False


def status_text(root, name, env, chat):
    """The followed session at a glance, then this chat's last turn."""
    d = root / ".claude" / "sessions" / name
    step = agent_turn.focus_step(d)
    done, total = progress(d)
    if step:
        facts = agent_turn.plan_md_facts(d / "Plan.md", step)
        status, _ = hook.step_status(d, step)
        mode = facts.get("mode") or {"loop": "loop"}.get(facts.get("pace"), "pair")
        head = f"[{name}] {step} {facts.get('type') or 'build'} · {mode} | Status: {status or '-'}"
    else:
        head = f"[{name}] no step in focus"
    argv = ["show", "--session", name] + (["--conversation", chat] if chat != "unknown" else [])
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
        agent_turn.main(argv, cwd=root, env=env)
    return "\n".join([head, f"{done}/{total} steps done", out.getvalue().strip()])


def thread_of(params):
    """Codex's chat id: `_meta.threadId` of a tools/call, when it is a non-empty string."""
    meta = params.get("_meta")
    thread = meta.get("threadId") if isinstance(meta, dict) else None
    return thread if isinstance(thread, str) and thread.strip() else None


def handle(msg, env=None):
    """The response to one JSON-RPC message; None for a notification."""
    if not isinstance(msg, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "invalid request"}}
    method, mid = msg.get("method"), msg.get("id")
    if "id" not in msg:  # notifications/initialized and any other notification
        return None
    params = msg.get("params")
    params = params if isinstance(params, dict) else {}
    if method == "initialize":
        result = {"protocolVersion": params.get("protocolVersion") or PROTOCOL,
                  "capabilities": {"tools": {"listChanged": False}},
                  "serverInfo": {"name": "agent-turn", "version": "1.0.0"}}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        try:
            text, is_error = call_tool(params.get("name"), params.get("arguments") or {}, env, thread_of(params))
        except Exception as e:  # a failed call never stops the agent's work
            text, is_error = f"agent-turn: {e}", True
        result = {"content": [{"type": "text", "text": text}], "isError": is_error}
    else:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"method not found: {method}"}}
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def main(stdin=None, stdout=None, env=None):
    if stdin is None:
        sys.stdin.reconfigure(errors="replace")  # a bad byte must not end the loop
    stdin, stdout = stdin or sys.stdin, stdout or sys.stdout
    for line in stdin:
        if not line.strip():
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}}
        else:
            try:
                reply = handle(msg, env)
            except Exception as e:  # one bad message never stops the server
                mid = msg.get("id") if isinstance(msg, dict) else None
                reply = {"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": f"internal error: {e}"}}
        if reply is not None:
            stdout.write(json.dumps(reply) + "\n")
            stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
