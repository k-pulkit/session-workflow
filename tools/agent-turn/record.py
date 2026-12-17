"""The session record the tool writes itself, from what the agent reports.

Each job checks its file first and writes all of it or nothing. When it cannot tell what to do safely, it
writes nothing and returns a line that hands that one edit back to the agent ("I could not ...: <why>. Do it
yourself (topic <name>)."), so the report still goes through and the work is never blocked.
"""

import datetime
import re
from pathlib import Path

EMPTY = "_Empty — pick a step; its SPEC lands here once you answer it._"


def _ids(step):
    return re.fullmatch(r"P(\w+)/S(\w+)", step, re.I).groups()


def _now():
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M")


def _read(path):
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return None


def _write(path, before, text):
    """Write `text` unless the file changed since it was read as `before`. True when written."""
    if _read(path) != before:
        return False
    path.write_text(text, encoding="utf-8")
    return True


def _back(what, why, topic):
    return f"I could not {what}: {why}. Do it yourself (topic {topic})."


# --- Implementation.md -------------------------------------------------------

def _entry(lines, step):
    """(start, end) of the step's entry in Implementation.md's lines, or None."""
    phase, no = _ids(step)
    head = re.compile(rf"^##\s+(?:\d{{4}}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+{phase}\s*/\s*Step\s+{no}\b", re.I)
    start = next((i for i, line in enumerate(lines) if head.match(line)), None)
    if start is None:
        return None
    end = next((i for i in range(start + 1, len(lines)) if re.match(r"^#{1,2}\s", lines[i])), len(lines))
    return start, end


def set_status(session_dir, step, status):
    """Sets the step's `Status:` line in Implementation.md. None, or a hand-back line."""
    path = session_dir / "Implementation.md"
    text = _read(path)
    lines = (text or "").splitlines()
    span = _entry(lines, step)
    what = f"set Status: {status} in Implementation.md"
    if span is None:
        return _back(what, f"no \"## Phase / Step\" entry for {step}", "files")
    start, end = span
    at = next((i for i in range(start + 1, end) if re.match(r"^\s*(?:\*\*)?Status(?:\*\*)?\s*:", lines[i])), None)
    if at is None:
        at = next((i + 1 for i in range(start + 1, end) if re.match(r"^\s*Repos?\s*:", lines[i], re.I)), start + 1)
        lines.insert(at, f"Status: {status}")
    elif lines[at].split(":", 1)[1].strip() == status:
        return None
    else:
        lines[at] = f"Status: {status}"
    return None if _write(path, text, "\n".join(lines) + "\n") else _back(what, "the file changed while I wrote it", "files")


def archive(session_dir, step, status):
    """Appends the step's entry to ImplementationDone.md under a dated heading and empties Implementation.md."""
    path, done = session_dir / "Implementation.md", session_dir / "ImplementationDone.md"
    text = _read(path)
    lines = (text or "").splitlines()
    span = _entry(lines, step)
    what = "archive the design to ImplementationDone.md and empty Implementation.md"
    if span is None:
        return _back(what, f"no \"## Phase / Step\" entry for {step}", "files")
    start, end = span
    entry = lines[start:end]
    while entry and not entry[-1].strip():
        entry.pop()
    heading = re.sub(r"^##\s+(?:\d{4}-\d\d-\d\d\s*[—–-]+\s*)?", f"## {_now()[:10]} — ", entry[0])
    body = [f"Status: {status}" if re.match(r"^\s*(?:\*\*)?Status(?:\*\*)?\s*:", line) else line for line in entry[1:]]
    old = _read(done)
    if old is not None and heading.split(" — ", 1)[1] in old:
        return _back(what, "ImplementationDone.md already has an entry for this step", "files")
    prefix = old if old is not None else f"# ImplementationDone — {session_dir.name}\n"
    added = prefix.rstrip("\n") + "\n\n" + "\n".join([heading, *body]) + "\n"
    rest = lines[:start] + lines[end:]
    while rest and not rest[-1].strip():
        rest.pop()
    if not any(re.match(r"^##\s", line) for line in rest) and EMPTY not in rest:
        rest += ["", EMPTY]
    if _read(path) != text:
        return _back(what, "Implementation.md changed while I wrote it", "files")
    done.write_text(added, encoding="utf-8")
    path.write_text("\n".join(rest) + "\n", encoding="utf-8")
    return None


# --- Plan.md -----------------------------------------------------------------

def _phase(lines, step):
    """(heading index, end index) of the step's phase in Plan.md, or None. Only `## Phase N` headings count."""
    phase, _ = _ids(step)
    start = next((i for i, line in enumerate(lines)
                  if re.match(rf"^##\s+(?:\*\*)?(?:\d{{4}}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+{phase}\b", line, re.I)), None)
    if start is None:
        return None
    end = next((i for i in range(start + 1, len(lines)) if re.match(r"^#{1,2}\s", lines[i])), len(lines))
    return start, end


def _step_line(lines, span, step):
    _, no = _ids(step)
    return next((i for i in range(*span) if re.match(rf"^\s*- \[[ ~xX-]\]\s+Step\s+{no}\b", lines[i], re.I)), None)


def _tasks(lines, at, end):
    """Indices of the task lines under the step line at `at`: indented `- [ ] 1.2 ...` lines until the next step."""
    out = []
    for i in range(at + 1, end):
        if re.match(r"^\s*- \[[ ~xX-]\]\s+Step\s+\w+", lines[i], re.I):
            break
        if re.match(r"^\s+- \[[ ~xX-]\]\s+\d+(?:[a-z]\d*)?\.\d+\b", lines[i], re.I):
            out.append(i)
    return out


def tick_tasks(session_dir, step, which):
    """Ticks the step's open tasks: "first" (the one in progress, else the next) or "all"; the next open one becomes [~].

    Returns (ids ticked, hand-back line or None).
    """
    path = session_dir / "Plan.md"
    text = _read(path)
    lines = (text or "").splitlines()
    span = _phase(lines, step)
    at = span and _step_line(lines, span, step)
    if at is None:
        return [], _back("tick the task in Plan.md", f"no line for {step}", "plan-edits")
    tasks = _tasks(lines, at, span[1])
    open_ = [i for i in tasks if re.search(r"- \[[ ~]\]", lines[i])]
    if not open_:
        return [], None
    order = sorted(open_, key=lambda i: "- [~]" not in lines[i])  # the one in progress first
    hit = order[:1] if which == "first" else order
    ids = []
    for i in hit:
        lines[i] = re.sub(r"- \[[ ~]\]", "- [x]", lines[i], count=1)
        ids.append(re.search(r"\]\s+(\S+)", lines[i]).group(1))
    rest = [i for i in open_ if i not in hit]
    if rest and not any("- [~]" in lines[i] for i in rest):
        lines[rest[0]] = lines[rest[0]].replace("- [ ]", "- [~]", 1)
    if not _write(path, text, "\n".join(lines) + "\n"):
        return [], _back("tick the task in Plan.md", "the file changed while I wrote it", "plan-edits")
    return ids, None


def check_off(session_dir, step, outcome):
    """Sets the step to [x] with `Outcome <date>: <outcome>`; moves a phase with no open step to PlanDone.md.

    Returns a list of hand-back lines (empty when all is done).
    """
    path = session_dir / "Plan.md"
    text = _read(path)
    lines = (text or "").splitlines()
    span = _phase(lines, step)
    at = span and _step_line(lines, span, step)
    if at is None:
        return [_back("check off the step in Plan.md", f"no line for {step}", "close")]
    line = lines[at].replace("- [~]", "- [x]", 1).replace("- [ ]", "- [x]", 1).rstrip()
    if "Outcome" not in line:
        line += ("" if line.endswith(".") else ".") + f" Outcome {_now()[:10]}: {outcome}"
    lines[at] = line
    start, end = span
    if any(re.match(r"^\s*- \[[ ~]\]\s+Step\s", lines[i], re.I) for i in range(start, end)):
        return [] if _write(path, text, "\n".join(lines) + "\n") else [_back("check off the step", "Plan.md changed", "close")]
    # The phase is finished: it moves to PlanDone.md whole.
    block = lines[start:end]
    while block and not block[-1].strip():
        block.pop()
    rest = lines[:start] + lines[end:]
    done_path = session_dir / "PlanDone.md"
    old = _read(done_path)
    note = []
    if old is None:
        old = f"# PlanDone — {session_dir.name}\n\nThe append-only archive of finished phases.\n"
        note.append("PlanDone.md is new: add its line to the session index (.claude/CLAUDE.md), right after Plan.md.")
    if _read(path) != text:
        return [_back("check off the step", "Plan.md changed while I wrote it", "close")]
    done_path.write_text(old.rstrip("\n") + "\n\n" + "\n".join(block) + "\n", encoding="utf-8")
    path.write_text("\n".join(rest).rstrip("\n") + "\n", encoding="utf-8")
    return ["The phase is finished and moved to PlanDone.md.", *note]


# --- Journal.md ----------------------------------------------------------------

def journal_line(session_dir, step, repo, summary, tests, how):
    """Appends the step's `code` line. None, or a hand-back line."""
    phase, no = _ids(step)
    summary = " ".join(summary.split()).rstrip(".;")
    tests = " ".join(tests.split()).rstrip(".;")
    where = f"({repo}) " if repo and repo != "." else ""
    line = f"- [{_now()}] code: {where}Phase {phase}/Step {no} [build] done: {summary}; {tests}; {how}."
    path = session_dir / "Journal.md"
    text = _read(path)
    if text is None:
        return _back("write the journal line", "no Journal.md", "close")
    if re.search(rf"code: (?:\([^)]*\) )?Phase {phase}/Step {no} \[build\] done", text):
        return None  # already written (a second "done" after a fix)
    if not _write(path, text, text.rstrip("\n") + "\n" + line + "\n"):
        return _back("write the journal line", "Journal.md changed while I wrote it", "close")
    return None


def where(session_dir, step):
    """One line: the step's lines in Plan.md and Implementation.md, so the agent reads only those. "" when unknown."""
    parts = []
    lines = (_read(session_dir / "Plan.md") or "").splitlines()
    span = _phase(lines, step)
    at = span and _step_line(lines, span, step)
    if at is not None:
        tasks = _tasks(lines, at, span[1])
        parts.append(f"Plan.md:{at + 1}-{(tasks[-1] if tasks else at) + 1}")
    span = _entry((_read(session_dir / "Implementation.md") or "").splitlines(), step)
    if span:
        parts.append(f"Implementation.md:{span[0] + 1}-{span[1]}")
    if not parts:
        return ""
    return (f"{step} is at {', '.join(parts)}: read only those lines (offset and limit), and search the rest "
            "(the step's design: section heading; Journal.md: its last lines, or grep \"decision:\"). Never read a whole "
            "Plan.md, PlanDone.md, Journal.md or ImplementationDone.md.")
