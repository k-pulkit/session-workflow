import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { allSteps, lastPairedStep, parsePlan, type PairedStep, type PlanModel } from "../shared/plan.js";
import { coverage, coveredBy, parseRequirements, type Coverage, type RequirementsModel, type StepRef } from "../shared/requirements.js";
import { alignmentCheck, countIssues, planSizeOf, type AlignCounts, type AlignIssue } from "../shared/alignment.js";
import { countDecisions, type PlanSize } from "../shared/drift.js";
import { doneTimeline, parseDesignDoc, pickStepFiles, type DesignDoc, type DesignEntry, type StepFiles } from "../shared/design.js";
import { headings, type HeadingRef } from "../shared/slug.js";
import { BadRequest, isInside, type Workspace } from "./paths.js";

/** Core files in the order the sidebar lists them. */
export const CORE_ORDER = ["Plan.md", "Requirements.md", "Implementation.md", "Design.md", "Journal.md", "Lessons.md", "reference.md", "Spec.md", "PlanDone.md", "ImplementationDone.md", "DesignDone.md"];
const SKIP_DIRS = new Set(["drafts", "learnings", "lenses", "archive", "node_modules", ".git"]);

export function read(p: string): string {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
}

/**
 * Path of a file inside a session folder (`rel` relative to it), or null when it is missing, is a
 * symlink, or resolves outside the folder. Every read of a core file (Plan.md, Journal.md, ...) goes
 * through this, so a symlink can never pull outside text into the API.
 */
export function sessionPath(dir: string, rel: string): string | null {
  const p = join(dir, rel);
  try {
    if (!lstatSync(p).isFile()) return null;
    return isInside(realpathSync(dir), realpathSync(p)) ? p : null;
  } catch {
    return null;
  }
}

/** The step-design pair a session folder uses: Implementation.md first, Design.md as the fallback. */
export function stepFiles(dir: string): StepFiles {
  return pickStepFiles((n) => sessionPath(dir, n) !== null);
}

/** Text of a file inside a session folder, or "" when sessionPath refuses it. */
export function readCore(dir: string, rel: string): string {
  const p = sessionPath(dir, rel);
  return p ? read(p) : "";
}

/** A readFile for the drift checks: a session-relative path's text, undefined when missing or refused. */
export function sessionReader(dir: string): (rel: string) => string | undefined {
  return (rel) => {
    const p = sessionPath(dir, rel);
    if (!p) return undefined;
    try {
      return readFileSync(p, "utf8");
    } catch {
      return undefined;
    }
  };
}

export function mtimeOf(p: string): number {
  try {
    const s = statSync(p);
    return s.isFile() ? s.mtimeMs / 1000 : 0;
  } catch {
    return 0;
  }
}

const toPosix = (p: string) => p.split(sep).join("/");

/** Every folder under .claude/sessions holding a Plan.md, as a posix path relative to it. */
/** The last step the user paired on, read from every session's Journal.md under the workspace. */
export function pairedStepIn(ws: Workspace, today?: string): PairedStep | null {
  return lastPairedStep(findSessions(ws).map((n) => ({ session: n, text: readCore(join(ws.sessions, n), "Journal.md") })), today);
}

export function findSessions(ws: Workspace): string[] {
  if (!ws.hasSessions()) return [];
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (dir !== ws.sessions && entries.some((e) => e.isFile() && e.name === "Plan.md")) {
      out.push(toPosix(relative(ws.sessions, dir)));
    }
    if (depth > 4) return;
    for (const e of entries) if (e.isDirectory() && !SKIP_DIRS.has(e.name)) walk(join(dir, e.name), depth + 1);
  };
  walk(ws.sessions, 0);
  return out.sort();
}

export interface PlanStats {
  done: number;
  total: number;
  types: Record<string, number>;
  next: string;
  /** Title of the step in focus, "" when none. */
  focus: string;
  mode: string;
}

/** Plan.md (with Implementation.md, or the old Design.md, joined) and PlanDone.md, parsed. */
export function planModels(dir: string): { plan: PlanModel; done: PlanModel } {
  return {
    plan: parsePlan(readCore(dir, "Plan.md"), readCore(dir, stepFiles(dir).file)),
    done: parsePlan(readCore(dir, "PlanDone.md")),
  };
}

/** Step counts across Plan.md and PlanDone.md; dropped steps are not counted. */
export function planStats(dir: string): PlanStats {
  const { plan, done } = planModels(dir);
  const steps = [...allSteps(plan), ...allSteps(done)].filter((s) => s.marker !== "dropped");
  const types: Record<string, number> = {};
  for (const s of steps) if (s.type) types[s.type] = (types[s.type] ?? 0) + 1;
  const next = allSteps(plan).find((s) => s.marker === "todo")?.text ?? "";
  const f = plan.focus;
  const focus = f ? `${f.step ? (f.phase !== null ? `${f.phase}.${f.step} ` : `S${f.step} `) : ""}${f.title || f.text}` : "";
  return { done: steps.filter((s) => s.marker === "done").length, total: steps.length, types, next, focus, mode: plan.mode };
}

export interface CoverageResult extends Coverage {
  /** False when the session has no Requirements.md; the lists are then empty. */
  hasRequirements: boolean;
}

/** Requirement ids no live step covers and step citations of unknown ids, across Plan.md and PlanDone.md. */
export function coverageFor(dir: string): CoverageResult {
  const p = sessionPath(dir, "Requirements.md");
  if (!p) return { hasRequirements: false, uncovered: [], unknown: [], total: 0 };
  const { plan, done } = planModels(dir);
  const c = coverage(parseRequirements(read(p)), [{ file: "Plan.md", plan }, { file: "PlanDone.md", plan: done }]);
  return { hasRequirements: true, ...c };
}

export interface FileEntry {
  path: string;
  mtime: number;
}

function entries(dir: string, sub: string, filter: (name: string) => boolean): FileEntry[] {
  const out: FileEntry[] = [];
  const walk = (d: string) => {
    let list;
    try {
      list = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules") walk(p);
      } else if (e.isFile() && filter(e.name) && !e.name.endsWith(".answers.md")) {
        out.push({ path: toPosix(relative(dir, p)), mtime: mtimeOf(p) });
      }
    }
  };
  walk(join(dir, sub));
  return out.sort((a, b) => b.mtime - a.mtime);
}

export interface FileList {
  core: string[];
  core_mtime: Record<string, number>;
  learnings: FileEntry[];
  drafts: FileEntry[];
  lenses: FileEntry[];
}

export function listFiles(dir: string): FileList {
  const md = (n: string) => n.endsWith(".md");
  let top: string[] = [];
  try {
    top = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && md(e.name)).map((e) => e.name);
  } catch {
    /* empty folder list */
  }
  const core = [...CORE_ORDER.filter((n) => top.includes(n)), ...top.filter((n) => !CORE_ORDER.includes(n)).sort()];
  const core_mtime: Record<string, number> = {};
  for (const n of core) core_mtime[n] = mtimeOf(join(dir, n));
  return {
    core,
    core_mtime,
    learnings: entries(dir, "learnings", md),
    // Dotfiles (drafts/.pending-review.md) are hand-off files for the agent, not drafts to review.
    drafts: entries(dir, "drafts", (n) => md(n) && !n.startsWith(".")),
    lenses: entries(dir, "lenses", () => true).slice(0, 60),
  };
}

export function journalTail(dir: string, n = 10): string[] {
  return readCore(dir, "Journal.md").split("\n").filter((l) => l.startsWith("- [")).slice(-n);
}

export function sessionSummary(ws: Workspace, name: string) {
  const d = ws.sessionDir(name);
  return { name, plan: planStats(d), journal_tail: journalTail(d), decisions: countDecisions(readCore(d, "Journal.md")), files: listFiles(d) };
}

/**
 * Implementation.md (the step in focus) and ImplementationDone.md (newest first), parsed; the old
 * Design.md / DesignDone.md pair when only it exists. `file` and `doneFile` name the pair read.
 */
export function designFor(dir: string): { current: DesignDoc; done: DesignEntry[]; hasDone: boolean; file: string; doneFile: string } {
  const sf = stepFiles(dir);
  const donePath = sessionPath(dir, sf.done);
  return {
    current: parseDesignDoc(readCore(dir, sf.file)),
    done: donePath ? doneTimeline(parseDesignDoc(read(donePath))) : [],
    hasDone: donePath !== null,
    file: sf.file,
    doneFile: sf.done,
  };
}

export interface DesignTopic {
  /** Session-relative posix path: design/state.md. */
  path: string;
  /** The first `# ` heading, else the file name without .md. */
  title: string;
  mtime: number;
  /** Headings down to ###, with GitHub anchors, for the topic outline. */
  headings: HeadingRef[];
  text: string;
}

/**
 * The feature-design topics: every markdown file under design/ (three folders deep at most), sorted
 * by path. Symlinked files and folders are skipped, and each read goes through sessionPath, so
 * nothing outside the session folder is served.
 */
export function designTopics(dir: string): DesignTopic[] {
  const out: DesignTopic[] = [];
  const walk = (rel: string, depth: number) => {
    let list;
    try {
      const real = sessionDirPath(dir, rel);
      if (!real) return;
      list = readdirSync(real, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      if (e.name.startsWith(".")) continue;
      const r = `${rel}/${e.name}`;
      if (e.isDirectory() && depth < 3) walk(r, depth + 1);
      else if (e.isFile() && e.name.endsWith(".md")) {
        const p = sessionPath(dir, r);
        if (!p) continue;
        const text = read(p);
        const hs = headings(text);
        const h1 = hs.find((h) => h.depth === 1);
        out.push({ path: r, title: h1?.text.trim() || e.name.replace(/\.md$/, ""), mtime: mtimeOf(p), headings: hs.filter((h) => h.depth <= 3), text });
      }
    }
  };
  walk("design", 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** A real folder inside the session (not a symlink, not outside it), or null. */
function sessionDirPath(dir: string, rel: string): string | null {
  const p = join(dir, rel);
  try {
    if (!lstatSync(p).isDirectory()) return null;
    return isInside(realpathSync(dir), realpathSync(p)) ? p : null;
  } catch {
    return null;
  }
}

export interface RequirementsResult extends CoverageResult {
  model: RequirementsModel;
  /** Steps covering each id (Plan.md and PlanDone.md). */
  by: Record<string, StepRef[]>;
}

/** Requirements.md parsed, with coverage and the steps behind each id. */
export function requirementsFor(dir: string): RequirementsResult {
  const cov = coverageFor(dir);
  if (!cov.hasRequirements) return { ...cov, model: { requirements: [] }, by: {} };
  const model = parseRequirements(readCore(dir, "Requirements.md"));
  const { plan, done } = planModels(dir);
  return { ...cov, model, by: coveredBy(model, [{ file: "Plan.md", plan }, { file: "PlanDone.md", plan: done }]) };
}

export interface AlignmentResult { session: string; counts: AlignCounts; issues: AlignIssue[]; planSize: PlanSize }

/** The alignment checks over one session folder. */
export function alignmentFor(name: string, dir: string, today?: string): AlignmentResult {
  const f = (n: string) => readCore(dir, n);
  const reqPath = sessionPath(dir, "Requirements.md");
  const sf = stepFiles(dir);
  const issues = alignmentCheck({
    session: name,
    plan: f("Plan.md"),
    planDone: f("PlanDone.md"),
    design: f(sf.file),
    designDone: f(sf.done),
    stepFiles: sf,
    sessionMd: sessionPath(dir, "Session.md") !== null,
    journal: f("Journal.md"),
    requirements: reqPath ? read(reqPath) : undefined,
    today,
    readFile: sessionReader(dir),
  });
  return { session: name, counts: countIssues(issues), issues, planSize: planSizeOf(f("Plan.md")) };
}

/** The turn.json version this dashboard reads (agent-turn's VERSION). */
export const TURN_VERSION = 1;

/**
 * A turn.json (`turnPath`: `.state/<session>/turn.json`, or the old place) written by `agent-turn`, or null when it is missing or not a JSON object.
 * A newer version is refused (BadRequest) rather than shown with a shape this page does not know.
 */
export function turnFor(path: string): Record<string, unknown> | null {
  const text = read(path);
  if (!text) return null;
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const v = (j as { version?: unknown }).version;
  if (typeof v === "number" && v > TURN_VERSION) throw new BadRequest(`turn.json version ${v} is newer than this dashboard reads (${TURN_VERSION})`);
  return j as Record<string, unknown>;
}
