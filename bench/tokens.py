#!/usr/bin/env python3
"""Where the tokens of bench/run.py went.

  python3 bench/tokens.py <folder of run.py --out> [<folder> ...] [--json out.json]

Totals (input, cache, output, cost) are the ones Claude Code reports for each session. The split of the output by
what was written is an estimate: each tool call and message gets a share of the reported output by its length,
after the reported thinking tokens are set apart. Tokens of skill text are estimated at 4 characters each.
"""
import argparse
import collections
import json
import pathlib
import re
import statistics as st

PARTS = ["code and tests", "commands", "replies", "thinking", "plan", "design topics", "step designs", "journal", "session setup", "cards", "stage reports"]


def kind_of(path):
    """The part of the workflow a written file belongs to; None for a path that says nothing."""
    p = path.strip("'\"")
    name = p.rsplit("/", 1)[-1]
    if name.startswith("Plan"):
        return "plan"
    if name.startswith("Implementation"):
        return "step designs"
    if name.startswith("Journal"):
        return "journal"
    if name in ("Session.md", "CLAUDE.md", "Requirements.md"):
        return "session setup"
    if re.search(r"(^|/)design/", p):
        return "design topics"
    return None


def shell_parts(cmd):
    """Splits a shell command by the file each here-document writes; the rest is judged by the files it names."""
    out = collections.Counter()
    at = 0
    for m in re.finditer(r"^(?P<head>.*?<<-?\s*'?\"?(?P<tag>\w+)'?\"?.*)\n(?P<body>[\s\S]*?)\n\s*(?P=tag)\s*$", cmd, re.M):
        head, body = m["head"], m["body"]
        if m.start() > at:
            out[rest_kind(cmd[at:m.start()])] += m.start() - at
        to = re.search(r">>?\s*(\S+)", head.split("<<")[0]) or re.search(r">>?\s*(\S+)", head.split("<<", 1)[1])
        size = m.end() - m.start()
        if to:
            out[kind_of(to[1]) or ("commands" if to[1].endswith(".sh") else "code and tests")] += size
        else:  # a script on stdin that edits files: judged by the files it names
            k = rest_kind(body)
            out["code and tests" if k == "commands" and re.search(r"\.(py|md)\b", head + body) else k] += size
        at = m.end()
    if cmd[at:].strip():
        out[rest_kind(cmd[at:])] += len(cmd) - at
    return out


def rest_kind(text):
    if re.search(r"\b(git (add|commit)|unittest|pytest)\b", text) and ".md" not in text:
        return "commands"
    ks = [k for k in (kind_of(p) for p in re.findall(r"[\w./$~-]+\.md\b", text)) if k]
    writes = re.search(r">>|>\s*\S+\.md|sed -i|write\(|write_text|printf", text)
    return collections.Counter(ks).most_common(1)[0][0] if ks and writes else "commands"


def call_parts(name, inp):
    size = len(json.dumps(inp, ensure_ascii=False))
    if name.endswith("__note"):
        return {"cards": size}
    if name.startswith("mcp__agent-turn__"):
        return {"stage reports": size}
    if name in ("Write", "Edit", "MultiEdit"):
        return {kind_of(inp.get("file_path", "")) or "code and tests": size}
    if name == "Bash":
        return shell_parts(inp.get("command", ""))
    return {"commands": size}


def session(path):
    chars, skills, result, calls = collections.Counter(), 0, None, collections.Counter()
    skill_calls, plan_calls, turns = set(), set(), 0
    for line in open(path):
        d = json.loads(line)
        if d["type"] == "assistant":
            for c in d["message"]["content"]:
                if c["type"] == "text":
                    chars["replies"] += len(c["text"])
                elif c["type"] == "tool_use":
                    calls[c["name"].split("__")[-1]] += 1
                    chars.update(call_parts(c["name"], c["input"]))
                    if c["name"] == "Skill" or (re.search(r"/skills/|/topics/|--topic", json.dumps(c["input"])) and c["name"] in ("Read", "Bash")):
                        skill_calls.add(c["id"])
                    if c["name"].endswith("__update_plan"):
                        plan_calls.add(c["id"])
        elif d["type"] == "user" and isinstance(d["message"]["content"], list):
            for c in d["message"]["content"]:
                if c.get("type") != "tool_result":
                    continue
                size = len(c["content"] if isinstance(c["content"], str) else "".join(x.get("text", "") for x in c["content"] or []))
                # update_plan also hands out instructions; its plain answers are a few lines.
                if c.get("tool_use_id") in skill_calls or (c.get("tool_use_id") in plan_calls and size > 1200):
                    skills += size
        elif d["type"] == "result":
            result = d
            turns += d["num_turns"]  # a session that waited for a subagent has more than one result
    u = collections.Counter()
    for m in result["modelUsage"].values():
        for k in ("inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "thinkingTokens", "costUSD"):
            u[k] += m.get(k, 0)
    said = u["outputTokens"] - u["thinkingTokens"]
    total = sum(chars.values()) or 1
    parts = {k: said * chars[k] / total for k in PARTS}
    parts["thinking"] = u["thinkingTokens"]
    return {
        "new input": u["inputTokens"] + u["cacheCreationInputTokens"], "cache read": u["cacheReadInputTokens"], "output": u["outputTokens"],
        "cost": u["costUSD"], "turns": turns, "skill text read": skills / 4, "calls": dict(calls), "parts": parts,
    }


def run(folder):
    res = json.loads((folder / "result.json").read_text())
    ss = [session(folder / f"{s['task']}.jsonl") for s in res["sessions"]]
    out = {k: sum(s[k] for s in ss) for k in ("new input", "cache read", "output", "cost", "turns", "skill text read")}
    out["seconds"] = sum(s["seconds"] for s in res["sessions"])
    out["parts"] = {k: sum(s["parts"][k] for s in ss) for k in PARTS}
    last = res["sessions"][-1]["hidden"]
    out["hidden passed"] = sum(h["ran"] - len(h["failed"]) for h in last.values())
    out["hidden total"] = sum(h["ran"] for h in last.values())
    out["sessions"] = len(ss)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folders", nargs="+", type=pathlib.Path)
    ap.add_argument("--json", type=pathlib.Path)
    a = ap.parse_args()
    sides = {}
    for f in a.folders:
        for d in sorted(f.glob("*-*/result.json")):
            side = d.parent.name.rsplit("-", 1)[0]
            sides.setdefault(f"{f.name}/{side}", []).append(run(d.parent))
    keys = ["new input", "cache read", "output", "skill text read", "cost", "turns", "seconds", "hidden passed", "hidden total"]
    for name, rs in sides.items():
        print(f"\n{name}: {len(rs)} runs, sessions {[r['sessions'] for r in rs]}")
        for k in keys:
            v = [r[k] for r in rs]
            print(f"  {k:16} mean {st.mean(v):>12,.2f}   from {min(v):,.2f} to {max(v):,.2f}")
        for k in PARTS:
            v = [r["parts"][k] for r in rs]
            print(f"    {k:16} {st.mean(v):>8,.0f}   from {min(v):,.0f} to {max(v):,.0f}")
    if a.json:
        a.json.write_text(json.dumps(sides, indent=1))


if __name__ == "__main__":
    main()
