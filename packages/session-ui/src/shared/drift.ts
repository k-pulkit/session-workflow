/**
 * Mechanical drift checks over one session's Journal.md, Plan.md and Implementation.md. Pure and
 * dependency-free, like plan.ts: `session-ui check --drift` and the server import it. It never
 * throws. Checks that need git or judgment (target-repo commits, a step closed as `note`, trailing
 * counters on new lines) stay in session-flow's skill text.
 */
import { parseDesignDoc, STEP_FILE, type StepFiles } from "./design.js";
import { allSteps, hasCodeSection, missingCodeSection, parsePlan, phaseProgress, stripCovers, type Step } from "./plan.js";
import { headingSlugs } from "./slug.js";

/** Journal line types session-plan defines. */
export const JOURNAL_TYPES = ["plan", "code", "bugfix", "spike", "note", "decision"] as const;
const TYPE_LIST = JOURNAL_TYPES.join(", ");
/**
 * Types older workflow versions wrote (session-plan lists them as historical). Journal.md is
 * append-only, so these lines stay; they are reported once as info, never as issues.
 */
export const LEGACY_JOURNAL_TYPES = ["design", "debt", "paid", "lesson", "quiz", "learn", "ship"] as const;

export type DriftKind =
  | "journal-time" | "journal-type" | "journal-shape" | "untyped-step" | "old-type" | "focus-count" | "design-status" | "mode" | "legacy"
  | "step-size" | "header-size" | "plan-section" | "design-link" | "phase-finished" | "design-missing"
  | "task-number" | "task-focus" | "task-open" | "task-size" | "task-missing" | "task-who"
  | "step-file-both" | "step-file-old-name" | "implementation-code";

/** Plan shape limits (Kiro-shaped sessions): a step's words, and the header's words before the first `## `. */
export const STEP_WORDS = 80;
export const HEADER_WORDS = 150;
/** A task is one small line: its words, without its number. */
export const TASK_WORDS = 25;

export interface DriftIssue {
  kind: DriftKind;
  /** Journal.md, Plan.md, or the step design file read (Implementation.md, or Design.md in an old session). */
  file: string;
  /** 1-based line the issue is on; 0 when it is about the whole file. */
  line: number;
  message: string;
  /** Info only (legacy lines): shown, but not counted and no effect on the exit code. */
  info?: true;
  /** A shape warning (size, sections, design links): shown and counted apart; fails only with --strict. */
  warn?: true;
  /** The step the issue is about, by name ("Phase 8 / Step 7"), for step-size and design-link. */
  step?: string;
}

export interface DriftInput {
  journal?: string;
  plan?: string;
  design?: string;
  /** Which step-design pair `design` came from (default: the new names, no old or double pair). */
  stepFiles?: StepFiles;
  /** Today as YYYY-MM-DD (default: the local date). A date-only journal line before it is legacy. */
  today?: string;
  /**
   * Reads a file by its path relative to the session folder; undefined when it is missing or refused.
   * Needed for the design-link check, which is skipped without it.
   */
  readFile?: (rel: string) => string | undefined;
}

/** The local date as YYYY-MM-DD. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Issues that count (and fail `check --drift`): everything but info and shape warnings. */
export function countable(issues: DriftIssue[]): DriftIssue[] {
  return issues.filter((x) => !x.info && !x.warn);
}

/** Shape warnings only (they fail `check --drift` only with --strict). */
export function warnings(issues: DriftIssue[]): DriftIssue[] {
  return issues.filter((x) => x.warn);
}

const TIME = /^\[\d{4}-\d\d-\d\d \d\d:\d\d\]/;
const DATE_ONLY = /^\[(\d{4}-\d\d-\d\d)\]/;
// The type after an optional leading bracket: "- [2026-10-15 09:40] code: ...", "- [2026-10-15] note: ...".
const TYPE = /^(?:\[[^\]]*\]\s*)?([A-Za-z][\w-]*)\s*:/;

function lines(text: string | undefined): string[] {
  return String(text ?? "").replace(/\r/g, "").split("\n");
}

/**
 * Journal.md entries (`- ...` lines): a missing `[YYYY-MM-DD HH:MM]`, a type not in JOURNAL_TYPES,
 * sub-bullets and trailing counters. Journal.md is append-only, so a line written before `today`
 * can never be fixed: any such line with an issue is legacy, reported once as info. A line's date
 * is its own stamp (`[YYYY-MM-DD HH:MM]` or `[YYYY-MM-DD]`); an undated line takes the date of the
 * next dated entry below it (it was written no later than that). An old type (LEGACY_JOURNAL_TYPES)
 * dated today, or with no date, is a `journal-type` issue.
 */
export function journalDrift(text: string | undefined, today = localDate()): DriftIssue[] {
  type Row = { line: number; issues: DriftIssue[]; date?: string };
  const rows: Row[] = [];
  let inFence = false;
  lines(text).forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    const at = (kind: DriftKind, message: string): DriftIssue => ({ kind, file: "Journal.md", line: i + 1, message });
    if (!inFence && /^\s+[-*]\s+\S/.test(l)) {
      rows.push({ line: i + 1, issues: [at("journal-shape", "sub-bullet: a journal entry is one line, no sub-bullets")] });
      return;
    }
    const m = !inFence && /^[-*]\s+(.*)$/.exec(l);
    if (!m) return;
    const body = m[1];
    const issues: DriftIssue[] = [];
    const date = DATE_ONLY.exec(body)?.[1] ?? /^\[(\d{4}-\d\d-\d\d) \d\d:\d\d\]/.exec(body)?.[1];
    if (/\[\d+\/\d+\]\s*$/.test(body)) issues.push(at("journal-shape", "trailing counter like [3/5]: leave counters out of journal lines"));
    const t = TYPE.exec(body);
    const type = t?.[1].toLowerCase();
    if (!TIME.test(body)) issues.push(at("journal-time", "no [YYYY-MM-DD HH:MM] at the start of the line"));
    if (!t) issues.push(at("journal-type", `no type (${TYPE_LIST})`));
    else if ((LEGACY_JOURNAL_TYPES as readonly string[]).includes(type!)) issues.push(at("journal-type", `old type "${t[1]}" on a new line (want ${TYPE_LIST})`));
    else if (!(JOURNAL_TYPES as readonly string[]).includes(type!)) issues.push(at("journal-type", `unknown type "${t[1]}" (want ${TYPE_LIST})`));
    rows.push({ line: i + 1, issues, date });
  });
  const out: DriftIssue[] = [];
  const legacy: number[] = [];
  let next: string | undefined;
  for (let k = rows.length - 1; k >= 0; k--) {
    const r = rows[k];
    if (r.date) next = r.date;
    const date = r.date ?? next;
    if (!r.issues.length) continue;
    if (date && date < today) legacy.unshift(r.line);
    else out.push(...r.issues);
  }
  if (legacy.length) {
    const uniq = [...new Set(legacy)];
    out.push({
      kind: "legacy", file: "Journal.md", line: uniq[0], info: true,
      message: `${uniq.length} legacy line${uniq.length === 1 ? "" : "s"} (off-format, written before today; append-only, not counted): lines ${uniq.join(", ")}`,
    });
  }
  return out.sort((a, b) => a.line - b.line);
}

/** Journal.md entries of type `decision` (any stamp shape). */
export function countDecisions(text: string | undefined): number {
  return lines(text).filter((l) => /^[-*]\s+/.test(l) && TYPE.exec(l.replace(/^[-*]\s+/, ""))?.[1].toLowerCase() === "decision").length;
}

/**
 * An open build step nobody split: no task left that counts, and no "no tasks: <why>" on its line (a step of one
 * or two small changes). A checkbox under it without a number is not a task: nothing can tick it or commit by it.
 */
function lacksTasks(s: Step): boolean {
  return s.phase !== null && s.type === "build" && (s.marker === "todo" || s.marker === "focus")
    && !s.tasks.some((t) => t.marker !== "dropped") && !/\bno tasks\b/i.test(s.text);
}

/** Open build steps without tasks (warnings), one per step. */
export function splitDrift(plan: string | undefined): DriftIssue[] {
  return allSteps(parsePlan(String(plan ?? ""))).filter(lacksTasks).map((s) => ({
    kind: "task-missing", file: "Plan.md", line: s.line, warn: true, step: stepName(s), message: `${stepName(s)} is an open [build] step with no numbered tasks`,
  }));
}

/**
 * Open tasks that do not say who writes them, one warning per open step. Only in mode `pair` (also the default):
 * in `batch` and `loop` every task is the agent's.
 */
export function whoDrift(plan: string | undefined): DriftIssue[] {
  const model = parsePlan(String(plan ?? ""));
  if ((model.mode ?? "pair") !== "pair") return [];
  const isOpen = (x: { marker: Step["marker"] }) => x.marker === "todo" || x.marker === "focus";
  return allSteps(model).filter((s) => s.phase !== null && isOpen(s)).flatMap((s) => {
    const bare = s.tasks.filter((t) => isOpen(t) && !t.who);
    if (!bare.length) return [];
    const one = bare.length === 1;
    return [{ kind: "task-who" as const, file: "Plan.md", line: bare[0].line, warn: true, step: stepName(s), message: `${stepName(s)}: open task${one ? "" : "s"} ${bare.map((t) => t.id).join(", ")} ${one ? "does" : "do"} not say (pair) or (agent)` }];
  });
}

/** A step's tasks: numbered under their step and once each, one in progress, and none open on a done step. */
function taskDrift(s: Step): DriftIssue[] {
  const out: DriftIssue[] = [];
  const add = (kind: DriftKind, line: number, message: string) => out.push({ kind, file: "Plan.md", line, message, step: stepName(s) });
  const seen = new Set<string>();
  for (const t of s.tasks) {
    const own = t.id.slice(0, t.id.lastIndexOf("."));
    if (s.step && own.toLowerCase() !== s.step.toLowerCase()) add("task-number", t.line, `task ${t.id} sits under ${stepName(s)}; want ${s.step}.N`);
    else if (seen.has(t.id)) add("task-number", t.line, `${stepName(s)} has two tasks numbered ${t.id}`);
    seen.add(t.id);
  }
  const now = s.tasks.filter((t) => t.marker === "focus");
  if (now.length > 1) add("task-focus", now[1].line, `${stepName(s)} has ${now.length} tasks [~] (${now.map((t) => t.id).join(", ")}); at most one`);
  else if (now.length && s.marker === "todo") add("task-focus", now[0].line, `task ${now[0].id} is [~] but ${stepName(s)} is [ ]`);
  const open = s.tasks.filter((t) => t.marker === "todo" || t.marker === "focus");
  if (s.marker === "done" && open.length) add("task-open", open[0].line, `${stepName(s)} is [x] with ${open.length} open task${open.length === 1 ? "" : "s"} (${open.map((t) => t.id).join(", ")})`);
  return out;
}

/** Plan.md: steps with no type tag, old tags (`learn`, `ship`, odd spacing), more than one `[~]`. */
export function planDrift(text: string | undefined): DriftIssue[] {
  const out: DriftIssue[] = [];
  const model = parsePlan(String(text ?? ""));
  const steps = allSteps(model);
  for (const s of steps) {
    const name = s.step ? `${s.phase !== null ? `Phase ${s.phase}/` : ""}Step ${s.step}` : "step";
    // A free checklist (a section that is not "Phase N") needs no type tags.
    if (!s.type) {
      if (s.phase !== null) out.push({ kind: "untyped-step", file: "Plan.md", line: s.line, message: `${name} has no type tag` });
    } else if (s.typeRaw) out.push({ kind: "old-type", file: "Plan.md", line: s.line, message: `${name} is tagged [${s.typeRaw}]; current type is [${s.type}]` });
  }
  for (const s of steps) out.push(...taskDrift(s));
  // A bad value is flagged; an old Pace line that maps (full, light, loop) is not.
  if (model.modeRaw !== undefined) {
    const what = model.modeFrom === "pace" ? "Pace" : "Mode";
    const want = model.modeFrom === "pace" ? "full, light or loop, or a Mode line" : "pair, batch or loop";
    out.unshift({ kind: "mode", file: "Plan.md", line: model.modeLine ?? 0, message: `${what} line not understood: "${model.modeRaw}" (want ${want}; read as pair)` });
  }
  const focus = steps.filter((s) => s.marker === "focus");
  if (focus.length > 1) {
    out.push({ kind: "focus-count", file: "Plan.md", line: focus[1].line, message: `${focus.length} steps are [~] (lines ${focus.map((s) => s.line).join(", ")}); at most one` });
  }
  return out;
}

/**
 * Step markers across Plan.md and Implementation.md (warnings): a numbered phase with no `[ ]` or `[~]`
 * step left (it belongs in PlanDone.md), and a `[build]` step in focus the step file has no entry for.
 */
export function markerDrift(plan: string | undefined, design: string | undefined, file = STEP_FILE): DriftIssue[] {
  const out: DriftIssue[] = [];
  const model = parsePlan(String(plan ?? ""));
  for (const p of model.phases) {
    if (p.number === null || !p.steps.length) continue;
    if (p.steps.some((x) => x.marker === "todo" || x.marker === "focus")) continue;
    const pr = phaseProgress(p);
    out.push({ kind: "phase-finished", file: "Plan.md", line: p.line, warn: true, message: `Phase ${p.number} has no [ ] or [~] step left (${pr.done}/${pr.total} done) but is still in Plan.md` });
  }
  const f = allSteps(model).find((x) => x.marker === "focus");
  if (f && (f.type === "build" || f.type === "build+hole")) {
    const doc = parseDesignDoc(String(design ?? ""));
    if (!doc.entries.some((e) => e.phase === f.phase && e.step === f.step)) {
      const e = doc.entries[0];
      const other = e?.step ? ` (it names ${e.phase != null ? `Phase ${e.phase} / ` : ""}Step ${e.step})` : "";
      out.push({ kind: "design-missing", file, line: 0, warn: true, step: stepName(f), message: `${stepName(f)} is [~] (Plan.md:${f.line}) but ${file} has no entry for it${other}` });
    }
  }
  return out;
}

/** Implementation.md: filled in (anything past the title and the empty-scaffold line) but no `Status:` line. */
export function designDrift(text: string | undefined, file = STEP_FILE): DriftIssue[] {
  const ls = lines(text);
  const filled = ls.some((l) => l.trim() && !/^#\s/.test(l) && !/^_Empty/i.test(l.trim()));
  if (!filled) return [];
  if (ls.some((l) => /^\s*(?:[-*+]\s+)?(?:\*\*)?Status(?:\*\*)?\s*:/.test(l))) return [];
  const head = ls.findIndex((l) => /^##\s/.test(l));
  return [{ kind: "design-status", file, line: head + 1, message: "filled in but has no Status: line (old shape?)" }];
}

/**
 * Implementation.md (warning): a build step entry whose Status is past SPEC ("SPEC answered", BUILD,
 * REVIEW) but has no `### Code` section, which session-design writes before "go" (`code_plan` in
 * workflow_next.py). Only the live step file is read: ImplementationDone.md is history.
 */
export function codeSectionDrift(text: string | undefined, file = STEP_FILE): DriftIssue[] {
  const doc = parseDesignDoc(String(text ?? ""));
  const ls = lines(text);
  const out: DriftIssue[] = [];
  doc.entries.forEach((e, i) => {
    const end = doc.entries[i + 1]?.line ?? ls.length + 1;
    if (!missingCodeSection(e.type, e.status, hasCodeSection(ls.slice(e.line, end - 1)))) return;
    const who = e.step ? (e.phase != null ? `Phase ${e.phase} / Step ${e.step}` : `Step ${e.step}`) : "the step";
    out.push({ kind: "implementation-code", file, line: e.line, warn: true, step: who, message: `${who} is past SPEC (Status: ${e.status}) but has no ### Code section` });
  });
  return out;
}

const FENCE = /^\s*(```|~~~)/;
const H2 = /^##\s+(.*?)\s*#*\s*$/;
const PHASE_TITLE = /^(?:\d{4}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+\d+\b/i;

/** Words in markdown text: link targets, `covers:` id lists and bare punctuation do not count. */
export function wordCount(text: string): number {
  const t = stripCovers(String(text ?? "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1"));
  return t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** A step's words: its line, wrapped continuation lines and indented notes or sub-bullets. */
export function stepWords(s: Pick<Step, "text" | "notes">): number {
  return wordCount([s.text, ...s.notes].join("\n"));
}

function stepName(s: Step): string {
  return s.step ? `${s.phase !== null ? `Phase ${s.phase} / ` : ""}Step ${s.step}` : `the step at line ${s.line}`;
}

/** True for a `## ` heading Plan.md may have: Contents, or a phase. */
export function isPlanSection(title: string): boolean {
  const t = title.replace(/\*\*|__/g, "").trim();
  return /^contents$/i.test(t) || PHASE_TITLE.test(t);
}

export interface PlanSize {
  /** Words in steps (all steps, every section). */
  stepWords: number;
  /** Words outside phases: the header after the title, and `##` sections that are not Contents or a phase. */
  otherWords: number;
  /** Words in the header alone (before the first `## `, the `# ` title left out). */
  headerWords: number;
  /** Header words on the Goal, Repos and Mode (or old Pace) lines: plan, not other text (left out of otherWords). */
  headerPlanWords: number;
  steps: number;
  /** Steps over STEP_WORDS. */
  bigSteps: number;
}

// The header lines a plan has: "**Goal:** ...", "**Repos:** ...", "**Mode:** ..." (or the old "**Pace:** ...") and the optional "**Guides:** ...".
const HEADER_PLAN_LINE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:Goal|Repos?|Mode|Pace|Guides)\b(?:\*\*|__)?\s*:/i;

/** Where Plan.md's words are: steps (and the goal, repos and mode lines) vs. text that is not plan. */
export function planSize(text: string | undefined): PlanSize {
  const steps = allSteps(parsePlan(String(text ?? "")));
  const sizes = steps.map(stepWords);
  let where: "header" | "plan" | "other" = "header";
  let fence = false;
  let header = 0;
  let headerPlan = 0;
  let other = 0;
  for (const l of lines(text)) {
    if (FENCE.test(l)) fence = !fence;
    const h = !fence && H2.exec(l);
    if (h) {
      where = isPlanSection(h[1]) ? "plan" : "other";
      continue;
    }
    if (!fence && where === "header" && /^#\s/.test(l)) continue;
    if (where === "header") {
      header += wordCount(l);
      if (HEADER_PLAN_LINE.test(l)) headerPlan += wordCount(l);
    }
    else if (where === "other") other += wordCount(l);
  }
  // Steps sitting in a non-plan section (a backlog checklist) count as steps, not as other text.
  const misplaced = steps.reduce((n, s, i) => n + (s.phase === null ? sizes[i] : 0), 0);
  return {
    stepWords: sizes.reduce((a, b) => a + b, 0),
    otherWords: Math.max(0, header - headerPlan + other - misplaced),
    headerWords: header,
    headerPlanWords: headerPlan,
    steps: steps.length,
    bigSteps: sizes.filter((n) => n > STEP_WORDS).length,
  };
}

/** Normalizes a session-relative posix path; null when it leaves the session folder or is absolute. */
function inSession(p: string): string | null {
  if (/^[a-z][\w+.-]*:/i.test(p) || p.startsWith("/") || p.startsWith("\\")) return null;
  const out: string[] = [];
  for (const part of p.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.length ? out.join("/") : null;
}

/**
 * Plan.md shape (warnings): steps over STEP_WORDS, a header over HEADER_WORDS, `##` sections that are
 * not Contents or a phase, and `design:` links to a missing file or heading (when readFile is given).
 */
export function shapeDrift(text: string | undefined, readFile?: DriftInput["readFile"]): DriftIssue[] {
  if (!String(text ?? "").trim()) return [];
  const out: DriftIssue[] = [];
  const w = (kind: DriftKind, line: number, message: string, step?: string): DriftIssue => ({ kind, file: "Plan.md", line, message, warn: true, ...(step ? { step } : {}) });
  const ls = lines(text);
  let fence = false;
  let header = 0;
  let firstH2 = 0;
  ls.forEach((l, i) => {
    if (FENCE.test(l)) fence = !fence;
    const h = !fence && H2.exec(l);
    if (h) {
      if (!firstH2) firstH2 = i + 1;
      if (!isPlanSection(h[1])) out.push(w("plan-section", i + 1, `section "${h[1].replace(/\*\*|__/g, "")}" is not plan (only Contents and Phase sections belong in Plan.md)`));
    } else if (!firstH2 && !(!fence && /^#\s/.test(l))) header += wordCount(l);
  });
  if (header > HEADER_WORDS) out.push(w("header-size", 1, `header is ${header} words before the first ## heading (limit ${HEADER_WORDS})`));
  const files = new Map<string, string | undefined>();
  for (const s of allSteps(parsePlan(String(text ?? "")))) {
    const n = stepWords(s);
    if (n > STEP_WORDS) out.push(w("step-size", s.line, `${stepName(s)} is ${n} words (limit ${STEP_WORDS})`, stepName(s)));
    for (const t of s.tasks) {
      const tw = wordCount(t.text);
      if (tw > TASK_WORDS) out.push(w("task-size", t.line, `${stepName(s)}: task ${t.id} is ${tw} words (limit ${TASK_WORDS})`, stepName(s)));
    }
    const dl = s.designLink;
    if (!dl || !readFile || /^[a-z][\w+.-]*:\/\//i.test(dl.path)) continue;
    const rel = inSession(dl.path);
    const target = `${dl.path}${dl.anchor ? `#${dl.anchor}` : ""}`;
    if (!dl.path.trim()) {
      out.push(w("design-link", s.line, `${stepName(s)}: design link ${target} has no file path (want design/<topic>.md#<heading>)`, stepName(s)));
      continue;
    }
    if (!rel) {
      out.push(w("design-link", s.line, `${stepName(s)}: design link ${target} points outside the session folder`, stepName(s)));
      continue;
    }
    if (!files.has(rel)) files.set(rel, readFile(rel));
    const body = files.get(rel);
    if (body === undefined) {
      out.push(w("design-link", s.line, `${stepName(s)}: design link ${target}: file not found`, stepName(s)));
      continue;
    }
    if (dl.anchor) {
      let a = dl.anchor;
      try {
        a = decodeURIComponent(a);
      } catch {
        /* keep as written */
      }
      if (!headingSlugs(body).includes(a.toLowerCase())) out.push(w("design-link", s.line, `${stepName(s)}: design link ${target}: no heading #${dl.anchor} in ${rel}`, stepName(s)));
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * The step-design file names: both pairs present is a shape warning; only the old pair
 * (Design.md / DesignDone.md) is an info note, since align renames it and nothing is broken.
 */
export function stepFileDrift(f: StepFiles | undefined): DriftIssue[] {
  if (f?.both) return [{ kind: "step-file-both", file: STEP_FILE, line: 0, warn: true, message: "both Design.md and Implementation.md exist; align renames the old pair" }];
  if (f?.old) return [{ kind: "step-file-old-name", file: f.file, line: 0, info: true, message: "old names Design.md / DesignDone.md (now Implementation.md / ImplementationDone.md); align the session to rename them" }];
  return [];
}

/** All mechanical checks, in file order: Journal.md, Plan.md (rules, then shape), Implementation.md. */
export function driftCheck(input: DriftInput): DriftIssue[] {
  const file = input.stepFiles?.file ?? STEP_FILE;
  return [
    ...journalDrift(input.journal, input.today),
    ...planDrift(input.plan),
    ...shapeDrift(input.plan, input.readFile),
    ...splitDrift(input.plan),
    ...whoDrift(input.plan),
    ...markerDrift(input.plan, input.design, file),
    ...stepFileDrift(input.stepFiles),
    ...designDrift(input.design, file),
    ...codeSectionDrift(input.design, file),
  ];
}

/** Human-readable report, one issue per line; info entries follow under "info:". */
export function formatDrift(session: string, issues: DriftIssue[]): string {
  const row = (x: DriftIssue) => `  ${x.file}${x.line ? `:${x.line}` : ""}  ${x.kind}  ${x.message}`;
  const real = countable(issues);
  const warn = warnings(issues);
  const info = issues.filter((x) => x.info);
  const head = real.length
    ? `drift: ${session}: ${real.length} issue${real.length === 1 ? "" : "s"}`
    : `drift: ${session}: no mechanical drift found`;
  return [
    head,
    ...real.map(row),
    ...(warn.length ? [`warnings (${warn.length}, plan shape; fail only with --strict):`, ...warn.map(row)] : []),
    ...(info.length ? ["info:", ...info.map(row)] : []),
  ].join("\n");
}
