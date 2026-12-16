/**
 * Plan.md parser. Pure and dependency-free: the server, the web app, a future CLI subcommand and a
 * Claude Code mod all import it. Real Plan.md files are hand-edited and messy (long lines, bold,
 * links, notes between steps, sub-bullets), so it never throws: a line it does not understand is
 * kept as a note on the nearest phase or step.
 */

export type Marker = "todo" | "focus" | "done" | "dropped";
export type StepType = "build+hole" | "build" | "quick" | "spike";
/** Session mode from the `**Mode:**` header line: who starts each change and where the loop stops. */
export type Mode = "pair" | "batch" | "loop";
export const MODES: readonly Mode[] = ["pair", "batch", "loop"];
/** The old `**Pace:**` values, read when there is no Mode line: full and light pair, loop stays loop. */
export const PACE_TO_MODE: Readonly<Record<string, Mode>> = { full: "pair", light: "pair", loop: "loop" };

export interface DesignInfo {
  phase: number;
  step: string;
  /** The heading text after "## ", as written. */
  heading: string;
  type?: StepType;
  /** The `Status:` line under the heading, without the "Status:" prefix. */
  status?: string;
  /** The entry has a `### Code` section (session-design's implementation plan). */
  hasCode?: boolean;
  /** The entry's `Repo:` line (the step's target repo, as written). */
  repo?: string;
  /** The `### Code` section as checklist items (file references and the tests line). */
  codeItems?: CodeItem[];
  /** `### Code` bullets marked `pair` and not yet marked done (see openPairItems). */
  openPairItems?: number;
  /** The task of the first open pair item when it is marked "(pair, to design)": the user designs it before any move. */
  designNext?: string;
  line: number;
}

/** One checklist item of an entry's `### Code` section. */
export interface CodeItem {
  kind: "file" | "tests";
  /** The referenced path without `:line` or `::symbol` (file items only). */
  path?: string;
  /** What the checklist shows: `src/a.ts  parse: new branch`, `tests  6 cases`. */
  label: string;
  /** Test case bullets under the tests line. */
  cases?: number;
}

/** A step's `design:` link, relative to the session folder. */
export interface DesignLink {
  /** The link text; the path when the link is bare. */
  label: string;
  /** File path as written, without the anchor: `design/state.md`. */
  path: string;
  /** Heading anchor without "#", when there is one. */
  anchor?: string;
}

/** A numbered task under its step: `  - [x] 1.2 done and fail check the token`. */
export interface Task {
  marker: Marker;
  /** "1.2": the step's number, a dot, the task's own number. */
  id: string;
  /** The task's text without its number and its mark, continuation lines joined with spaces. */
  text: string;
  /** Who writes it in mode `pair`: `1.1 (pair) …` the user says each move, `1.1 (agent) …` the agent builds it. */
  who?: "pair" | "agent";
  /** 1-based line of the checkbox. */
  line: number;
}

export interface Step {
  marker: Marker;
  /** Kiro's optional-task star: `- [ ]*`. */
  optional: boolean;
  /** Phase number from the enclosing heading; null for steps outside any phase. */
  phase: number | null;
  /** "3", "2a"; null when the line has no "Step N". */
  step: string | null;
  /** Target repo named in parentheses after the step number: `Step 1 (repo-name) [build]:`. */
  repo?: string;
  type?: StepType;
  /** The tag as written when it was an old name (`learn`, `ship`) or odd spacing. */
  typeRaw?: string;
  /** The step text without the number, repo, tag, reason and outcome. */
  title: string;
  /** Text after "why ...:" (the one-line reason for the type). */
  reason?: string;
  outcome?: { date: string; text: string };
  /** Requirement ids from `covers: R1.1, R2.3`. */
  covers: string[];
  /** The feature-design section from `design: [label](design/state.md#outcomes)` (or a bare path). */
  designLink?: DesignLink;
  /** 1-based line of the checkbox. */
  line: number;
  /** The step's full text after the checkbox, continuation lines joined with spaces. */
  text: string;
  /** Sub-bullets and other lines that belong under this step. */
  notes: string[];
  /** The numbered tasks under this step, in file order; none on a small or an old step. */
  tasks: Task[];
  /** The Implementation.md record when it names this step. */
  design?: DesignInfo;
}

export interface Phase {
  /** Null for a section that holds steps but is not a "Phase N" heading (a backlog, the preamble). */
  number: number | null;
  title: string;
  line: number;
  steps: Step[];
  notes: string[];
}

export interface PlanModel {
  title: string;
  phases: Phase[];
  /** Lines before the first section heading (and outside steps). */
  preamble: string[];
  design?: DesignInfo;
  /**
   * `**Mode:** pair | batch | loop` from the header. With no Mode line, an old `**Pace:**` line maps
   * (full, light -> pair; loop -> loop); "pair" when neither is there or the value is unknown.
   */
  mode: Mode;
  /** The value as written when it was not a known mode (or pace), or the whole line when it could not be parsed (the model then says "pair"). */
  modeRaw?: string;
  /** 1-based line of the Mode line (or the old Pace line it was read from), when there is one. */
  modeLine?: number;
  /** Which header line gave the mode: "mode", the old "pace", or undefined when neither is there. */
  modeFrom?: "mode" | "pace";
  /** The step in focus: the first `[~]` step, else the step Implementation.md names. */
  focus?: Step;
  counts: Record<Marker, number> & { total: number };
}

const MARKERS: Record<string, Marker> = { " ": "todo", "~": "focus", x: "done", X: "done", "-": "dropped" };
const TYPE_ALIASES: Record<string, StepType> = {
  "build+hole": "build+hole", build: "build", quick: "quick", spike: "spike", learn: "build+hole", ship: "build",
};

const CHECKBOX = /^(\s*)[-*+]\s+\[([ xX~-])\](\*)?(?:\s+|$)(.*)$/;
// A numbered sub-task's text: "1.2 done and fail check the token" ("2a.1 ..." under Step 2a).
const TASK = /^(?:\*\*)?(\d+(?:[a-z]\d*)?\.\d+)(?:\*\*)?[:.]?\s+(.*)$/i;
/** A task's mark, right after its number: "(pair)", "(agent)", also "(pair, done)" and "(agent, was pair)". */
const TASK_WHO = /^[(\[`]\s*(pair|agent)\b[^)\]`]*[)\]`]\s*[:—–-]?\s*/i;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const PHASE_HEAD = /^(?:\*\*)?(?:\d{4}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+(\d+)\b(?:\*\*)?\s*(.*)$/i;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;
const TYPE_TAG = /\[\s*(build\s*\+\s*hole|build|quick|spike|learn|ship)\s*\]/i;
const OUTCOME = /\bOutcome\s+(\d{4}-\d\d-\d\d)\s*:\s*/i;
// "why" only counts after a separator ("— why build:", "-- why x, no hole:", "(why: ...)") or at the start.
const REASON = /(?:^|[—–;(.]|--|\s-)\s*why\b[^:]{0,40}:\s*/i;
// "**Mode:** pair", "- **Mode**: batch", "> Mode : loop" (or the old "**Pace:** loop") on its own
// line before the first phase. Group 1 is the key word, group 2 the value.
const MODE_PREFIX = String.raw`^\s*(?:>\s*)*(?:[-*+]\s+)?(?:\*\*|__)?(Mode|Pace)\b`;
const MODE_LINE = new RegExp(`${MODE_PREFIX}(?:\\*\\*|__)?\\s*:(?:\\*\\*|__)?\\s*(.*?)\\s*$`, "i");
// A line that looks like a Mode line but has no colon: "**Mode** loop", "Mode = loop".
const MODE_LIKE = new RegExp(`${MODE_PREFIX}(?:\\*\\*|__)?\\s*(?:[=—–-]|\\*\\*|__|$|[a-z]+\\s*$)`, "i");
const RID = String.raw`R\d+(?:\.\d+)*`;
// "covers: R1.1, R2.3", "covers R1.1; R1.2 and R2" (separators: comma, semicolon, "and").
const COVERS = new RegExp(String.raw`\bcovers\s*:?\s*(${RID}(?:\s*(?:[,;]\s*(?:and\s+)?|and\s+)${RID})*)`, "gi");

/** The text with every `covers: R1.1, R2.3` list cut out (for word counts). */
export function stripCovers(s: string): string {
  return s.replace(COVERS, " ");
}

/** Every id named by any "covers" in the text, upper case, no repeats. */
function coversIn(s: string): string[] {
  const ids: string[] = [];
  for (const m of s.matchAll(COVERS)) {
    for (const x of m[1].split(/\s*(?:[,;]|\band\b)\s*/i)) {
      const id = x.toUpperCase();
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

// "design: [state § Outcomes](design/state.md#outcomes)" or a bare "design: design/state.md#outcomes".
// Read from the raw text (emphasis kept, so a path with "__" survives); "**design:**" still matches.
// An angle-bracket target may hold spaces: "design: [t](<design/my topic.md#a>)".
const DESIGN_LINK = /\bdesign\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(?:\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^)\s]+))\s*\)|`?([^\s`()[\]]+\.md(?:#[^\s`)]*)?)`?)/i;
/** Matches the whole `design: ...` piece (for display code that hides it). */
export const DESIGN_LINK_TEXT = new RegExp(String.raw`[.;,]?\s*` + DESIGN_LINK.source + String.raw`[.;,]?`, "i");

/** The first `design:` link in a step's text. */
export function designLinkIn(s: string): DesignLink | undefined {
  const m = DESIGN_LINK.exec(s);
  if (!m) return undefined;
  // A bare link ends at the first space, so trailing sentence punctuation ("#outcomes," before covers:) is cut.
  const target = (m[2] ?? m[3] ?? m[4].replace(/[.,;:!?]+$/, "")).trim();
  const hash = target.indexOf("#");
  const path = hash < 0 ? target : target.slice(0, hash);
  const anchor = hash < 0 ? "" : target.slice(hash + 1);
  let p = path;
  try {
    p = decodeURI(path);
  } catch {
    /* keep as written */
  }
  return { label: m[1]?.replace(/\*\*|__/g, "").trim() || target, path: p, ...(anchor ? { anchor } : {}) };
}

/** Drop markdown emphasis so "**Step 2 [build]:**" parses like "Step 2 [build]:". */
function plain(s: string): string {
  return s.replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim();
}

function normType(raw: string): { type: StepType; typeRaw?: string } {
  const key = raw.toLowerCase().replace(/\s+/g, "");
  const type = TYPE_ALIASES[key] ?? "build";
  return key === type && raw === key ? { type } : { type, typeRaw: raw };
}

/** Trims separators left at the edges of a cut-out piece: "—", "--", ":", ";", ",". */
function trimSep(s: string): string {
  return s.replace(/^[\s:;,.—–-]+/, "").replace(/[\s:;,.—–-]+$/, "").trim();
}

/**
 * Splits one step's text (checkbox removed) into its parts. Order in real files:
 * `Step 2a (repo) [type]: title — why x: reason. Outcome 2026-01-01: text`, any part optional.
 */
export function parseStepText(raw: string): Pick<Step, "step" | "repo" | "type" | "typeRaw" | "title" | "reason" | "outcome" | "covers" | "designLink"> {
  let s = plain(raw);
  const out: ReturnType<typeof parseStepText> = { step: null, title: "", covers: [] };

  const head = /^Step\s+(\d+(?:[a-z]\d*)?)\b\s*/i.exec(s);
  if (head) {
    out.step = head[1].toLowerCase();
    s = s.slice(head[0].length);
    // Repo and tag may come in either order; take at most one of each from the front.
    for (let i = 0; i < 2; i++) {
      const repo = /^\(([^()]{1,80})\)\s*/.exec(s);
      if (repo && !out.repo) {
        out.repo = repo[1].replace(/`/g, "").trim();
        s = s.slice(repo[0].length);
        continue;
      }
      const tag = /^\[([^\]]{1,20})\]\s*/.exec(s);
      if (tag && !out.type && TYPE_TAG.test(tag[0])) {
        Object.assign(out, normType(TYPE_TAG.exec(tag[0])![1]));
        s = s.slice(tag[0].length);
      }
    }
    s = s.replace(/^[:.\s—–-]+/, "");
  }
  if (!out.type) {
    // A tag later in the line still counts ("Fix x [quick]: ...").
    const tag = TYPE_TAG.exec(s);
    if (tag) {
      Object.assign(out, normType(tag[1]));
      s = (s.slice(0, tag.index) + s.slice(tag.index + tag[0].length)).replace(/\s{2,}/g, " ").replace(/\s+([:;,])/g, "$1");
    }
  }

  out.covers = coversIn(s);
  const dl = designLinkIn(raw.replace(/\s+/g, " "));
  if (dl) out.designLink = dl;

  // Outcome runs to the end of the text; cut it first so the reason does not swallow it.
  const oc = OUTCOME.exec(s);
  if (oc) {
    out.outcome = { date: oc[1], text: s.slice(oc.index + oc[0].length).trim() };
    s = s.slice(0, oc.index);
  }
  const why = REASON.exec(s);
  if (why) {
    let r = trimSep(s.slice(why.index + why[0].length));
    if (why[0].includes("(") && r.endsWith(")")) r = r.slice(0, -1).trim();
    out.reason = r;
    s = s.slice(0, why.index);
  }
  // The covers: ids are drawn as chips; a mid-line "covers: R2.1" would show twice.
  out.title = trimSep(s.replace(COVERS, " ").replace(/\s+([,;.])/g, "$1").replace(/([,;])(?:\s*[,;])+/g, "$1").replace(/\s{2,}/g, " "));
  return out;
}

/** `## Phase 2 / Step 4 [build+hole] — title` and its `Status:` line, from Implementation.md. */
export function parseDesign(text: string): DesignInfo | undefined {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^#{2,3}\s+(?:\d{4}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+(\d+)\s*\/\s*Step\s+(\d+(?:[a-z]\d*)?)\b(.*)$/i.exec(lines[i]);
    if (!m) continue;
    const info: DesignInfo = { phase: Number(m[1]), step: m[2].toLowerCase(), heading: lines[i].replace(/^#+\s+/, "").trim(), line: i + 1 };
    const tag = TYPE_TAG.exec(m[3]);
    if (tag) info.type = normType(tag[1]).type;
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s/.test(lines[j]); j++) {
      const st = /^\s*(?:[-*+]\s+)?(?:\*\*)?Status(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/.exec(lines[j]);
      if (st) {
        info.status = st[1].trim();
        break;
      }
    }
    info.hasCode = hasCodeSection(lines.slice(i + 1));
    const repo = entryRepo(lines.slice(i + 1));
    if (repo) info.repo = repo;
    if (info.hasCode) {
      info.codeItems = codeItems(lines.slice(i + 1));
      info.openPairItems = openPairItems(lines.slice(i + 1));
      const next = designNext(lines.slice(i + 1));
      if (next) info.designNext = next;
    }
    return info;
  }
  return undefined;
}

/**
 * True when the lines (one entry's body) hold a `### Code` heading before the next `##` entry
 * heading. Fenced code blocks are skipped, since a snippet may hold a `#` line.
 */
export function hasCodeSection(lines: string[]): boolean {
  let fence = false;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) continue;
    if (/^#{1,2}\s/.test(l)) return false;
    if (/^###\s+(?:\*\*)?Code\b/i.test(l)) return true;
  }
  return false;
}

/** The `Repo:` line of one entry's body, as written (backticks dropped). */
function entryRepo(lines: string[]): string | undefined {
  for (const l of lines) {
    if (/^#{1,3}\s/.test(l)) return undefined;
    const m = /^\s*(?:[-*+]\s+)?(?:\*\*)?Repos?(?:\*\*)?\s*:(?:\*\*)?\s*`?([^`\s(,]+)/i.exec(l);
    if (m) return m[1];
  }
  return undefined;
}

const FILE_EXT = /\.(?:tsx?|jsx?|mjs|cjs|py|md|json|ya?ml|toml|sh|css|scss|html|sql|txt|go|rs|java|kt|rb|ini|cfg|lock|d\.ts)$/i;
const TESTS_LINE = /^(\s*)(?:([-*+])\s+)?(?:\*\*)?(?:tests?|test cases)(?:\*\*)?\s*:/i;

/** The path in a `path`, `path:12`, `path:12-20` or `path::symbol` reference, else undefined. */
function refPath(ref: string): string | undefined {
  const p = ref.trim().replace(/::[\w.$<>#-]+$/, "").replace(/:\d+(?:-\d+)?$/, "");
  if (!/^[\w.@~/+-]+$/.test(p) || /^\.+$/.test(p)) return undefined;
  return p.includes("/") || FILE_EXT.test(p) ? p : undefined;
}

/**
 * Checklist items from one entry's body lines (after its heading): each bullet of the
 * `### Code` section whose first backticked text is a path is a file item (deduped by
 * path); a `Tests:` or `Test cases:` line is the one tests item, and the bullets under
 * it are its cases. Fenced blocks are skipped; the section ends at the next heading.
 */
export function codeItems(lines: string[]): CodeItem[] {
  const out: CodeItem[] = [];
  const seen = new Set<string>();
  let inCode = false;
  let fence = false;
  // While set, bullets indented deeper than this are test cases: -1 after a plain Tests line.
  let testsIndent: number | null = null;
  let tests: CodeItem | undefined;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence || /^\s*(```|~~~)/.test(l)) continue;
    if (/^#{1,3}\s/.test(l)) {
      if (inCode) break;
      inCode = /^###\s+(?:\*\*)?Code\b/i.test(l);
      continue;
    }
    if (!inCode || !l.trim()) continue;
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(l);
    if (testsIndent !== null && tests) {
      if (bullet && bullet[1].length > testsIndent) {
        tests.cases = (tests.cases ?? 0) + 1;
        continue;
      }
      testsIndent = null;
    }
    const t = TESTS_LINE.exec(l);
    if (t && !tests) {
      tests = { kind: "tests", label: "tests", cases: 0 };
      out.push(tests);
      testsIndent = t[2] ? t[1].length : -1;
      continue;
    }
    if (!bullet) continue;
    const m = /^[^`]*`([^`]+)`(.*)$/.exec(bullet[2]);
    const path = m ? refPath(m[1]) : undefined;
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const note = m![2].replace(/^[\s:—–-]+/, "").replace(/`/g, "").trim();
    out.push({ kind: "file", path, label: note ? `${path}  ${note}` : path });
  }
  if (tests?.cases) tests.label = `tests  ${tests.cases} case${tests.cases === 1 ? "" : "s"}`;
  return out;
}

// session-design marks each `### Code` item `pair` or `agent`: "(pair)", "[pair]" or "`pair`".
// It defines no done mark; the user closes an item ("next item"), and the agent then writes
// "done" in the same mark: "(pair, done)", "[pair done]".
const PAIR_MARK = /[(\[`]\s*pair\b([^)\]`]*)[)\]`]/i;

/**
 * How many bullets of one entry's `### Code` section are marked `pair` and not done: the
 * `open_pair_items` that workflow_next.py takes at BUILD. Fenced blocks are skipped; the section
 * ends at the next heading.
 */
export function openPairItems(lines: string[]): number {
  return pairScan(lines).open;
}

/** The first open pair item's task ("2b.3", "the step" without one) when its mark says "to design". */
export function designNext(lines: string[]): string | undefined {
  return pairScan(lines).next;
}

function pairScan(lines: string[]): { open: number; next?: string } {
  let next: string | undefined;
  let inCode = false;
  let fence = false;
  let open = 0;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (/^#{1,3}\s/.test(l)) {
      if (inCode) break;
      inCode = /^###\s+(?:\*\*)?Code\b/i.test(l);
      continue;
    }
    if (!inCode || !/^\s*[-*+]\s/.test(l)) continue;
    const m = PAIR_MARK.exec(l);
    if (!m || /\bdone\b/i.test(m[1])) continue;
    if (++open === 1 && /\bto design\b/i.test(m[1])) next = /\b\d+(?:[a-z]\d*)?\.\d+\b/i.exec(l.slice(0, m.index))?.[0] ?? "the step";
  }
  return { open, next };
}

/** A `Status:` past the SPEC questions: "SPEC answered", or any BUILD, DEBUG or REVIEW status. */
export function pastSpec(status: string | undefined): boolean {
  const s = (status ?? "").trim();
  return /^SPEC\s+answered\b/i.test(s) || /^(BUILD|DEBUG|REVIEW)\b/i.test(s);
}

/**
 * True when a build step's Implementation.md entry is past SPEC but has no `### Code` section
 * (workflow_next.py's `code_plan`, required before "go"). quick and spike steps have no SPEC.
 */
export function missingCodeSection(type: StepType | undefined, status: string | undefined, hasCode: boolean | undefined): boolean {
  return (type === "build" || type === "build+hole") && pastSpec(status) && hasCode !== true;
}

/** Parses Plan.md (or PlanDone.md) text, joining Implementation.md's step record when given. */
export function parsePlan(planText: string, designText?: string): PlanModel {
  const lines = String(planText ?? "").replace(/\r/g, "").split("\n");
  const model: PlanModel = {
    title: "", phases: [], preamble: [], mode: "pair",
    counts: { todo: 0, focus: 0, done: 0, dropped: 0, total: 0 },
  };
  let phase: Phase | null = null;
  let step: Step | null = null;
  let stepIndent = 0;
  let task: Task | null = null;
  let taskIndent = 0;
  let inFence = false;
  // The level of the heading that opened the current phase; a heading at that level or above closes it.
  let phaseLevel = 0;

  const ensurePhase = (): Phase => {
    if (!phase) {
      phase = { number: null, title: "", line: 0, steps: [], notes: [] };
      model.phases.push(phase);
    }
    return phase;
  };
  const note = (l: string) => {
    if (step) step.notes.push(l);
    else if (phase) phase.notes.push(l);
    else model.preamble.push(l);
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    if (inFence || /^\s*(```|~~~)/.test(l)) {
      note(l);
      continue;
    }

    const h = HEADING.exec(l);
    if (h) {
      const level = h[1].length;
      const text = plain(h[2]);
      const ph = PHASE_HEAD.exec(text);
      step = null;
      if (level === 1 && !model.title) {
        model.title = text;
        continue;
      }
      if (ph && level >= 2) {
        phase = { number: Number(ph[1]), title: trimSep(ph[2]), line: i + 1, steps: [], notes: [] };
        phaseLevel = level;
        model.phases.push(phase);
        continue;
      }
      if (phase && phase.number !== null && level > phaseLevel) {
        note(l);
        continue;
      }
      // Any other section heading closes the phase; its own checkboxes form a phase with no number.
      phase = { number: null, title: text, line: i + 1, steps: [], notes: [] };
      phaseLevel = level;
      model.phases.push(phase);
      continue;
    }

    const cb = CHECKBOX.exec(l);
    const indent = cb ? cb[1].replace(/\t/g, "    ").length : 0;
    // A step is a checkbox at the left margin, or any checkbox that says "Step N"; an indented
    // checkbox without "Step" is a sub-task of the step above it.
    const isStep = cb && (indent <= 1 || /^(?:\*\*)?Step\s+\d/i.test(cb[4]) || !step);
    if (cb && isStep) {
      const parts = parseStepText(cb[4]);
      step = {
        marker: MARKERS[cb[2]] ?? "todo",
        optional: !!cb[3],
        phase: ensurePhase().number,
        ...parts,
        line: i + 1,
        text: cb[4].trim(),
        notes: [],
        tasks: [],
      };
      stepIndent = indent;
      task = null;
      ensurePhase().steps.push(step);
      continue;
    }

    const tm = cb && step && TASK.exec(cb[4].trim());
    if (cb && step && tm) {
      const who = TASK_WHO.exec(tm[2]);
      task = { marker: MARKERS[cb[2]] ?? "todo", id: tm[1], text: tm[2].slice(who?.[0].length ?? 0).trim(), line: i + 1 };
      if (who) task.who = who[1].toLowerCase() as Task["who"];
      taskIndent = indent;
      step.tasks.push(task);
      continue;
    }
    if (step && task && l.trim() && !LIST_ITEM.test(l) && l.search(/\S/) > taskIndent) {
      task.text = `${task.text} ${l.trim()}`; // a wrapped task line
      continue;
    }

    if (step && l.trim() && !LIST_ITEM.test(l) && /^\s+/.test(l) && l.search(/\S/) > stepIndent) {
      // A wrapped continuation of the step line: fold it into the text and re-read the parts.
      step.text = `${step.text} ${l.trim()}`;
      const keepType = step.type;
      Object.assign(step, parseStepText(step.text));
      if (!step.type && keepType) step.type = keepType;
      continue;
    }
    if (step && l.trim() && !(/^\s/.test(l) || (cb && indent > stepIndent))) {
      // Text back at the margin ends the step; it belongs to the phase.
      step = null;
    }
    if (!l.trim()) {
      // A blank line keeps the step open only when indented content follows.
      const nxt = lines.slice(i + 1).find((x) => x.trim());
      if (step && !(nxt && /^\s+\S/.test(nxt))) step = null;
      continue;
    }
    note(l);
  }

  // Outcome may sit on a sub-bullet of the step instead of the step line.
  for (const p of model.phases) {
    for (const s of p.steps) {
      if (!s.outcome) {
        for (const n of s.notes) {
          const oc = OUTCOME.exec(plain(n));
          if (oc) {
            const t = plain(n);
            s.outcome = { date: oc[1], text: t.slice(oc.index + oc[0].length).trim() };
            break;
          }
        }
      }
      // covers: may also sit on the step's indented note or sub-bullet lines.
      for (const n of s.notes) {
        for (const id of coversIn(plain(n))) if (!s.covers.includes(id)) s.covers.push(id);
        if (!s.designLink) {
          const dl = designLinkIn(n.replace(/\s+/g, " "));
          if (dl) s.designLink = dl;
        }
      }
      model.counts[s.marker]++;
      model.counts.total++;
    }
  }
  // The Mode line: before the first "## Phase" heading; of two lines with the same key the first
  // counts. A Mode line with a known value wins over an old Pace line, wherever each one is. A bare
  // or unknown-value Mode line is kept as modeRaw (drift flags it), and the mode then falls back to
  // a valid Pace line, else pair.
  let modeFence = false;
  const found: Partial<Record<"mode" | "pace", { raw: string; value?: string; line: number }>> = {};
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) {
      modeFence = !modeFence;
      continue;
    }
    if (modeFence) continue;
    const h = HEADING.exec(l);
    if (h && h[1].length >= 2 && PHASE_HEAD.test(plain(h[2]))) break;
    const mm = MODE_LINE.exec(l);
    const like = mm ? null : MODE_LIKE.exec(l);
    const key = ((mm ?? like)?.[1] ?? "").toLowerCase() as "mode" | "pace" | "";
    if (!key || found[key]) continue;
    if (mm) {
      const v = plain(mm[2]).replace(/[`*_]/g, "").trim();
      found[key] = { value: v.toLowerCase().split(/[\s(—–-]/)[0], raw: v || l.trim(), line: i + 1 };
    } else found[key] = { raw: l.trim(), line: i + 1 };
  }
  const fromMode = found.mode?.value !== undefined && (MODES as readonly string[]).includes(found.mode.value) ? (found.mode.value as Mode) : undefined;
  const fromPace = found.pace?.value !== undefined ? PACE_TO_MODE[found.pace.value] : undefined;
  if (found.mode) {
    // A Mode line names the line drift points at, even when its value falls back to Pace.
    model.modeLine = found.mode.line;
    model.modeFrom = "mode";
    if (fromMode) model.mode = fromMode;
    else {
      model.modeRaw = found.mode.raw;
      if (fromPace) model.mode = fromPace;
    }
  } else if (found.pace) {
    model.modeLine = found.pace.line;
    model.modeFrom = "pace";
    if (fromPace) model.mode = fromPace;
    else model.modeRaw = found.pace.raw;
  }
  // Drop empty sections that are neither phases nor hold steps (context, notes, open questions).
  model.phases = model.phases.filter((p) => p.number !== null || p.steps.length);

  const design = designText ? parseDesign(designText) : undefined;
  if (design) {
    model.design = design;
    const hit = allSteps(model).find((s) => s.phase === design.phase && s.step === design.step);
    if (hit) hit.design = design;
  }
  model.focus = allSteps(model).find((s) => s.marker === "focus") ?? allSteps(model).find((s) => s.design);
  return model;
}

/** Task progress of a step: done of the tasks still counted, and the one in progress (else the next open one). */
export function taskProgress(s: Pick<Step, "tasks">): { done: number; total: number; now?: Task } {
  const live = s.tasks.filter((t) => t.marker !== "dropped");
  const now = live.find((t) => t.marker === "focus") ?? live.find((t) => t.marker === "todo");
  return { done: live.filter((t) => t.marker === "done").length, total: live.length, ...(now ? { now } : {}) };
}

export function allSteps(m: PlanModel): Step[] {
  return m.phases.flatMap((p) => p.steps);
}

/** Phase progress: done of the steps still counted (dropped steps are left out). */
export function phaseProgress(p: Phase): { done: number; total: number } {
  const live = p.steps.filter((s) => s.marker !== "dropped");
  return { done: live.filter((s) => s.marker === "done").length, total: live.length };
}

// ---------------------------------------------------------------------------------------------
// The last paired step, across sessions. It lives here, not in drift.ts, so the agent-turn mod
// gets it in the same vendored bundle as the parser.

/**
 * Days since the last paired step after which it is reported as "due". The one place this number
 * lives: skills name it as "the due mark".
 */
export const PAIR_DUE_DAYS = 14;

export interface PairedStep {
  session: string;
  /** The journal stamp, `YYYY-MM-DD HH:MM` (or `YYYY-MM-DD` on a date-only line). */
  stamp: string;
  /** 1-based line in that session's Journal.md. */
  line: number;
  /** Whole days from the stamp's date to today. */
  days: number;
}

// A `code` entry: "- [2026-11-18 14:22] code: ...".
const CODE_ENTRY = /^[-*]\s+\[(\d{4}-\d\d-\d\d(?: \d\d:\d\d)?)\]\s*code\s*:\s*(.*)$/i;
// session-plan's CLOSE line says "paired (N moves)"; N = 0 is not a paired step.
const PAIRED = /\bpaired\s*\(\s*(\d+)\s+moves?\s*\)/gi;
// Journals from before mode pair: "hole owned (code|tests|pseudo)", and older still "the user
// hand-wrote ...", "user wrote the pseudocode" or "user wrote the failing tests". They still count.
// "hole assisted", "hole waived", "filled by the agent" and "assisted, not owned" do not match.
const OWNED = /\bhole owned\b|\buser hand[- ]wrote\b|\buser wrote the (?:pseudocode|failing tests|tests)\b/i;

function isPaired(text: string): boolean {
  // Any "paired (N moves)" with N >= 1 counts, not only the first one on the line.
  return [...text.matchAll(PAIRED)].some((m) => Number(m[1]) >= 1) || OWNED.test(text);
}

function dayNumber(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * The newest `code` journal line, over every given session, that records a paired step
 * (`paired (N moves)` with N >= 1, or an old "hole owned" line). `today` is YYYY-MM-DD
 * (default: the local date). Null when no journal has one.
 */
export function lastPairedStep(journals: { session: string; text: string }[], today?: string): PairedStep | null {
  const now = today ?? (() => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  })();
  let best: PairedStep | null = null;
  for (const j of journals) {
    String(j.text ?? "").replace(/\r/g, "").split("\n").forEach((l, i) => {
      const m = CODE_ENTRY.exec(l);
      if (!m || !isPaired(m[2])) return;
      if (best && m[1] <= best.stamp) return;
      best = { session: j.session, stamp: m[1], line: i + 1, days: Math.max(0, dayNumber(now) - dayNumber(m[1].slice(0, 10))) };
    });
  }
  return best;
}

/** True when the last paired step is older than PAIR_DUE_DAYS, or there is none. */
export function pairDue(h: PairedStep | null): boolean {
  return !h || h.days > PAIR_DUE_DAYS;
}

/** One line, only meant for a session in mode `pair`: "Last paired step: 13 days ago (orders-app, 2026-11-18)", plus "due" past PAIR_DUE_DAYS. */
export function pairedStepLine(h: PairedStep | null, withWhere = true): string {
  const due = pairDue(h) ? ` - due (over ${PAIR_DUE_DAYS} days)` : "";
  if (!h) return `Last paired step: none in any Journal.md${due}`;
  const ago = h.days === 0 ? "today" : h.days === 1 ? "1 day ago" : `${h.days} days ago`;
  return `Last paired step: ${ago}${withWhere ? ` (${h.session}, ${h.stamp.slice(0, 10)})` : ""}${due}`;
}

// Old names, kept until the agent-turn mod's rework (it still imports them from the vendored bundle).
/** @deprecated Use PAIR_DUE_DAYS. */
export const HOLE_DUE_DAYS = PAIR_DUE_DAYS;
/** @deprecated Use PairedStep. */
export type OwnedHole = PairedStep;
/** @deprecated Use lastPairedStep. */
export const lastOwnedHole = lastPairedStep;
/** @deprecated Use pairDue. */
export const holeDue = pairDue;
/** @deprecated Use pairedStepLine. */
export const ownedHoleLine = pairedStepLine;
