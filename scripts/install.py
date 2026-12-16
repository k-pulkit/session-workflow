#!/usr/bin/env python3
"""Install the session workflow from this repo into ~/.claude, ~/.agents/skills or a skills folder.

Targets (``--targets``, a comma list, default ``claude``; ``--target`` is the same option):

  claude    everything below, into ~/.claude (Claude Code)
  codex     the session-* skills into ~/.agents/skills, the agent-turn MCP server in
            ~/.codex/config.toml and the notes-rule hooks (hook.py) in ~/.codex/hooks.json
  copilot   the same skills; the server in ~/.copilot/mcp-config.json and VS Code's user
            mcp.json (Copilot Chat); the hooks in ~/.copilot/hooks/agent-turn.json
  cursor    the same skills; nothing else (add the server by hand)
  agents    codex, cursor and copilot
  all       claude and agents
  <folder>  the session-* skills only, into that skills folder (written as a path: ./skills)

An agent's own files are written only when its folder exists.

The agent-turn scripts (workflow_next, agent_turn, agent_turn_mcp, hook) are
installed once per machine: ~/.claude/tools/agent-turn/ when Claude Code is
installed (the claude target in this run, or an agent_turn.py already there),
else ~/.agents/tools/agent-turn/. The skills, the MCP servers and the hooks all
point there. ``<agent-turn>`` in the skill text becomes that folder's absolute
path in every target; outside claude, ``<session-core>`` becomes the
installed session-core skill's. Copies an older install left in a target's
session-core/scripts/ (listed in its manifest) are zipped into its backups and
then removed: the one exception to "nothing is ever deleted".

For claude the script copies:

  skills/session-*/   -> ~/.claude/skills/session-*/
  skills/agent-turn/  -> ~/.claude/skills/agent-turn/ (the Claude Code plugin)
  tools/session-ui/   -> ~/.claude/tools/session-ui/
  tools/agent-turn/   -> ~/.claude/tools/agent-turn/
  AGENTS.md           -> ~/.claude/skills/session-core/SKILL.md (body under the
                         repo's frontmatter)
  scripts/claude-block.md -> a marked block inside ~/.claude/CLAUDE.md (Claude
                         Code's file; sure to load): a pointer to session-core and
                         the few rules that must hold on every turn
  an allow rule       -> ~/.claude/settings.json, so an `agent_turn.py` call
                         (tools/agent-turn) costs no permission prompt

The rules go in between ``<!-- session-workflow:start -->`` and
``<!-- session-workflow:end -->``. On the first run the inline
"# Session Workflow (global default)" section is wrapped in those markers;
every other section of the user's CLAUDE.md is kept. (An ``@~/...`` import
was tried first, but Claude Code asks permission for imports outside the
project, so the rules could silently fail to load.)

Safety rules:
  * Nothing is ever deleted, except the old session-core/scripts/ copies above,
    after their backup. Files that exist only in ~/.claude are reported.
  * Every file about to be overwritten goes into a zip backup first.
  * Our files are always replaced, also one edited since the last install (its
    hash matches neither the repo copy nor the manifest): that is named in the
    output, and the edited version is in the backup zip.
  * --dry-run prints what would change and writes nothing.

Usage:
  python3 scripts/install.py --dry-run
  python3 scripts/install.py
  python3 scripts/install.py --targets all
  python3 scripts/install.py --targets claude,codex
  python3 scripts/install.py --targets ~/some/skills
"""

import argparse
import datetime
import difflib
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

AGENTS = ("codex", "cursor", "copilot")  # they read ~/.agents/skills
REPO = Path(__file__).resolve().parent.parent
MANIFEST_NAME = ".session-workflow-install.json"
START = "<!-- session-workflow:start -->"
END = "<!-- session-workflow:end -->"
SECTION_HEADING = "# Session Workflow (global default)"
RULES_KEY = "AGENTS.md#session-workflow"
OLD_RULES_KEY = "CLAUDE.md#session-workflow"  # manifests written before the rename
RULES_SOURCE = "scripts/claude-block.md"  # the CLAUDE.md block
CORE = "session-core"
CORE_BODY = "AGENTS.md"  # the shared rules: session-core's body
CORE_SCRIPTS = ("workflow_next.py", "agent_turn.py", "agent_turn_mcp.py", "hook.py")  # tools/agent-turn/, installed once
TOPICS = "topics"  # tools/agent-turn/topics/*.md: the instructions update_plan brings, installed beside the scripts
SCRIPTS_TOKEN = "<agent-turn>"  # in skill text: the folder of the one installed copy of CORE_SCRIPTS
OLD_SCRIPTS = "session-core/scripts"  # where installs before the one-copy layout put CORE_SCRIPTS
SETTINGS = "settings.json"
AGENT_TURN = "tools/agent-turn/agent_turn.py"
TOOL_DIRS = ("session-ui", "agent-turn")
PLUGIN = "agent-turn"
OLD_PLUGIN = "session-turn"  # the plugin's name before the rename; never removed, only reported
SKIP_PARTS = {"__pycache__", ".pytest_cache", "node_modules"}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def tools_home(home: Path, claude_root: Path, kinds) -> Path:
    """The folder of the one installed copy of the agent-turn scripts."""
    claude_tools = claude_root / "tools" / "agent-turn"
    if "claude" in kinds or (claude_tools / "agent_turn.py").exists():
        return claude_tools
    return home / ".agents" / "tools" / "agent-turn"


def with_scripts_path(rel: str, data: bytes, scripts_dir: Path) -> bytes:
    """A skill's .md with `<agent-turn>` made the absolute scripts folder; other files unchanged."""
    if not rel.endswith(".md") or SCRIPTS_TOKEN.encode() not in data:
        return data
    return data.decode("utf-8").replace(SCRIPTS_TOKEN, scripts_dir.resolve().as_posix()).encode("utf-8")


def planned_files(repo: Path, scripts_dir: Path = None) -> dict:
    """Map each target path (relative to ~/.claude) to its source bytes; `<agent-turn>` points at `scripts_dir`."""
    out = {}
    for skill in sorted([*(repo / "skills").glob("session-*"), repo / "skills" / PLUGIN]):
        for f in sorted(skill.rglob("*")):
            if f.is_file() and not SKIP_PARTS & set(f.parts):
                out[(Path("skills") / f.relative_to(repo / "skills")).as_posix()] = f.read_bytes()
    for name in TOOL_DIRS:
        for f in sorted((repo / "tools" / name).rglob("*")):
            if f.is_file() and not SKIP_PARTS & set(f.parts):
                out[(Path("tools") / f.relative_to(repo / "tools")).as_posix()] = f.read_bytes()
    core = repo / "skills" / CORE / "SKILL.md"
    if core.exists():
        out.update(core_files(repo, core.read_text(encoding="utf-8")))
    if scripts_dir is not None:
        out = {rel: with_scripts_path(rel, data, scripts_dir) if rel.startswith(("skills/", f"tools/agent-turn/{TOPICS}/")) else data
               for rel, data in out.items()}
    return out


def core_files(repo: Path, skill_md: str) -> dict:
    """session-core's SKILL.md: the repo's frontmatter + AGENTS.md. Its scripts are installed once (tools_home)."""
    m = re.match(r"---\n.*?\n---\n", skill_md, re.S)
    if not m:
        raise SystemExit(f"skills/{CORE}/SKILL.md has no frontmatter")
    body = (repo / CORE_BODY).read_text(encoding="utf-8")
    return {f"skills/{CORE}/SKILL.md": (m.group(0) + "\n" + body).encode("utf-8")}


def read_manifest(root: Path) -> dict:
    path = root / MANIFEST_NAME
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    except ValueError:
        return {}


def old_copies(root: Path, prefix: str) -> list:
    """The CORE_SCRIPTS an older install wrote under `prefix` (relative to `root`): listed in its manifest, still there."""
    manifest = read_manifest(root)
    rels = [f"{prefix}/{name}" for name in CORE_SCRIPTS]
    return [rel for rel in rels if rel in manifest and (root / rel).is_file()]


def remove_old(root: Path, rels: list) -> None:
    """Delete the old copies (already in the backup zip); an emptied scripts/ folder and its __pycache__ go too."""
    folders = set()
    for rel in rels:
        (root / rel).unlink(missing_ok=True)
        folders.add((root / rel).parent)
    for folder in folders:
        cache = folder / "__pycache__"
        if cache.is_dir() and not [p for p in folder.iterdir() if p != cache]:
            shutil.rmtree(cache)
        if folder.is_dir() and not any(folder.iterdir()):
            folder.rmdir()


def section_end(lines: list, start: int) -> int:
    """Index of the first top-level '# ' heading after `start`, outside code fences."""
    in_fence = False
    for i in range(start + 1, len(lines)):
        stripped = lines[i].lstrip()
        if stripped.startswith("```") or stripped.startswith("~~~"):
            in_fence = not in_fence
            continue
        if not in_fence and lines[i].startswith("# "):
            return i
    return len(lines)


def split_rules(claude_md: str):
    """Split ~/.claude/CLAUDE.md into (before, rules block, after); block is None if absent."""
    lines = claude_md.splitlines()
    if START in lines and END in lines and lines.index(START) < lines.index(END):
        i, j = lines.index(START), lines.index(END)
        return lines[:i], "\n".join(lines[i + 1:j]).strip("\n") + "\n", lines[j + 1:]
    in_fence = False
    for i, line in enumerate(lines):
        if line.lstrip().startswith(("```", "~~~")):
            in_fence = not in_fence
        elif not in_fence and line.strip() == SECTION_HEADING:
            end = section_end(lines, i)
            return lines[:i], "\n".join(lines[i:end]).strip("\n") + "\n", lines[end:]
    return lines, None, []


def with_rules(claude_md: str, rules: str) -> str:
    """Return ~/.claude/CLAUDE.md with the rules block set to `rules`; other text unchanged.

    Keeps the file's own line ending (CRLF stays CRLF).
    """
    newline = "\r\n" if "\r\n" in claude_md else "\n"
    before, _, after = split_rules(claude_md)
    block = [START] + rules.strip("\n").splitlines() + [END]
    if before and before[-1].strip():
        block = [""] + block
    if after and after[0].strip():
        block = block + [""]
    return newline.join(before + block + after).strip("\r\n") + newline


def allow_rules(target: Path) -> list:
    """The permission rule for an agent-turn call, in each spelling of the path.

    The first is the one install adds: `~/...` under the home folder (as the agent types it),
    else the absolute path. The absolute form is always listed, so a rule the user added by hand
    is not doubled.
    """
    absolute = target.resolve().as_posix()
    shown = [absolute]
    try:
        shown.insert(0, "~/" + target.resolve().relative_to(Path.home().resolve()).as_posix())
    except ValueError:  # an install root outside the home folder
        pass
    return [f"Bash(python3 {path}/{AGENT_TURN} *)" for path in shown]


def allow_rule(target: Path) -> str:
    return allow_rules(target)[0]


def append_in_place(settings: str, rule: str):
    """`settings` with `rule` appended to its "allow" array, every other character kept; None if unsure."""
    m = re.search(r'"allow"\s*:\s*\[', settings)
    if not m:
        return None
    try:
        items, end = json.JSONDecoder().raw_decode(settings, m.end() - 1)
    except ValueError:
        return None
    if not items:
        return None
    body = settings[m.end():end - 1]
    lead = body[:len(body) - len(body.lstrip())] or " "  # the file's own gap between items
    last = m.end() + len(body.rstrip())
    return settings[:last] + "," + lead + json.dumps(rule, ensure_ascii=False) + settings[last:]


def with_allow_rule(settings: str, rules):
    """Return settings.json text with the allow rule in permissions.allow; every other key is kept.

    `rules` is one rule or its spellings (the first is added). Returns the text unchanged when any
    spelling is there, and None when the file is not a JSON object. The rule is inserted into the
    existing text when that gives the right result; otherwise the file is written again with a
    2-space indent.
    """
    rules = [rules] if isinstance(rules, str) else list(rules)
    try:
        data = json.loads(settings) if settings.strip() else {}
        allow = data.setdefault("permissions", {}).setdefault("allow", [])
        if any(rule in allow for rule in rules):
            return settings
        allow.append(rules[0])
    except (ValueError, AttributeError, TypeError):
        return None
    edited = append_in_place(settings, rules[0])
    try:
        if edited is not None and json.loads(edited) == data:
            return edited
    except ValueError:
        pass
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def write_atomic(dest: Path, data: bytes) -> None:
    """Replace `dest` whole (temp file in the same folder, then rename); its file mode is kept."""
    if dest.exists():
        mode = dest.stat().st_mode & 0o777
    else:
        umask = os.umask(0)
        os.umask(umask)
        mode = 0o666 & ~umask
    fd, tmp = tempfile.mkstemp(dir=dest.parent, prefix=f".{dest.name}-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.chmod(tmp, mode)
        os.replace(tmp, dest)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def plan(repo: Path, target: Path, scripts_dir: Path = None):
    """Work out every write. Returns (writes, conflicts, unchanged, live_only)."""
    manifest = read_manifest(target)
    files = planned_files(repo, scripts_dir or target / "tools" / "agent-turn")

    rules = (repo / RULES_SOURCE).read_bytes().decode("utf-8")
    claude_path = target / "CLAUDE.md"
    current = claude_path.read_bytes().decode("utf-8") if claude_path.exists() else ""
    files["CLAUDE.md"] = with_rules(current, rules).encode("utf-8")

    settings_path = target / SETTINGS
    settings = with_allow_rule(settings_path.read_text(encoding="utf-8") if settings_path.exists() else "",
                               allow_rules(target))
    if settings is None:
        print(f"  note: {SETTINGS} is not a JSON object; add the allow rule by hand: {allow_rule(target)}")
    else:
        files[SETTINGS] = settings.encode("utf-8")

    writes, conflicts, unchanged = {}, [], []
    _, live_block, _ = split_rules(current)
    rules_edited = (live_block is not None and live_block != rules.strip("\n") + "\n"
                    and sha256(live_block.encode()) != manifest.get(RULES_KEY, manifest.get(OLD_RULES_KEY)))
    for rel, data in files.items():
        dest = target / rel
        if dest.exists():
            live = dest.read_bytes()
            if live == data:
                unchanged.append(rel)
                continue
            # CLAUDE.md and settings.json are the user's own files: only the rules block can
            # conflict, and the allow rule is only ever added.
            if rel == "CLAUDE.md":
                edited = rules_edited
            else:
                edited = rel != SETTINGS and sha256(live) != manifest.get(rel)
            if edited:
                conflicts.append(rel)
        writes[rel] = data

    skill_dirs = sorted({Path(p).parts[1] for p in files if p.startswith("skills/")} | {OLD_PLUGIN})
    roots = [target / "skills" / name for name in skill_dirs] + [target / "tools" / name for name in TOOL_DIRS]
    live_only, old = [], set(old_copies(target, f"skills/{OLD_SCRIPTS}"))
    for base in roots:
        if not base.exists():
            continue
        for f in base.rglob("*"):
            rel = f.relative_to(target).as_posix()
            if f.is_file() and rel not in files and rel not in old and not SKIP_PARTS & set(f.parts):
                live_only.append(rel)
    return writes, conflicts, unchanged, sorted(live_only)


def show_diff(target: Path, rel: str, data: bytes, limit: int = 40) -> None:
    dest = target / rel
    old = dest.read_text(encoding="utf-8", errors="replace").splitlines() if dest.exists() else []
    new = data.decode(errors="replace").splitlines()
    diff = list(difflib.unified_diff(old, new, f"live/{rel}", f"repo/{rel}", n=1, lineterm=""))
    for line in diff[:limit]:
        print("    " + line)
    if len(diff) > limit:
        print(f"    ... {len(diff) - limit} more diff lines")


def backup(target: Path, rels: list, out_dir: Path = None) -> Path:
    """Zip `rels` (paths relative to `target`) into `out_dir` (default target/backups); never overwrites."""
    out_dir = out_dir or target / "backups"
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    out = out_dir / f"session-workflow-install-{stamp}.zip"
    out.parent.mkdir(parents=True, exist_ok=True)
    n = 1
    while out.exists():  # two runs in one second: never overwrite an earlier backup
        out = out_dir / f"session-workflow-install-{stamp}-{n}.zip"
        n += 1
    with zipfile.ZipFile(out, "x", zipfile.ZIP_DEFLATED) as z:
        for rel in rels:
            z.write(target / rel, arcname=rel)
    return out


# --- skills-only targets (agents, <folder>) ---------------------------------

def skill_files(repo: Path, skills_dir: Path, scripts_dir: Path = None) -> dict:
    """The session-* skills, relative to `skills_dir`, with `<session-core>` and `<agent-turn>` made absolute.

    The Claude Code plugin (skills/agent-turn) is left out: only Claude Code loads it.
    """
    core = (skills_dir / CORE).resolve().as_posix()
    out = {}
    scripts_dir = scripts_dir or Path.home() / ".agents" / "tools" / "agent-turn"
    for rel, data in planned_files(repo, scripts_dir).items():
        if not rel.startswith("skills/") or rel.startswith(f"skills/{PLUGIN}/"):
            continue
        if rel.endswith(".md"):
            data = data.decode("utf-8").replace("<session-core>", core).encode("utf-8")
        out[rel[len("skills/"):]] = data
    return out


def plan_files(root: Path, files: dict):
    """(writes, conflicts, unchanged) for `files` under `root`, guarded by root's manifest."""
    manifest = read_manifest(root)
    writes, conflicts, unchanged = {}, [], []
    for rel, data in files.items():
        dest = root / rel
        if dest.exists():
            live = dest.read_bytes()
            if live == data:
                unchanged.append(rel)
                continue
            if sha256(live) != manifest.get(rel):
                conflicts.append(rel)
        writes[rel] = data
    return writes, conflicts, unchanged


def plan_skills(repo: Path, skills_dir: Path, scripts_dir: Path = None):
    """Like plan(), for a skills-only folder. Returns (files, writes, conflicts, unchanged, live_only)."""
    files = skill_files(repo, skills_dir, scripts_dir)
    writes, conflicts, unchanged = plan_files(skills_dir, files)
    live_only, old = [], set(old_copies(skills_dir, OLD_SCRIPTS))
    for name in sorted({Path(p).parts[0] for p in files}):
        for f in (skills_dir / name).rglob("*"):
            rel = f.relative_to(skills_dir).as_posix()
            if f.is_file() and rel not in files and rel not in old and not SKIP_PARTS & set(f.parts):
                live_only.append(rel)
    return files, writes, conflicts, unchanged, sorted(live_only)


def tool_files(repo: Path, scripts_dir: Path) -> dict:
    """The agent-turn scripts and topics, for a scripts folder outside ~/.claude."""
    src = repo / "tools" / "agent-turn"
    out = {name: (src / name).read_bytes() for name in CORE_SCRIPTS if (src / name).exists()}
    for f in sorted((src / TOPICS).glob("*.md")):
        rel = f"{TOPICS}/{f.name}"
        out[rel] = with_scripts_path(rel, f.read_bytes(), scripts_dir)
    return out


# --- agent-turn MCP server registration (target agents) ---------------------

MCP_NAME = "agent-turn"
CODEX_APPROVE = "approve"  # Codex's per-server approval mode: auto, prompt, writes or approve
CODEX_ENTRY = ("command", "args", "default_tools_approval_mode")  # the keys install writes; any other is the user's
COPILOT_TIP = ("Copilot CLI has no file setting to auto-approve MCP tools: start it with --allow-tool=agent-turn, "
               "or answer its first agent-turn prompt with \"Yes, and don't ask again\".")
CODEX_HEADER = re.compile(r'^\s*\[\s*mcp_servers\s*\.\s*(?:"agent-turn"|agent-turn)\s*(?:\]|\.)')


def with_codex_server(text: str, script: str):
    """config.toml text with [mcp_servers.agent-turn] set; every other table kept. None if unsure.

    The server's tools are auto-approved (`default_tools_approval_mode = "approve"`, checked with
    Codex CLI 0.177: without it, `codex exec` cancels every agent-turn call).
    """
    try:
        import tomllib  # Python 3.11+
    except ImportError:  # older Python: the caller prints "add it by hand"
        return None
    try:
        old = tomllib.loads(text).get("mcp_servers", {}).get(MCP_NAME)
    except tomllib.TOMLDecodeError:
        return None
    if isinstance(old, dict) and set(old) - set(CODEX_ENTRY):  # the user's own env or settings: never drop them
        return None
    out, at, skipping, pending = [], None, False, []
    for line in text.splitlines():
        if line.lstrip().startswith("["):  # a table header: ours (and its subtables) are replaced
            out += pending  # comments and blank lines after our last key belong to what follows
            pending = []
            skipping = bool(CODEX_HEADER.match(line))
            if skipping and at is None:
                at = len(out)
        if not skipping:
            out.append(line)
        elif not line.strip() or line.lstrip().startswith("#"):
            pending.append(line)
        else:
            pending = []
    out += pending
    block = [f"[mcp_servers.{MCP_NAME}]", 'command = "python3"', f"args = [{json.dumps(script)}]",
             f'default_tools_approval_mode = "{CODEX_APPROVE}"']
    if at is None:
        while out and not out[-1].strip():
            out.pop()
        out += ([""] if out else []) + block
    else:
        out[at:at] = block + ([""] if at < len(out) and out[at].strip() else [])
    new = "\n".join(out) + "\n"
    try:
        got = tomllib.loads(new).get("mcp_servers", {}).get(MCP_NAME)
    except tomllib.TOMLDecodeError:  # e.g. the server also set by a dotted key elsewhere
        return None
    if got != {"command": "python3", "args": [script], "default_tools_approval_mode": CODEX_APPROVE}:
        return None
    return text if new == text else new


def with_copilot_server(text: str, script: str):
    """mcp-config.json text with mcpServers.agent-turn set; every other key kept. None if not a JSON object."""
    try:
        data = json.loads(text) if text.strip() else {}
    except ValueError:
        return None
    if not isinstance(data, dict) or not isinstance(data.setdefault("mcpServers", {}), dict):
        return None
    entry = {"type": "local", "command": "python3", "args": [script], "tools": ["*"]}
    if data["mcpServers"].get(MCP_NAME) == entry:
        return text
    data["mcpServers"][MCP_NAME] = entry
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def with_vscode_server(text: str, script: str):
    """VS Code's user mcp.json text with servers.agent-turn set; every other key kept. None if not plain JSON
    (a file with comments is skipped: rewriting it would drop them)."""
    try:
        data = json.loads(text) if text.strip() else {}
    except ValueError:
        return None
    if not isinstance(data, dict) or not isinstance(data.setdefault("servers", {}), dict):
        return None
    entry = {"type": "stdio", "command": "python3", "args": [script]}
    if data["servers"].get(MCP_NAME) == entry:
        return text
    data["servers"][MCP_NAME] = entry
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def vscode_user_dirs(home: Path) -> list:
    """[(label, VS Code's user settings folder)]: stable always (skipped when missing), Insiders when present."""
    if sys.platform == "darwin":
        base = home / "Library" / "Application Support"
    elif sys.platform.startswith("win"):
        base = Path(os.environ.get("APPDATA") or home / "AppData" / "Roaming")
    else:
        base = home / ".config"
    out = [("VS Code", base / "Code" / "User")]
    if (base / "Code - Insiders" / "User").is_dir():
        out.append(("VS Code Insiders", base / "Code - Insiders" / "User"))
    return out


def mcp_configs(home: Path, script: str, chosen=AGENTS) -> list:
    """[(agent, config path, new text or None, note)] for each chosen agent the server is registered with."""
    out = []
    agents = [("Codex", home / ".codex/config.toml", with_codex_server),
              ("Copilot CLI", home / ".copilot/mcp-config.json", with_copilot_server)]
    agents += [(label, folder / "mcp.json", with_vscode_server) for label, folder in vscode_user_dirs(home)]
    for agent, path, merge in agents:
        if ("codex" if agent == "Codex" else "copilot") not in chosen:  # VS Code's file is Copilot Chat's
            continue
        if not path.parent.is_dir():
            out.append((agent, path, None, f"skipped: {path.parent} not found ({agent} not installed)"))
            continue
        text = path.read_text(encoding="utf-8") if path.exists() else ""
        new = merge(text, script)
        if new is None:
            out.append((agent, path, None, "skipped: could not read the file safely; add the agent-turn server by hand"))
        elif new == text:
            out.append((agent, path, None, "unchanged"))
        else:
            out.append((agent, path, new, "update" if path.exists() else "new"))
    return out


# --- notes-rule hooks (hook.py) for Codex and Copilot CLI ----------------------

# (Codex event, Copilot event, hook.py mode, Codex matcher)
HOOK_EVENTS = (("PostToolUse", "postToolUse", "post", "Bash|apply_patch|Edit|Write"),
               ("PreToolUse", "preToolUse", "pre", "Bash|apply_patch|Edit|Write"),
               ("Stop", "agentStop", "stop", None),
               ("UserPromptSubmit", "userPromptSubmitted", "prompt", None))


def hook_command(script: str, mode: str, agent: str) -> str:
    """The hook's shell command. `|| true`: a missing or broken hook.py must never refuse a tool call
    (Copilot denies the call on a non-zero exit); stdout still reaches the agent."""
    return f"python3 {shlex.quote(script)} {mode} --agent {agent} || true"


def is_ours(cmd, mode: str, agent: str) -> bool:
    """A hook.py command for this mode and agent, from any install path or older form (it is replaced)."""
    return isinstance(cmd, str) and "hook.py" in cmd and f" {mode} --agent {agent}" in cmd


def with_codex_hooks(text: str, script: str):
    """~/.codex/hooks.json text with hook.py on four events; every other hook kept. None if not the expected shape.

    Only our entry is replaced inside its group; the group's matcher is set only when it holds nothing
    else, and extra hook.py entries for the same mode are dropped.
    """
    try:
        data = json.loads(text) if text.strip() else {}
    except ValueError:
        return None
    if not isinstance(data, dict) or not isinstance(data.setdefault("hooks", {}), dict):
        return None
    for event, _, mode, matcher in HOOK_EVENTS:
        groups = data["hooks"].setdefault(event, [])
        if not isinstance(groups, list) or not all(isinstance(g, dict) and isinstance(g.get("hooks", []), list) for g in groups):
            return None
        hook = {"type": "command", "command": hook_command(script, mode, "codex")}
        found = False
        for g in list(groups):
            hooks = g.get("hooks", [])
            mine = [h for h in hooks if isinstance(h, dict) and is_ours(h.get("command"), mode, "codex")]
            if not mine:
                continue
            if found:  # a duplicate from an earlier install: drop it, and its group when nothing is left
                g["hooks"] = [h for h in hooks if h not in mine]
                if not g["hooks"]:
                    groups.remove(g)
                continue
            found = True
            first = hooks.index(mine[0])
            g["hooks"] = [hook if i == first else h for i, h in enumerate(hooks) if i == first or h not in mine]
            if len(g["hooks"]) == 1:  # ours alone: the matcher is ours too
                if matcher:
                    g["matcher"] = matcher
                else:
                    g.pop("matcher", None)
        if not found:
            groups.append({**({"matcher": matcher} if matcher else {}), "hooks": [hook]})
    new = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    return text if text.strip() and json.loads(text) == data else new


def with_copilot_hooks(text: str, script: str):
    """~/.copilot/hooks/agent-turn.json text with hook.py on four events; other entries kept. None if unsure."""
    try:
        data = json.loads(text) if text.strip() else {"version": 1}
    except ValueError:
        return None
    if not isinstance(data, dict) or not isinstance(data.setdefault("hooks", {}), dict):
        return None
    for _, event, mode, _ in HOOK_EVENTS:
        entries = data["hooks"].setdefault(event, [])
        if not isinstance(entries, list) or not all(isinstance(e, dict) for e in entries):
            return None
        entry = {"type": "command", "bash": hook_command(script, mode, "copilot"), "timeoutSec": 30}
        mine = [i for i, e in enumerate(entries) if is_ours(e.get("bash"), mode, "copilot")]
        if not mine:
            entries.append(entry)
        else:  # the first is replaced, duplicates dropped
            entries[:] = [entry if i == mine[0] else e for i, e in enumerate(entries) if i == mine[0] or i not in mine]
    new = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    return text if text.strip() and json.loads(text) == data else new


def hook_configs(home: Path, script: str, chosen=AGENTS) -> list:
    """[(agent, hooks file, new text or None, note)], like mcp_configs, for hook.py's notes rules."""
    out = []
    for agent, rel, merge in (("Codex", ".codex/hooks.json", with_codex_hooks),
                              ("Copilot CLI", ".copilot/hooks/agent-turn.json", with_copilot_hooks)):
        if ("codex" if agent == "Codex" else "copilot") not in chosen:
            continue
        path = home / rel
        if not (home / rel.split("/")[0]).is_dir():
            out.append((agent, path, None, f"skipped: {home / rel.split('/')[0]} not found ({agent} not installed)"))
            continue
        text = path.read_text(encoding="utf-8") if path.exists() else ""
        new = merge(text, script)
        if new is None:
            out.append((agent, path, None, "skipped: could not read the file safely; add the hooks by hand"))
        elif new == text:
            out.append((agent, path, None, "unchanged"))
        else:
            out.append((agent, path, new, "update" if path.exists() else "new"))
    return out


# --- main --------------------------------------------------------------------

def parse_targets(value: str, home: Path, claude_root: Path) -> tuple:
    """([(kind, folder)], chosen agents) from the --targets list. The agents share one skills folder."""
    roots, agents = [], []
    for item in [v.strip() for v in value.split(",") if v.strip()]:
        name = item.lower()
        if name in ("claude", "all"):
            roots.append(("claude", claude_root))
        if name in (*AGENTS, "agents", "all"):
            agents += [name] if name in AGENTS else AGENTS
            roots.append(("agents", home / ".agents" / "skills"))
        elif name != "claude":
            if not re.search(r"[/\\~]", item) and item not in (".", ".."):  # a typo must not become a folder
                raise ValueError(f"unknown target {item!r}: use claude, {', '.join(AGENTS)}, all, or a skills folder written as a path (./{item})")
            roots.append(("folder", Path(item).expanduser()))
    if not roots:
        raise ValueError("--targets is empty")
    return list(dict.fromkeys(roots)), set(agents)


def report(root: Path, writes: dict, conflicts: list, unchanged: list, live_only: list, dry_run: bool,
           removals=()) -> None:
    print(f"{root}: {len(writes)} to write, {len(unchanged)} unchanged, {len(conflicts)} edited here, "
          f"{len(live_only)} live-only (left alone)" + (f", {len(removals)} old copies to remove" if removals else ""))
    for rel in sorted(writes):
        tag = "replace" if rel in conflicts else ("new" if not (root / rel).exists() else "update")
        print(f"  {tag:8} {rel}")
        if dry_run and tag != "new":
            show_diff(root, rel, writes[rel])
    for rel in live_only:
        print(f"  live-only {rel}")
    for rel in removals:
        print(f"  remove   {rel} (old copy; backed up first)")


def apply(root: Path, writes: dict, manifest: dict, backup_dir: Path, removals=()) -> None:
    """Back up what will be overwritten or removed, write every file, remove the old copies, then the manifest."""
    existing = [rel for rel in writes if (root / rel).exists()] + list(removals)
    if existing and (root / MANIFEST_NAME).exists():
        existing.append(MANIFEST_NAME)
    if existing:
        print(f"Backup: {backup(root, existing, backup_dir)}")
    for rel, data in writes.items():
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(dest, data)
        if rel.endswith((".py", ".sh")):
            os.chmod(dest, 0o755)
    remove_old(root, list(removals))
    root.mkdir(parents=True, exist_ok=True)
    (root / MANIFEST_NAME).write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n", encoding="utf-8")


# ---- the session-ui dashboard (packages/session-ui) ----

DASHBOARD = "packages/session-ui"
LOCK_MARK = "node_modules/.session-workflow-lock"  # the lock file's hash at the last npm install
BUILD_INPUTS = ("src", "web", "package.json", "package-lock.json", "tsconfig.json", "vite.config.ts", "tsup.config.ts")
DEP_FILES = ("package.json", "package-lock.json")  # a change in either means npm install
BUILD_OUTPUTS = ("dist/cli.js", "dist/web/index.html")
BUILD_MARK = "dist/.session-workflow-build"  # the build inputs' hash at the last build the installer saw


def run_cmd(argv, cwd=None):
    """Run a command; (exit code, output). A missing program is exit 127. Tests replace this."""
    argv = [shutil.which(argv[0]) or argv[0], *argv[1:]]  # npm is npm.cmd on Windows: no shell finds it
    try:
        p = subprocess.run(argv, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    except OSError as e:
        return 127, str(e)
    return p.returncode, (p.stdout or "") + (p.stderr or "")


def node_major(run) -> int:
    """Node's major version, or None when node is not installed."""
    code, out = run(["node", "--version"])
    m = re.match(r"v?(\d+)\.", out.strip()) if code == 0 else None
    return int(m.group(1)) if m else None


def linked_here(pkg: Path, which) -> bool:
    """`session-ui` on PATH resolves inside this package (npm link was run here)."""
    found = which("session-ui")
    if not found:
        return False
    try:
        Path(found).resolve().relative_to(pkg.resolve())
        return True
    except ValueError:
        return False


def linked_elsewhere(pkg: Path, which):
    """The folder of another copy of this dashboard that `session-ui` on PATH runs (an older install or a clone), or None."""
    found = which("session-ui")
    if not found or linked_here(pkg, which):
        return None
    for folder in Path(found).resolve().parents:
        try:
            if json.loads((folder / "package.json").read_text(encoding="utf-8")).get("name") == "session-ui":
                return folder
        except (OSError, ValueError, AttributeError):
            continue
    return None


def _inputs(p: Path) -> list:
    """A build input's files: itself, or a folder's files without node_modules and dotfiles (.DS_Store)."""
    if p.is_file():
        return [p]
    if not p.is_dir():
        return []
    return sorted(f for f in p.rglob("*") if f.is_file() and "node_modules" not in f.parts
                  and not any(part.startswith(".") for part in f.relative_to(p).parts))


def _newest(paths) -> float:
    newest = 0.0
    for p in paths:
        for f in _inputs(p):
            newest = max(newest, f.stat().st_mtime)
    return newest


def deps_hash(pkg: Path) -> str:
    """package.json and package-lock.json together: what npm install installs from."""
    return sha256(b"\0".join((pkg / n).read_bytes() if (pkg / n).is_file() else b"" for n in DEP_FILES))


def build_hash(pkg: Path) -> str:
    """One hash over the build inputs' paths and text: a touched but unchanged file does not count."""
    h = hashlib.sha256()
    for name in BUILD_INPUTS:
        for f in _inputs(pkg / name):
            h.update(f.relative_to(pkg).as_posix().encode() + b"\0" + f.read_bytes() + b"\0")
    return h.hexdigest()


def needs_build(pkg: Path) -> bool:
    """Missing output, else the inputs' hash against the last one recorded; with none recorded, file times."""
    outs = [pkg / o for o in BUILD_OUTPUTS]
    if any(not o.is_file() for o in outs):
        return True
    mark = pkg / BUILD_MARK
    if mark.is_file():
        return mark.read_text().strip() != build_hash(pkg)
    return _newest(pkg / i for i in BUILD_INPUTS) > min(o.stat().st_mtime for o in outs)


def dashboard_steps(pkg: Path, linked: bool) -> list:
    """The commands needed now, in order: [("install"|"build"|"link", argv)]. Empty: up to date."""
    release = not (pkg / "src").is_dir()  # a release zip ships dist, not the sources
    steps = []
    mark = pkg / LOCK_MARK
    if not mark.is_file() or mark.read_text().strip() != deps_hash(pkg):
        steps.append(("install", ["npm", "ci", "--omit=dev"] if release else ["npm", "install"]))
    if not release and needs_build(pkg):
        steps.append(("build", ["npm", "run", "build"]))
    if not linked:
        steps.append(("link", ["npm", "link"]))
    return steps


def want_dashboard(flag, linked: bool, tty: bool, ask) -> bool:
    """--dashboard / --no-dashboard, else yes when there is one already, else ask on a terminal, else no."""
    if flag is not None:
        return flag
    if linked:
        return True
    if not tty:
        return False
    try:
        answer = ask("Install the session-ui dashboard? [Y/n] ")
    except (EOFError, KeyboardInterrupt):  # Ctrl-D or Ctrl-C at the question: no, and the rest stays installed
        print()
        return False
    return answer.strip().lower() in ("", "y", "yes")


def install_dashboard(pkg: Path, steps: list, run, dry_run: bool) -> int:
    """Run (or, in a dry run, list) the steps. 0 done, 1 an install or build failed (a failed link only warns)."""
    release = not (pkg / "src").is_dir()
    if not steps:
        if not dry_run and not release and not (pkg / BUILD_MARK).is_file():
            write_atomic(pkg / BUILD_MARK, build_hash(pkg).encode() + b"\n")  # the build in place is current
        print("dashboard: up to date")
        return 0
    cmds = "; ".join(" ".join(argv) for _, argv in steps)
    if dry_run:
        print(f"dashboard: would run: {cmds}")
        return 0
    link_failed = None
    for kind, argv in steps:
        cmd = " ".join(argv)
        print(f"dashboard: {cmd} ...")
        code, out = run(argv, cwd=str(pkg))
        tail = "\n".join(out.strip().splitlines()[-5:])
        if code != 0 and kind == "link":
            link_failed = (out, tail)  # the build stands: record it below, then warn
            break
        if code != 0:
            print(f"dashboard: {cmd} failed; fix it, then run: cd {shlex.quote(str(pkg))} && {cmd}\n{tail}")
            return 1
        if kind == "install":
            write_atomic(pkg / LOCK_MARK, deps_hash(pkg).encode() + b"\n")
    if not release:  # what the build now in dist was made from (npm install may have touched the lock)
        write_atomic(pkg / BUILD_MARK, build_hash(pkg).encode() + b"\n")
    if link_failed:
        out, tail = link_failed
        sudo = " (npm's global folder is not writable: use sudo, or set npm's prefix to a folder you own)" if "EACCES" in out else ""
        print(f"dashboard: npm link failed{sudo}; run: cd {shlex.quote(str(pkg))} && npm link\n{tail}")
        return 0
    other = linked_elsewhere(pkg, shutil.which)
    if other:
        print(f"dashboard: installed, but `session-ui` still runs the copy in {other}: that one comes first on your PATH. "
              f"Remove it, or run: node {shlex.quote(str(pkg / 'dist' / 'cli.js'))}")
        return 0
    print("dashboard: installed; start it with: session-ui (if it is running now, stop it first: it is still the old one)")
    return 0


def dashboard(repo: Path, flag, dry_run: bool) -> int:
    pkg = repo / DASHBOARD
    if not (pkg / "package.json").is_file():
        return 0
    if flag is False:
        return 0
    linked = linked_here(pkg, shutil.which)
    hint = "dashboard: skipped; rerun with --dashboard to install session-ui"
    other = None if linked else linked_elsewhere(pkg, shutil.which)
    if other:
        print(f"dashboard: session-ui now runs from {other}; this install moves it to {pkg}")
    would_ask = flag is None and not linked and not other
    if would_ask and (dry_run or not sys.stdin.isatty()):  # a dry run, or no one to ask: never a question
        print(hint if not dry_run else "dashboard: a real run asks whether to install session-ui (--dashboard: yes)")
        return 0
    major = node_major(run_cmd)  # before the question, so no one says yes to a skip
    if major is None or major < 20:
        print(f"dashboard: needs Node 20+ ({'not found' if major is None else f'found {major}'}); skipped")
        return 0
    if would_ask and not want_dashboard(None, False, True, input):
        print(hint)
        return 0
    return install_dashboard(pkg, dashboard_steps(pkg, linked), run_cmd, dry_run)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dry-run", action="store_true", help="show what would change; write nothing")
    ap.add_argument("--force", action="store_true", help=argparse.SUPPRESS)  # the default now; kept so old commands still run
    ap.add_argument("--targets", "--target", default="claude", metavar="LIST",
                    help="comma list of claude, codex, cursor, copilot, all, or a skills folder (default claude)")
    dash = ap.add_mutually_exclusive_group()
    dash.add_argument("--dashboard", dest="dashboard", action="store_true", default=None,
                      help="install or update the session-ui dashboard without asking")
    dash.add_argument("--no-dashboard", dest="dashboard", action="store_false", help="leave the dashboard alone")
    ap.add_argument("--root", type=Path, help=argparse.SUPPRESS)  # claude's install root (default ~/.claude), for tests
    ap.add_argument("--repo", type=Path, default=REPO, help=argparse.SUPPRESS)
    args = ap.parse_args(argv)
    home = Path.home()
    claude_root = args.root or home / ".claude"
    try:
        targets, agents = parse_targets(args.targets, home, claude_root)
    except ValueError as e:
        ap.error(str(e))
    kinds = dict(targets)
    scripts_dir = tools_home(home, claude_root, kinds)

    jobs, conflicted = [], False  # jobs: (root, writes, manifest, backup folder, old copies to remove)
    for kind, root in targets:
        if kind == "claude":
            writes, conflicts, unchanged, live_only = plan(args.repo, root, scripts_dir)
            removals = old_copies(root, f"skills/{OLD_SCRIPTS}")
            report(root, writes, conflicts, unchanged, live_only, args.dry_run, removals)
            if any(rel.startswith(f"skills/{OLD_PLUGIN}/") for rel in live_only):
                print(f"  note: the old {OLD_PLUGIN} plugin is still in {root}/skills/{OLD_PLUGIN}; "
                      f"disable it (/plugin, {OLD_PLUGIN}@skills-dir) so only {PLUGIN} draws the pane.")
            manifest = {rel: sha256(data) for rel, data in planned_files(args.repo, scripts_dir).items()}
            rules = (args.repo / RULES_SOURCE).read_bytes().decode("utf-8").strip("\n") + "\n"
            manifest[RULES_KEY] = sha256(rules.encode())
            jobs.append((root, writes, manifest, root / "backups", removals))
        else:
            files, writes, conflicts, unchanged, live_only = plan_skills(args.repo, root, scripts_dir)
            removals = old_copies(root, OLD_SCRIPTS)
            report(root, writes, conflicts, unchanged, live_only, args.dry_run, removals)
            jobs.append((root, writes, {rel: sha256(d) for rel, d in files.items()}, root.parent / "backups", removals))
        conflicted = conflicted or bool(conflicts)

    if "claude" not in kinds:
        if scripts_dir == claude_root / "tools" / "agent-turn":  # Claude's copy serves; this run does not write ~/.claude
            stale = [n for n, data in tool_files(args.repo, scripts_dir).items()
                     if not (scripts_dir / n).exists() or (scripts_dir / n).read_bytes() != data]
            if stale:
                print(f"warning: the agent-turn scripts in {scripts_dir} are older than the repo ({', '.join(stale)}); "
                      "rerun with --targets all to refresh them.")
        else:
            files = tool_files(args.repo, scripts_dir)
            writes, conflicts, unchanged = plan_files(scripts_dir, files)
            report(scripts_dir, writes, conflicts, unchanged, [], args.dry_run)
            jobs.append((scripts_dir, writes, {rel: sha256(d) for rel, d in files.items()},
                         scripts_dir.parent.parent / "backups", []))
            conflicted = conflicted or bool(conflicts)

    if "agents" in kinds and ("claude" in kinds or (claude_root / "skills" / CORE).exists()):
        print("warning: Cursor reads both ~/.claude/skills and ~/.agents/skills, so it will list each session skill twice.")

    configs = []
    if "agents" in kinds:
        script = (scripts_dir / "agent_turn_mcp.py").resolve().as_posix()
        configs = mcp_configs(home, script, agents)
        for agent, path, _, note in configs:
            print(f"  mcp {agent}: {path}: {note}")
            if agent == "Copilot CLI" and not note.startswith("skipped"):
                print(f"  mcp {agent}: {COPILOT_TIP}")
        hooks = hook_configs(home, (scripts_dir / "hook.py").resolve().as_posix(), agents)
        for agent, path, new, note in hooks:
            print(f"  hooks {agent}: {path}: {note}")
            if agent == "Codex" and new is not None:
                print("  hooks Codex: trust the new hooks once in Codex with /hooks, or they do not run.")
        configs += hooks

    if conflicted:
        print("\nThe files marked \"replace\" were changed here since the last install, or came from somewhere else. "
              + ("They would be replaced" if args.dry_run else "They are replaced") + "; your versions go into the backup zip.")
    if args.dry_run:
        return dashboard(args.repo, args.dashboard, True)

    for root, writes, manifest, backup_dir, removals in jobs:
        if writes or removals:
            apply(root, writes, manifest, backup_dir, removals)
    changed = [(path, new) for _, path, new, _ in configs if new is not None]
    existing = [path.relative_to(home).as_posix() for path, _ in changed if path.exists()]
    if existing:
        print(f"Backup: {backup(home, existing, kinds['agents'].parent / 'backups')}")
    for path, new in changed:
        path.parent.mkdir(parents=True, exist_ok=True)  # ~/.copilot/hooks/ may not exist yet
        write_atomic(path, new.encode("utf-8"))
    print("Installed.")
    return dashboard(args.repo, args.dashboard, False)


if __name__ == "__main__":
    sys.exit(main())
