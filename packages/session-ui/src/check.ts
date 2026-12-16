import { countable, driftCheck, formatDrift, warnings } from "./shared/drift.js";
import { formatCoverage } from "./shared/requirements.js";
import { BadRequest, Workspace, findRoot } from "./server/paths.js";
import { coverageFor, pairedStepIn, readCore, sessionReader, stepFiles } from "./server/session.js";
import { PAIR_DUE_DAYS, pairedStepLine, parsePlan } from "./shared/plan.js";

export const CHECK_HELP = `session-ui check - requirement coverage or mechanical drift of one session

Usage: session-ui check --session <name> [--root <dir>] [--drift [--strict]] [--json]

  Default: reports Requirements.md ids that no step covers (steps marked [-] cover nothing)
  and steps whose covers: line names an id that does not exist.
  Exit code 1 when either list is non-empty, 0 otherwise (also 0 with no Requirements.md).

  --drift: reports mechanical drift instead: Journal.md lines with no [YYYY-MM-DD HH:MM] or
  an unknown type, sub-bullets and trailing counters like [3/5], Plan.md steps with no type
  or an old one (steps in a numbered phase), a Mode line (or old Pace line) it cannot read, more than one [~]
  step, and a filled Implementation.md with no Status: line. Exit code 1 when any is found. Legacy journal
  lines (off-format but written before today, so append-only and never fixable; an undated line
  takes the date of the next dated line below it) are listed once under "info:" and do not
  change the exit code. An old type such as design: written today is an issue.
  Plan shape warnings are listed under "warnings:": a step over 80 words (covers: ids not
  counted), a header over 150 words before the first ## heading, a ## section that is not
  Contents or a Phase, a step's design: link to a missing file or heading, a phase with no
  [ ] or [~] step left, a [build] step in focus with no Implementation.md entry, and both
  Design.md and Implementation.md present. They do not change the exit code unless --strict
  is given. A session still on the old names Design.md / DesignDone.md (read as a fallback)
  gets an info note: align the session to rename them.

  Both modes end with one info line: the last step you paired on across every session's
  Journal.md (a code line saying "paired (N moves)" with N >= 1, or an old "hole owned"),
  marked "due" past ${PAIR_DUE_DAYS} days.

  --session <name>  Session folder under .claude/sessions (required)
  --root <dir>      Workspace that holds .claude/sessions (default: the current folder, else
                    the nearest parent with .claude/sessions, below $HOME)
  --drift           Run the drift checks instead of the coverage check
  --strict          With --drift: plan shape warnings also give exit code 1
  --json            Print the result as JSON
  -h, --help        Show this help`;

/** Runs `session-ui check` on argv (after "check"); returns the exit code and the text to print. */
export function runCheck(argv: string[], cwd = process.cwd()): { code: number; out: string; err?: boolean } {
  let root = "";
  let session = "";
  let json = false;
  let drift = false;
  let strict = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") return { code: 0, out: CHECK_HELP };
    if (a === "--json") json = true;
    else if (a === "--drift") drift = true;
    else if (a === "--strict") strict = true;
    else if (a === "--root" || a === "--session") {
      const v = argv[++i];
      if (v === undefined) return { code: 2, out: `${a} needs a value\n\n${CHECK_HELP}`, err: true };
      if (a === "--root") root = v;
      else session = v;
    } else return { code: 2, out: `unknown option: ${a}\n\n${CHECK_HELP}`, err: true };
  }
  if (!session) return { code: 2, out: `--session is required\n\n${CHECK_HELP}`, err: true };
  const ws = new Workspace(root || findRoot(cwd));
  let dir: string;
  try {
    dir = ws.sessionDir(session);
  } catch (e) {
    if (e instanceof BadRequest) return { code: 2, out: `${e.message} (root ${ws.root})`, err: true };
    throw e;
  }
  const paired = pairedStepIn(ws);
  // "Due" is advice for a session where the user pairs; batch and loop have no paired steps by choice.
  const mode = parsePlan(readCore(dir, "Plan.md")).mode;
  const pairedLine = mode === "pair" ? `\n${pairedStepLine(paired)}` : "";
  if (drift) {
    const sf = stepFiles(dir);
    const issues = driftCheck({
      journal: readCore(dir, "Journal.md"),
      plan: readCore(dir, "Plan.md"),
      design: readCore(dir, sf.file),
      stepFiles: sf,
      readFile: sessionReader(dir),
    });
    const code = countable(issues).length || (strict && warnings(issues).length) ? 1 : 0;
    return { code, out: json ? JSON.stringify({ session, issues, lastPairedStep: paired }, null, 2) : `${formatDrift(session, issues)}${pairedLine}` };
  }
  const res = coverageFor(dir);
  const code = res.uncovered.length || res.unknown.length ? 1 : 0;
  if (json) return { code, out: JSON.stringify({ session, ...res, lastPairedStep: paired }, null, 2) };
  if (!res.hasRequirements) return { code, out: `coverage: ${session} has no Requirements.md; nothing to check${pairedLine}` };
  return { code, out: `${formatCoverage(session, res)}${pairedLine}` };
}
