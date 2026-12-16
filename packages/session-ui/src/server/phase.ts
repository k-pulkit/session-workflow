import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { commitRefs, cutBatches, HASH, STAGED, type Batch, type Commit, type CommitFile, type StepCommits } from "../shared/batches.js";
import type { Phase, Step } from "../shared/plan.js";
import { isInside, type Workspace } from "./paths.js";
import { designFor, planModels, read } from "./session.js";
import { readStepNotes } from "./notes.js";
import { weightCounts, type GuideWeight } from "../shared/guide.js";

/** Read-only git in `repo`; no shell, so an argument is never parsed as a command. "" when git fails. */
function git(repo: string, args: string[]): string {
  try {
    // Literal pathspecs and unquoted paths, so a file name is only ever itself; a timeout so one slow call cannot hang the server.
    return execFileSync("git", ["-c", "core.quotePath=false", "--literal-pathspecs", "-C", repo, "--no-pager", ...args], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  } catch {
    return "";
  }
}

const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();

/**
 * The git repos a step's commits may be in, best first: the repo the step names, every repo on the plan's
 * `Repos:` / `Repo:` line (paths under the workspace root), then the repo holding the session folder.
 */
function reposFor(ws: Workspace, dir: string, step: Step | undefined, planText: string): string[] {
  const line = /^\s*(?:\*\*)?Repos?:(?:\*\*)?(.*)$/m.exec(planText)?.[1] ?? "";
  const named = [step?.repo, ...[...line.matchAll(/`([^`]+)`/g)].map((m) => m[1])];
  const repos = named.flatMap((n) => {
    if (!n) return [];
    const p = resolve(ws.root, n);
    return isInside(ws.root, p) && isDir(p) && git(p, ["rev-parse", "--git-dir"]) ? [p] : [];
  });
  const own = git(dir, ["rev-parse", "--show-toplevel"]).trim();
  return [...new Set(own ? [...repos, own] : repos)];
}

/** The full hash of a commit, or "" when `h` is not a hash or names no commit in the repo. */
function verify(repo: string, h: string): string {
  if (!HASH.test(h)) return "";
  return git(repo, ["rev-parse", "--verify", "--quiet", `${h}^{commit}`]).trim();
}

/** Files of `git ... --numstat` output. */
function numstat(stat: string): CommitFile[] {
  const files: CommitFile[] = [];
  for (const line of stat.split("\n")) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    // "-" counts mark a binary file.
    if (m) files.push({ path: m[3], add: Number(m[1]) || 0, del: Number(m[2]) || 0 });
  }
  return files;
}

function commit(repo: string, full: string): Commit {
  const out = git(repo, ["show", "--no-renames", "--diff-merges=first-parent", "--numstat", "--format=%s%x00%b%x00", full]);
  const [subject = "", body = "", stat = ""] = out.split("\0");
  return { hash: full, subject: subject.trim(), body: body.trim(), files: numstat(stat) };
}

/** Commits a step's outcome names, oldest first. A range `a..b` is read as plans write it: a and b included. */
function commitsOf(repo: string, text: string, stamped: string[] = []): Commit[] {
  const hashes: string[] = [];
  for (const ref of commitRefs(text)) {
    const from = verify(repo, ref.from);
    if (!from) continue;
    hashes.push(from);
    const to = ref.to ? verify(repo, ref.to) : "";
    // shortcut: at most 200 commits per range, first-parent only; enough for a phase's step ranges.
    if (to) hashes.push(...git(repo, ["log", "--first-parent", "--max-count=200", "--reverse", "--format=%H", `${from}..${to}`]).split("\n").filter((h) => HASH.test(h)));
  }
  // Stamped hashes are hashes for sure: checked directly (an all-digit one would fail commitRefs' prose test).
  for (const h of stamped) {
    const v = /^[0-9a-f]{7,40}$/.test(h) ? verify(repo, h) : "";
    if (v) hashes.push(v);
  }
  return [...new Set(hashes)].map((h) => commit(repo, h));
}

export interface PhaseStep extends StepCommits {
  marker: string;
  outcome: string;
  /** The step's `### BUILD notes` from Implementation.md or ImplementationDone.md. */
  notes: string[];
  repo: string;
  /** The agent's notes on this step (design/notes.md), counted; absent when the step has none. */
  guide?: { brief: string; counts: Record<GuideWeight, number>; order: string[] };
}

export interface PhaseCommits {
  phases: { number: number; title: string; done: number; total: number }[];
  phase: number | null;
  steps: PhaseStep[];
  batches: Batch[];
}

/** Every numbered phase of Plan.md and PlanDone.md, in number order; a phase in both files is joined. */
function allPhases(dir: string): Phase[] {
  const { plan, done } = planModels(dir);
  const by = new Map<number, Phase>();
  for (const p of [...done.phases, ...plan.phases]) {
    if (p.number === null) continue;
    const old = by.get(p.number);
    by.set(p.number, old ? { ...old, steps: [...old.steps, ...p.steps] } : p);
  }
  return [...by.values()].sort((a, b) => a.number! - b.number!);
}

function guideOf(dir: string, phase: number, step: string): Pick<PhaseStep, "guide"> {
  let sn;
  try {
    sn = readStepNotes(dir, `P${phase}/S${step}`);
  } catch {
    return {}; // a step id the notes file name cannot hold
  }
  return sn ? { guide: { brief: sn.brief, counts: weightCounts(sn.notes.filter((n) => n.in !== "session")), order: sn.order.map((o) => o.file) } } : {};
}

/** The commits of one phase, per step and cut into review batches. Without `phase`: the last phase with a done step. */
export function phaseCommits(ws: Workspace, session: string, phase?: number): PhaseCommits {
  const dir = ws.sessionDir(session);
  const phases = allPhases(dir);
  // Default: the phase of the step in focus, else the last phase with a done step.
  const pick = phase
    ?? phases.find((p) => p.steps.some((s) => s.marker === "focus"))?.number
    ?? [...phases].reverse().find((p) => p.steps.some((s) => s.marker === "done"))?.number ?? phases[0]?.number ?? null;
  const ph = phases.find((p) => p.number === pick);
  const planText = read(join(dir, "Plan.md"));
  const design = designFor(dir);
  const entries = [...design.current.entries, ...design.done];
  const steps: PhaseStep[] = (ph?.steps ?? []).map((s) => {
    // The first repo where the outcome's hashes resolve (a multi-repo session's step may name none).
    // The outcome's hashes, plus the commits the agent stamped into the step's notes: a step under review has
    // no outcome line yet, and that is when the user reads it.
    const stamped = s.step ? readStepNotes(dir, `P${ph!.number}/S${s.step}`)?.commits ?? [] : [];
    const text = s.outcome?.text ?? "";
    const tried = reposFor(ws, dir, s, planText).map((r) => ({ r, c: commitsOf(r, text, stamped) }));
    const hit = tried.find((t) => t.c.length) ?? tried[0];
    const repo = hit?.r ?? "";
    return {
      phase: ph!.number!, step: s.step, title: s.title, marker: s.marker, outcome: s.outcome?.text ?? "", repo,
      notes: entries.filter((e) => e.phase === ph!.number && e.step === s.step).flatMap((e) => e.buildNotes),
      commits: hit?.c ?? [],
      ...(s.step ? guideOf(dir, ph!.number!, s.step) : {}),
    };
  });
  // Batches follow the agent's reading order where the step has one; files it did not list keep git's order after them.
  const sortFiles = (st: PhaseStep, files: CommitFile[]) => {
    const order = st.guide?.order ?? [];
    const rank = (path: string) => (order.indexOf(path) + 1 || order.length + 1);
    return order.length ? files.map((f, i) => ({ f, i })).sort((x, y) => rank(x.f.path) - rank(y.f.path) || x.i - y.i).map((x) => x.f) : files;
  };
  for (const st of steps) for (const c of st.commits) c.files = sortFiles(st, c.files);
  // The step in focus's staged files, not committed yet, come first as one more batch. Session files are left out,
  // as in notes.ts's changed files.
  const batches = cutBatches(steps);
  const focus = steps.find((s) => s.marker === "focus");
  // shortcut: the staged batch reads only the step's resolved repo; upgrade when a multi-repo session needs it.
  const staged = focus?.repo ? numstat(git(focus.repo, ["diff", "--cached", "--no-renames", "--numstat"])).filter((f) => !f.path.includes(".claude/")) : [];
  if (focus && staged.length) batches.unshift({ id: STAGED, phase: focus.phase, step: focus.step, hash: STAGED, subject: "Staged, not committed", files: sortFiles(focus, staged) });
  return {
    phases: phases.map((p) => ({ number: p.number!, title: p.title, done: p.steps.filter((s) => s.marker === "done").length, total: p.steps.length })),
    phase: ph?.number ?? null,
    steps,
    batches,
  };
}
