/**
 * Requirements.md parser and the coverage check against Plan.md steps. Pure and dependency-free,
 * like plan.ts: the server, the web app and the `session-ui check` command all import it. It never
 * throws; a line it does not understand is ignored.
 */
import { allSteps, type PlanModel, type Step } from "./plan.js";

export interface Criterion {
  /** "R1.2", upper case. */
  id: string;
  text: string;
  /** The text says "(dropped: ...)": it needs no step. */
  dropped: boolean;
  line: number;
}

export interface Requirement {
  /** "R1". */
  id: string;
  title: string;
  line: number;
  /** The heading says "(dropped: ...)": neither it nor its criteria need a step. */
  dropped: boolean;
  /** First plain text line under the heading (the optional user story), when there is one. */
  story?: string;
  criteria: Criterion[];
}

export interface RequirementsModel {
  requirements: Requirement[];
}

/** A step's citation of an id that Requirements.md does not define. */
export interface UnknownRef {
  id: string;
  phase: number | null;
  step: string | null;
  line: number;
  /** Which file the step is in: "Plan.md" or "PlanDone.md". */
  file: string;
}

export interface Coverage {
  /** Criterion ids (or requirement ids with no criteria) that no live step covers, in file order. */
  uncovered: string[];
  /** Step citations of ids that do not exist, in file order. */
  unknown: UnknownRef[];
  /** How many ids need a step (dropped criteria left out). */
  total: number;
}

// "## R1 — Title", "### R2: Title", "## Requirement 3 — Title" (id R3).
const REQ_HEAD = /^#{2,4}\s+(?:\*\*)?(?:R(\d+)|Requirement\s+(\d+))\b(?:\*\*)?\s*[—–:.-]*\s*(.*)$/i;
// "- R1.2 WHEN ...", "- **R1.2** WHEN ...", "R1.2: WHEN ...", "1. R1.2 ...".
const CRIT = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*)?(R\d+\.\d+)\b(?:\*\*)?[\s:.—–-]*(.*)$/i;
const DROPPED = /\(\s*dropped\b/i;

/** Parses Requirements.md text. Criteria before any requirement heading go under their own prefix. */
export function parseRequirements(text: string): RequirementsModel {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  const out: RequirementsModel = { requirements: [] };
  const byId = new Map<string, Requirement>();
  let cur: Requirement | null = null;
  let inFence = false;

  const req = (id: string, title: string, line: number): Requirement => {
    let r = byId.get(id);
    if (!r) {
      r = { id, title, line, dropped: false, criteria: [] };
      byId.set(id, r);
      out.requirements.push(r);
    }
    return r;
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const h = REQ_HEAD.exec(l);
    if (h) {
      cur = req(`R${h[1] ?? h[2]}`, h[3].replace(/\*\*/g, "").trim(), i + 1);
      if (DROPPED.test(h[3])) cur.dropped = true;
      continue;
    }
    if (/^#{1,6}\s/.test(l)) {
      cur = null;
      continue;
    }
    const c = CRIT.exec(l);
    if (!c) {
      if (cur && !cur.story && !cur.criteria.length && l.trim() && !/^\s*([-*+]|\d+[.)]|>|\|)/.test(l)) cur.story = l.trim();
      continue;
    }
    const id = c[1].toUpperCase();
    const parentId = id.split(".")[0];
    // A criterion under the wrong heading still belongs to the requirement its id names.
    const parent = cur && cur.id === parentId ? cur : req(parentId, "", i + 1);
    if (parent.criteria.some((x) => x.id === id)) continue;
    const t = c[2].trim();
    parent.criteria.push({ id, text: t, dropped: parent.dropped || DROPPED.test(t), line: i + 1 });
  }
  return out;
}

/** Every id a step may cite: requirement ids and criterion ids. */
export function knownIds(req: RequirementsModel): Set<string> {
  const s = new Set<string>();
  for (const r of req.requirements) {
    s.add(r.id);
    for (const c of r.criteria) s.add(c.id);
  }
  return s;
}

/** Steps that cite `covers:` ids, across the given plans (to warn when there is no Requirements.md). */
export function citingSteps(plans: PlanModel[]): Step[] {
  return plans.flatMap((p) => allSteps(p).filter((s) => s.covers.length > 0));
}

/**
 * Which criteria no step covers, and which step citations name ids that do not exist.
 * Steps marked `[-]` cover nothing. Citing a requirement id ("R1") covers all its criteria.
 * A requirement with no criteria needs a step citing its own id.
 */
export function coverage(req: RequirementsModel, plans: { file: string; plan: PlanModel }[]): Coverage {
  const known = knownIds(req);
  const covered = new Set<string>();
  const unknown: UnknownRef[] = [];
  for (const { file, plan } of plans) {
    for (const s of allSteps(plan) as Step[]) {
      for (const id of s.covers) {
        if (!known.has(id)) {
          unknown.push({ id, phase: s.phase, step: s.step, line: s.line, file });
          continue;
        }
        if (s.marker !== "dropped") covered.add(id);
      }
    }
  }
  const uncovered: string[] = [];
  let total = 0;
  for (const r of req.requirements) {
    if (r.dropped) continue;
    if (!r.criteria.length) {
      total++;
      if (!covered.has(r.id)) uncovered.push(r.id);
      continue;
    }
    for (const c of r.criteria) {
      if (c.dropped) continue;
      total++;
      if (!covered.has(c.id) && !covered.has(r.id)) uncovered.push(c.id);
    }
  }
  return { uncovered, unknown, total };
}

/** Plain-text report for the `session-ui check` command. */
export function formatCoverage(session: string, c: Coverage): string {
  const lines = [`coverage: ${session} — ${c.total - c.uncovered.length}/${c.total} requirement ids covered`];
  lines.push(c.uncovered.length ? `uncovered: ${c.uncovered.join(", ")}` : "uncovered: none");
  if (!c.unknown.length) lines.push("unknown ids: none");
  for (const u of c.unknown) {
    const where = u.step ? (u.phase !== null ? `Phase ${u.phase} / Step ${u.step}` : `Step ${u.step}`) : "a step";
    lines.push(`unknown id: ${u.id}, cited by ${where} (${u.file}:${u.line})`);
  }
  return lines.join("\n");
}

/** A step that cites an id, as the Requirements view lists it. */
export interface StepRef {
  phase: number | null;
  step: string | null;
  title: string;
  marker: Step["marker"];
  type?: Step["type"];
  line: number;
  file: string;
}

/**
 * For every requirement and criterion id, the steps that cover it. Citing a requirement id ("R1")
 * covers each of its criteria too. Dropped steps are listed (the view greys them) but the coverage
 * check above does not count them.
 */
export function coveredBy(req: RequirementsModel, plans: { file: string; plan: PlanModel }[]): Record<string, StepRef[]> {
  const out: Record<string, StepRef[]> = {};
  const parent = new Map<string, Requirement>();
  for (const r of req.requirements) parent.set(r.id, r);
  const add = (id: string, ref: StepRef) => {
    const list = (out[id] ??= []);
    if (!list.some((x) => x.file === ref.file && x.line === ref.line)) list.push(ref);
  };
  for (const { file, plan } of plans) {
    for (const s of allSteps(plan)) {
      const ref: StepRef = { phase: s.phase, step: s.step, title: s.title || s.text, marker: s.marker, type: s.type, line: s.line, file };
      for (const id of s.covers) {
        add(id, ref);
        const r = parent.get(id);
        if (r) for (const c of r.criteria) add(c.id, ref);
      }
    }
  }
  return out;
}
