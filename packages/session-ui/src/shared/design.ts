/**
 * Implementation.md and ImplementationDone.md parser (Design.md and DesignDone.md in older sessions), and the stage of a step read from its `Status:` line. Pure and
 * dependency-free like plan.ts (it imports only types from it): the server, the web app and the
 * alignment checks all use it. It never throws. Real files come in older shapes too (`## Goal`,
 * `## Files` sections, no Status line), so anything it does not know is kept as a raw section.
 */
import type { Marker, Mode, StepType } from "./plan.js";

/** The step design file and its archive (renamed from Design.md / DesignDone.md on 2026-12-02). */
export const STEP_FILE = "Implementation.md";
export const STEP_DONE = "ImplementationDone.md";
export const OLD_STEP_FILE = "Design.md";
export const OLD_STEP_DONE = "DesignDone.md";

/** Which step-design pair a session uses: `old` when only the old names exist, `both` when both pairs do. */
export interface StepFiles { file: string; done: string; old: boolean; both: boolean }

/**
 * Picks the pair to read, given a test for whether a session file exists: the new pair when either
 * new file exists, else the old pair when either old file exists, else the new names.
 */
export function pickStepFiles(has: (name: string) => boolean): StepFiles {
  const fresh = has(STEP_FILE) || has(STEP_DONE);
  const old = has(OLD_STEP_FILE) || has(OLD_STEP_DONE);
  if (!fresh && old) return { file: OLD_STEP_FILE, done: OLD_STEP_DONE, old: true, both: false };
  return { file: STEP_FILE, done: STEP_DONE, old: false, both: fresh && old };
}

/** One numbered SPEC item: "1. Question? → answer", "2. File plan: ...", "3. Hole: ...". */
export interface SpecItem {
  n: number;
  /** The whole item, continuation lines joined with a space. */
  text: string;
  /** Text before the first "→" (or "->"), when there is one. */
  question?: string;
  /** Text after the first "→". */
  answer?: string;
  /** "File plan", "Hole", "Files", "Owner" when the item starts with that label. */
  label?: string;
  /** The item says "(agent, mode batch|loop)" (or the old "(agent, pace loop)"): the agent answered it, not the user. */
  byAgent: boolean;
  line: number;
}

export interface DesignSection {
  /** The heading text without the leading #s. */
  name: string;
  /** Markdown under the heading, up to the next heading of the same or a higher level. */
  body: string;
  line: number;
}

export interface DesignEntry {
  /** The `##` heading text, as written. */
  heading: string;
  line: number;
  /** "2026-10-15" from an ImplementationDone.md heading. */
  date?: string;
  phase?: number;
  /** "4", "2a". */
  step?: string;
  type?: StepType;
  /** Heading text after the step number and type tag. */
  title: string;
  repo?: string;
  status?: string;
  /** Other `Key: value` lines between the heading and the first sub-heading. */
  meta: { key: string; value: string }[];
  /** Other text between the heading and the first sub-heading (markdown). */
  intro: string;
  spec: SpecItem[];
  /** Lines of the SPEC section that are not numbered items (markdown). */
  specExtra: string;
  /** Items of `### BUILD notes`, continuation lines joined. */
  buildNotes: string[];
  /** Every other sub-section (REVIEW note, Goal, Files, ...), raw markdown. */
  sections: DesignSection[];
  /** "old" when the entry has no Status line or no SPEC section (written by an older workflow). */
  shape: "current" | "old";
}

export interface DesignDoc {
  /** The `#` title. */
  title: string;
  /** Nothing past the title and the `_Empty ..._` scaffold line. */
  empty: boolean;
  entries: DesignEntry[];
  /** Text between the title and the first entry, scaffold line excluded (markdown). */
  preamble: string;
}

const TYPE_TAG = /\[\s*(build\s*\+\s*hole|build|quick|spike|learn|ship)\s*\]/i;
const TYPE_MAP: Record<string, StepType> = { "build+hole": "build+hole", build: "build", quick: "quick", spike: "spike", learn: "build+hole", ship: "build" };
const DATE_HEAD = /^(\d{4}-\d\d-\d\d)\s*[—–-]+\s*/;
// The step part may name more steps: "Step 1 + Step 2", "Steps 1–3", "Step 1 and 2". Only the first is kept.
const STEP_HEAD = /^Phase\s+(\d+)\s*[/,]\s*Steps?\s+(\d+(?:[a-z]\d*)?)\b(?:\s*(?:[–+-]|and|to)\s*(?:Steps?\s+)?\d+(?:[a-z]\d*)?\b)*/i;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^\s*(\d+)[.)]\s+(.*)$/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const META = /^\s*(?:[-*+]\s+)?(?:\*\*)?([A-Z][A-Za-z ]{1,24}?)(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/;
const LABEL = /^(?:\*\*)?(File plan|Files?|Hole|Owner|Tests?)(?:\*\*)?\s*:\s*/i;

function trimSep(s: string): string {
  return s.replace(/^[\s:;,.—–-]+/, "").replace(/[\s:;,.—–-]+$/, "").trim();
}

/** Splits a `##` heading: date, Phase/Step, type tag and title. */
export function parseEntryHeading(raw: string): Pick<DesignEntry, "date" | "phase" | "step" | "type" | "title"> {
  let s = raw.replace(/\*\*/g, "").trim();
  const out: ReturnType<typeof parseEntryHeading> = { title: "" };
  const d = DATE_HEAD.exec(s);
  if (d) {
    out.date = d[1];
    s = s.slice(d[0].length);
  }
  const st = STEP_HEAD.exec(s);
  if (st) {
    out.phase = Number(st[1]);
    out.step = st[2].toLowerCase();
    s = s.slice(st[0].length);
  }
  const tag = TYPE_TAG.exec(s);
  if (tag && (tag.index < 40 || !st)) {
    out.type = TYPE_MAP[tag[1].toLowerCase().replace(/\s+/g, "")] ?? "build";
    s = s.slice(0, tag.index) + s.slice(tag.index + tag[0].length);
  }
  out.title = trimSep(s.replace(/\s{2,}/g, " "));
  return out;
}

/** True for a `##` heading that starts a new entry (a dated heading or a "Phase N / Step M" one). */
function isEntryHeading(text: string): boolean {
  const s = text.replace(/\*\*/g, "").trim();
  return DATE_HEAD.test(s) || STEP_HEAD.test(s);
}

function joinItems(lines: string[], re: RegExp): { first: string; text: string; line: number; m: RegExpExecArray }[] {
  const out: { first: string; text: string; line: number; m: RegExpExecArray }[] = [];
  for (const [l, n] of lines.map((x, i) => [x, i] as const)) {
    const m = re.exec(l);
    if (m) out.push({ first: l, text: (m[m.length - 1] ?? "").trim(), line: n, m });
    else if (out.length && l.trim() && (/^\s/.test(l) || !BULLET.test(l))) out[out.length - 1].text += ` ${l.trim()}`;
  }
  return out;
}

function parseSpec(body: string[], startLine: number): { spec: SpecItem[]; extra: string } {
  const spec: SpecItem[] = [];
  const extra: string[] = [];
  let cur: SpecItem | null = null;
  body.forEach((l, i) => {
    const m = ITEM.exec(l);
    if (m) {
      cur = { n: Number(m[1]), text: m[2].trim(), byAgent: false, line: startLine + i };
      spec.push(cur);
      return;
    }
    if (cur && l.trim() && /^\s+\S/.test(l)) {
      cur.text += ` ${l.trim()}`;
      return;
    }
    if (l.trim()) cur = null;
    extra.push(l);
  });
  for (const it of spec) {
    it.byAgent = /\(agent,\s*(?:pace\s+loop|mode\s+(?:batch|loop))\)/i.test(it.text);
    let t = it.text;
    const lab = LABEL.exec(t);
    if (lab) {
      it.label = lab[1].replace(/^files?$/i, "Files").replace(/^file plan$/i, "File plan").replace(/^hole$/i, "Hole").replace(/^owner$/i, "Owner").replace(/^tests?$/i, "Tests");
      t = t.slice(lab[0].length);
    }
    // "→" splits question from answer; "->" only right after a question mark ("x? -> y"), since
    // "->" also shows up in signatures ("f(x) -> int"). A labelled item (File plan, Hole) never splits.
    const arrow = it.label ? null : /\s→\s/.exec(t) ?? /\?\s*->\s/.exec(t);
    if (arrow) {
      it.question = t.slice(0, arrow.index + (arrow[0].startsWith("?") ? 1 : 0)).trim();
      it.answer = t.slice(arrow.index + arrow[0].length).trim();
    } else if (it.label) {
      it.answer = t.trim();
    }
  }
  return { spec, extra: extra.join("\n").trim() };
}

function finishEntry(e: DesignEntry, body: string[], start: number): void {
  // Meta and intro: lines before the first sub-heading.
  let i = 0;
  const intro: string[] = [];
  for (; i < body.length && !HEADING.test(body[i]); i++) {
    const l = body[i];
    const m = META.exec(l);
    if (m && l.trim().length < 400) {
      const key = m[1].trim();
      const value = m[2].trim();
      if (/^status$/i.test(key)) e.status = value;
      else if (/^repos?$/i.test(key)) e.repo = value.replace(/`/g, "");
      else e.meta.push({ key, value });
      continue;
    }
    intro.push(l);
  }
  e.intro = intro.join("\n").trim();
  // Sub-sections: every heading below the entry heading starts one; deeper ones stay in the body.
  let level = 0;
  let sec: { name: string; line: number; body: string[] } | null = null;
  const secs: { name: string; line: number; body: string[] }[] = [];
  for (; i < body.length; i++) {
    const h = HEADING.exec(body[i]);
    if (h && (!sec || h[1].length <= level)) {
      level = h[1].length;
      sec = { name: h[2].replace(/\*\*/g, "").trim(), line: start + i + 1, body: [] };
      secs.push(sec);
      continue;
    }
    sec?.body.push(body[i]);
  }
  let hasSpec = false;
  for (const s of secs) {
    if (/^SPEC\b/i.test(s.name)) {
      hasSpec = true;
      const p = parseSpec(s.body, s.line + 1);
      e.spec.push(...p.spec);
      e.specExtra = [e.specExtra, p.extra].filter(Boolean).join("\n\n");
    } else if (/^BUILD\s+notes?\b/i.test(s.name)) {
      const items = joinItems(s.body, BULLET);
      if (items.length) e.buildNotes.push(...items.map((x) => x.text));
      else e.buildNotes.push(...s.body.join("\n").split(/\n\s*\n/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean));
    } else {
      e.sections.push({ name: s.name, body: s.body.join("\n").trim(), line: s.line });
    }
  }
  e.shape = e.status !== undefined && hasSpec ? "current" : "old";
}

/** True for an entry with nothing but its heading. */
function isBare(e: DesignEntry): boolean {
  return !e.status && !e.repo && !e.meta.length && !e.intro && !e.spec.length && !e.specExtra && !e.buildNotes.length && !e.sections.length;
}

/**
 * Parses Implementation.md or ImplementationDone.md (or the old Design.md pair). An entry starts at a `##` heading that is dated or names
 * "Phase N / Step M"; any other `##` heading inside an entry is one of its sections (old shape). A
 * `##` heading before any entry starts an untitled old-shape entry.
 */
export function parseDesignDoc(text: string): DesignDoc {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  const doc: DesignDoc = { title: "", empty: true, entries: [], preamble: "" };
  const pre: string[] = [];
  let cur: { e: DesignEntry; body: string[]; start: number } | null = null;
  const all: { e: DesignEntry; body: string[]; start: number }[] = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const h = !fence && HEADING.exec(l);
    if (h && h[1].length === 1 && !doc.title && !cur) {
      doc.title = h[2].trim();
      return;
    }
    if (h && h[1].length === 2 && (isEntryHeading(h[2]) || !cur)) {
      const heading = h[2].replace(/\*\*/g, "").trim();
      const e: DesignEntry = {
        heading, line: i + 1, ...parseEntryHeading(heading),
        meta: [], intro: "", spec: [], specExtra: "", buildNotes: [], sections: [], shape: "old",
      };
      if (!isEntryHeading(h[2])) {
        // An untitled entry: the heading is its first section, not its name.
        e.title = "";
        e.heading = "";
        cur = { e, body: [l], start: i };
      } else cur = { e, body: [], start: i + 1 };
      all.push(cur);
      return;
    }
    if (cur) cur.body.push(l);
    else pre.push(l);
  });
  for (const c of all) {
    finishEntry(c.e, c.body, c.start);
    // A dated heading with nothing under it, right before the heading for the same step, is one
    // entry written as two headings ("## 2026-10-01 — Phase 2 / Step 0" then "## Phase 2 / Step 0 — X").
    const prev = doc.entries[doc.entries.length - 1];
    if (prev && prev.date && !c.e.date && isBare(prev) && (prev.step === undefined || (prev.phase === c.e.phase && prev.step === c.e.step))) {
      c.e.date = prev.date;
      if (!c.e.type) c.e.type = prev.type;
      doc.entries.pop();
    }
    doc.entries.push(c.e);
  }
  doc.preamble = pre.filter((l) => !/^_.*_$/.test(l.trim())).join("\n").trim();
  doc.empty = !doc.entries.length && !doc.preamble;
  return doc;
}

/**
 * ImplementationDone.md entries, newest first (dated entries by date, file order reversed within a day). An
 * undated entry takes the date of the entry before it, since the archive is appended in order.
 */
export function doneTimeline(doc: DesignDoc): DesignEntry[] {
  let last: string | undefined;
  return doc.entries
    .map((e) => {
      if (e.date) last = e.date;
      return e.date || !last ? e : { ...e, date: last };
    })
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (b.e.date ?? "").localeCompare(a.e.date ?? "") || b.i - a.i)
    .map((x) => x.e);
}

// ---- stage of the step in focus ----

export const STAGES = ["PLAN", "SPEC", "BUILD", "REVIEW", "CLOSE"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * Stage from an Implementation.md `Status:` line ("BUILD, hole not yet filled"). "REVIEW, last batch
 * committed" means ready to close. A done step is at CLOSE; a `[~]` step with no Status is at SPEC
 * (at BUILD for a quick or spike step, which has no SPEC).
 */
export function stageFromStatus(status: string | undefined, marker?: Marker, type?: StepType): { stage: Stage | null; detail: string } {
  const s = (status ?? "").trim();
  if (marker === "done") return { stage: "CLOSE", detail: "done" };
  const m = /^(SPEC|BUILD|REVIEW|CLOSE)\b[,:\s]*(.*)$/i.exec(s);
  // quick and spike have no SPEC: a step of those types in focus is building.
  if (!m) return { stage: marker === "focus" ? (type === "quick" || type === "spike" ? "BUILD" : "SPEC") : null, detail: s };
  const stage = m[1].toUpperCase() as Stage;
  if (stage === "REVIEW" && /last batch committed/i.test(m[2])) return { stage: "CLOSE", detail: m[2] };
  return { stage, detail: m[2] };
}

export interface StageStop {
  stage: Exclude<Stage, "PLAN">;
  /** Not used by this step type (quick and spike have no SPEC and no REVIEW). */
  skipped: boolean;
  /** What the user produces at this stop under the mode, or why it is waived. */
  note: string;
}

/** The SPEC > BUILD > REVIEW > CLOSE stops of one step, as the type and mode shape them. */
export function stageStops(type: StepType | undefined, mode: Mode = "pair"): StageStop[] {
  const short = type === "quick" || type === "spike";
  // An old [build+hole] step has logic to pair on; a plain build is wiring and tests.
  const logic = type === "build+hole";
  const spec = mode === "pair" ? "questions" : "agent answers";
  const build = type === "spike" ? "throwaway" : !logic ? "tests" : mode === "pair" ? "you say each move" : "agent builds";
  const review = mode === "pair" ? "summary, you commit" : mode === "batch" ? "you review the step once" : "report, no stop";
  const close = type === "spike" ? "findings, re-plan" : "journal + [x]";
  return [
    { stage: "SPEC", skipped: short, note: short ? "not used" : spec },
    { stage: "BUILD", skipped: false, note: type === "quick" ? "change + proof" : build },
    { stage: "REVIEW", skipped: short, note: short ? "not used" : review },
    { stage: "CLOSE", skipped: false, note: close },
  ];
}
