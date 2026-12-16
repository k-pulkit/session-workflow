/**
 * Alignment: the dashboard version of /session-flow's read-only check. Runs the drift checks, the
 * requirement coverage and a few shape checks over one session's files, and says for each issue
 * which skill owns the fix and what to paste into Claude Code. Pure and dependency-free (only the
 * other shared parsers); it never throws.
 */
import { parseDesignDoc, STEP_FILE, type StepFiles } from "./design.js";
import { driftCheck, HEADER_WORDS, planSize, STEP_WORDS, TASK_WORDS, type DriftInput, type DriftIssue, type PlanSize } from "./drift.js";
import { parsePlan, type Step } from "./plan.js";
import { citingSteps, coverage, parseRequirements } from "./requirements.js";

export type Severity = "error" | "warn" | "info";
/** The skill that may change the file the issue is in; null when nothing needs doing. */
export type Owner = "session-plan" | "session-design" | "session-executor" | "session-flow tidy" | "session-flow align" | null;

export interface AlignIssue {
  kind: string;
  severity: Severity;
  file: string;
  /** 1-based; 0 when the issue is about the whole file. */
  line: number;
  message: string;
  owner: Owner;
  /** What the fix is, in one sentence. */
  fix: string;
  /** A ready-to-paste Claude Code prompt; empty when there is nothing to do. */
  prompt: string;
}

export interface AlignInput {
  session: string;
  plan?: string;
  planDone?: string;
  design?: string;
  designDone?: string;
  /** Which step-design pair `design` came from (default: the new names). */
  stepFiles?: StepFiles;
  /** False when the session has no Session.md (an info note); undefined skips the check. */
  sessionMd?: boolean;
  journal?: string;
  /** Undefined when the session has no Requirements.md. */
  requirements?: string;
  /** YYYY-MM-DD, passed on to the journal check. */
  today?: string;
  /** Reads a session-relative file, for the design-link check (skipped without it). */
  readFile?: DriftInput["readFile"];
}

/** Issue kinds a "slim the plan" pass through session-plan fixes. */
export const SLIM_KINDS = ["step-size", "header-size", "plan-section"] as const;

/** True when the issues hold at least one plan-shape issue that slimming fixes. */
export function needsSlim(issues: Pick<AlignIssue, "kind">[]): boolean {
  return issues.some((x) => (SLIM_KINDS as readonly string[]).includes(x.kind));
}

/** Step-file names, plan shape, markers and types, and a missing Session.md: what one align run fixes. */
export const ALIGN_KINDS = [
  "step-file-old-name", "step-file-both", ...SLIM_KINDS, "design-link",
  "plan-marker", "untyped-step", "old-type", "focus-count", "task-number", "task-focus", "task-open", "phase-finished", "phase-duplicate", "session-md-missing",
] as const;

/** True when session-flow's align mode has work to do (it then supersedes the slim-only prompt). */
export function needsAlign(issues: Pick<AlignIssue, "kind">[]): boolean {
  return issues.some((x) => (ALIGN_KINDS as readonly string[]).includes(x.kind));
}

/** Plan.md size, as the Alignment view shows it: words in steps vs. words that are not plan. */
export function planSizeOf(plan: string | undefined): PlanSize {
  return planSize(plan);
}

export interface AlignCounts { error: number; warn: number; info: number }

const SEV_ORDER: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

function name(s: Pick<Step, "phase" | "step">): string {
  return s.step ? (s.phase !== null ? `Phase ${s.phase} / Step ${s.step}` : `Step ${s.step}`) : "a step";
}

/** Maps one drift issue to an alignment issue with its owner and prompt. */
function fromDrift(x: DriftIssue, session: string, stepFile = STEP_FILE): AlignIssue | null {
  const at = `${x.file}${x.line ? `:${x.line}` : ""}`;
  const base = { kind: x.kind, file: x.file, line: x.line, message: x.message };
  // Same severity as `check --drift`: what fails the CLI is an error here, its warnings stay warnings.
  const severity: Severity = x.info ? "info" : x.warn ? "warn" : "error";
  switch (x.kind) {
    case "legacy":
      return { ...base, severity: "info", owner: null, fix: "Nothing to do: Journal.md is append-only, old lines stay as written.", prompt: "" };
    case "journal-time":
    case "journal-type":
    case "journal-shape":
      return {
        ...base, severity, owner: "session-plan",
        fix: "Leave the line (Journal.md is append-only); make sure new lines use `- [YYYY-MM-DD HH:MM] type: text`.",
        prompt: `Use session-plan on session ${session}: ${at} is not in the Journal line format. Leave it as written (append-only) and make sure new lines follow the format.`,
      };
    case "untyped-step":
      return { ...base, severity, owner: "session-plan", fix: "Give the step a type: build, quick or spike.", prompt: `Use session-plan on session ${session}: the step at ${at} has no type tag. Propose build, quick or spike with a one-line reason.` };
    case "old-type":
      return { ...base, severity, owner: "session-plan", fix: "Retype old tags: learn → build+hole, ship → build.", prompt: `Use session-plan on session ${session}: retype the old-tagged steps in Plan.md (learn → build+hole, ship → build), starting with ${at}.` };
    case "focus-count":
      return { ...base, severity: "error", owner: "session-plan", fix: "Keep one step [~]; set the others back to [ ].", prompt: `Use session-plan on session ${session}: ${x.message}. Ask me which one stays in focus and set the others back to [ ].` };
    case "mode":
      return { ...base, severity, owner: "session-plan", fix: "Write the Mode line as pair, batch or loop.", prompt: `Use session-plan on session ${session}: the Mode line at ${at} is not understood. Ask me for the mode (pair, batch or loop) and rewrite the line as \`**Mode:** <mode>\`.` };
    case "phase-finished":
      return {
        ...base, severity, owner: "session-plan",
        fix: "Move the finished phase to PlanDone.md.",
        prompt: `Use session-plan on session ${session}: ${x.message.replace(/ has no .*/, "")} is finished; move it to PlanDone.md.`,
      };
    case "design-missing": {
      const who = x.step ?? "the step in focus";
      return {
        ...base, severity, owner: "session-design",
        fix: `Write the step's SPEC into ${stepFile}.`,
        prompt: `Use session-design on session ${session}: ${who} is in focus but ${stepFile} has no entry for it. Write its SPEC (answers, ### Code section) into ${stepFile}.`,
      };
    }
    case "implementation-code": {
      const who = x.step ?? "the step in focus";
      return {
        ...base, severity, owner: "session-design",
        fix: `Ask session-design to add the ### Code section to ${stepFile} for ${who}.`,
        prompt: `Use session-design on session ${session}: ${stepFile} has no ### Code section for ${who}. Write it now from the files the step touches (code references, interfaces, test cases); keep the SPEC answers as they are.`,
      };
    }
    case "design-status":
      return null; // handled with the step file's shape check below
    case "step-file-both":
      return {
        ...base, severity: "warn", owner: "session-flow align",
        fix: "Ask session-flow to align the session: it renames the old pair after you review the align draft.",
        prompt: `/session-flow align session ${session}: both Design.md and Implementation.md exist. Draft the align run in drafts/Align.draft.md and stop for my review.`,
      };
    case "step-file-old-name":
      return {
        ...base, severity: "info", owner: "session-flow align",
        fix: "Optional: align the session to rename Design.md / DesignDone.md to Implementation.md / ImplementationDone.md (content unchanged).",
        prompt: `/session-flow align session ${session}: rename Design.md / DesignDone.md to Implementation.md / ImplementationDone.md. Draft the align run in drafts/Align.draft.md and stop for my review.`,
      };
    case "step-size": {
      const who = x.step ?? `the step at ${at}`;
      return {
        ...base, severity: "warn", owner: "session-plan",
        fix: `Ask session-plan to slim the plan: move ${who}'s detail to design/<topic>.md and link it with design:, so the step is under ${STEP_WORDS} words.`,
        prompt: `Use session-plan on session ${session}: slim the plan. ${who} (${at}) is too long (${x.message.replace(/^.* is /, "")}). Move its detail to design/<topic>.md, keep a one-line step with a design: link, and draft the change in drafts/Plan.slim.draft.md for my review.`,
      };
    }
    case "task-number":
    case "task-focus":
    case "task-open": {
      const fix = x.kind === "task-number" ? "Number the tasks after their step: 2.1, 2.2 under Step 2."
        : x.kind === "task-focus" ? "Keep one task [~] in the step in focus; set the others back to [ ]."
        : "Finish the open tasks and tick them, or drop them with [-]; a done step has none open.";
      return { ...base, severity, owner: "session-plan", fix, prompt: `Use session-plan on session ${session}: ${x.message} (${at}). ${fix} Ask me when it is not clear which.` };
    }
    case "task-missing": {
      const who = x.step ?? `the step at ${at}`;
      return {
        ...base, severity: "warn", owner: "session-plan",
        fix: 'Split the step into tasks, one behavior each: "  - [ ] 2.1 …" under Step 2. One small change only? Add "no tasks: <why>" to its line.',
        prompt: `Use session-plan on session ${session}: ${who} (${at}) is open and has no tasks. Read its design and the code it touches, propose its numbered tasks (one behavior with its own tests each, at most ${TASK_WORDS} words), and write them into Plan.md after I approve. If it is only one or two small changes, propose "no tasks: <why>" on the step line instead.`,
      };
    }
    case "task-who":
      return {
        ...base, severity: "warn", owner: "session-plan",
        fix: 'Say who writes each open task, right after its number: "2.1 (pair) …" you say each move, "2.2 (agent) …" the agent builds it.',
        prompt: `Use session-plan on session ${session}: ${x.message} (${at}). Propose (pair) or (agent) for each, with a few words on why: pair for real logic I should write move by move, agent for wiring, config and plumbing. Show me the list, let me switch any, then write the marks into Plan.md right after the task numbers. Change nothing else.`,
      };
    case "task-size":
      return {
        ...base, severity: "warn", owner: "session-plan",
        fix: "Shorten the task to one line, or split it; the detail goes into the step's design.",
        prompt: `Use session-plan on session ${session}: ${x.message} (${at}). Shorten it to one line or split it into two tasks, and show me the change.`,
      };
    case "header-size":
      return {
        ...base, severity: "warn", owner: "session-plan",
        fix: `Ask session-plan to slim the plan: keep the goal, repos and mode in the header (under ${HEADER_WORDS} words); move rules and history to Session.md and dated decisions to Journal decision lines.`,
        prompt: `Use session-plan on session ${session}: slim the plan. The Plan.md header is too long (${x.message}). Keep the goal, repos and mode; move rules and history to Session.md and dated decisions to Journal decision lines. Draft it in drafts/Plan.slim.draft.md for my review.`,
      };
    case "plan-section": {
      const sec = /section "([^"]*)"/.exec(x.message)?.[1] ?? "this section";
      return {
        ...base, severity: "warn", owner: "session-plan",
        fix: `Ask session-plan to slim the plan: move "${sec}" out of Plan.md (rules, notes, open questions and later-phase ideas go to Session.md; feature design to design/<topic>.md).`,
        prompt: `Use session-plan on session ${session}: slim the plan. Plan.md has the section "${sec}" (${at}), which is not a phase. Move it to Session.md (rules, notes, open questions, later-phase ideas) or design/<topic>.md (feature design). Draft it in drafts/Plan.slim.draft.md for my review.`,
      };
    }
    case "design-link":
      return {
        ...base, severity: "warn", owner: "session-plan",
        fix: "Fix the step's design: link to an existing design/<topic>.md file and heading, or write that design section.",
        prompt: `Use session-plan on session ${session}: ${x.message} (${at}). Fix the link, or add the missing design section.`,
      };
    default:
      return { ...base, severity: "warn", owner: null, fix: "", prompt: "" };
  }
}

/** Every check over one session, sorted by severity, then file and line. */
export function alignmentCheck(input: AlignInput): AlignIssue[] {
  const s = input.session;
  const out: AlignIssue[] = [];
  const stepFile = input.stepFiles?.file ?? STEP_FILE;
  for (const x of driftCheck({ journal: input.journal, plan: input.plan, design: input.design, stepFiles: input.stepFiles, today: input.today, readFile: input.readFile })) {
    const a = fromDrift(x, s, stepFile);
    if (a) out.push(a);
  }

  const plan = parsePlan(input.plan ?? "", input.design);
  const done = parsePlan(input.planDone ?? "");
  const planLines = String(input.plan ?? "").replace(/\r/g, "").split("\n");

  // Checkboxes with a marker the workflow does not define ([/], [o], [?]).
  planLines.forEach((l, i) => {
    const m = /^\s*[-*+]\s+\[([^\]])\]/.exec(l);
    if (m && !" xX~-".includes(m[1])) {
      out.push({
        kind: "plan-marker", severity: "warn", file: "Plan.md", line: i + 1, owner: "session-plan",
        message: `unknown step marker [${m[1]}] (want [ ], [~], [x] or [-])`,
        fix: "Use one of the four markers.",
        prompt: `Use session-plan on session ${s}: Plan.md:${i + 1} has the marker [${m[1]}]. Ask me what it means and set it to [ ], [~], [x] or [-].`,
      });
    }
  });

  if (plan.modeLine === undefined && input.plan !== undefined) {
    out.push({
      kind: "mode-missing", severity: "info", file: "Plan.md", line: 0, owner: "session-plan",
      message: "no Mode line; read as pair",
      fix: "Optional: add `**Mode:** pair | batch | loop` under the header.",
      prompt: `Use session-plan on session ${s}: Plan.md has no Mode line. Ask me which mode I want (pair, batch or loop) and add it to the header.`,
    });
  }

  if (input.sessionMd === false) {
    out.push({
      kind: "session-md-missing", severity: "info", file: "Session.md", line: 0, owner: "session-plan",
      message: "no Session.md (how the session runs, open questions, notes)",
      fix: "Optional: align the session; its slim step writes Session.md from the plan's rules and notes.",
      prompt: `Use session-plan on session ${s}: the session has no Session.md. Draft one (how we work, open questions, notes) from Plan.md in drafts/Session.draft.md for my review.`,
    });
  }

  // Phase numbers in both files. Only a PlanDone phase with a finished step counts: one holding
  // only [-] steps is not "done work". (A finished phase still in Plan.md comes from driftCheck.)
  const doneNums = new Set(done.phases.filter((p) => p.number !== null && p.steps.some((x) => x.marker === "done")).map((p) => p.number));
  for (const p of plan.phases) {
    if (p.number === null || !p.steps.length) continue;
    const open = p.steps.some((x) => x.marker === "todo" || x.marker === "focus");
    if (open && doneNums.has(p.number)) {
      out.push({
        kind: "phase-duplicate", severity: "warn", file: "Plan.md", line: p.line, owner: "session-plan",
        message: `Phase ${p.number} is in both Plan.md and PlanDone.md`,
        fix: "Renumber the open phase, or merge the two.",
        prompt: `Use session-plan on session ${s}: Phase ${p.number} appears in both Plan.md and PlanDone.md. Ask me whether to renumber or merge.`,
      });
    }
  }

  // The step file (Implementation.md): shape, Status, and whether it names the step in focus.
  const design = parseDesignDoc(input.design ?? "");
  const entry = design.entries[0];
  if (!design.empty && !entry) {
    out.push({
      kind: "design-old-shape", severity: "warn", file: stepFile, line: 1, owner: "session-flow tidy",
      message: `${stepFile} has text but no \`## Phase N / Step M\` entry (old shape)`,
      fix: `Archive it and reset ${stepFile} to the empty scaffold.`,
      prompt: `/session-flow tidy session ${s}: archive old-shape ${stepFile} and reset it to the empty scaffold.`,
    });
  }
  if (!design.empty && entry) {
    if (!entry.step && entry.shape === "old") {
      out.push({
        kind: "design-old-shape", severity: "warn", file: stepFile, line: entry.line, owner: "session-flow tidy",
        message: `${stepFile} is in an old shape (no \`## Phase N / Step M\` heading, no Status line)`,
        fix: `Archive it and reset ${stepFile} to the empty scaffold.`,
        prompt: `/session-flow tidy session ${s}: archive old-shape ${stepFile} and reset it to the empty scaffold.`,
      });
    } else if (entry.status === undefined) {
      out.push({
        kind: "design-status", severity: "warn", file: stepFile, line: entry.line, owner: "session-executor",
        message: `${stepFile} names ${name({ phase: entry.phase ?? null, step: entry.step ?? null })} but has no Status: line`,
        fix: "Add the Status: line (SPEC answered, BUILD ..., REVIEW ...).",
        prompt: `Use session-executor on session ${s}: ${stepFile} has no Status: line for ${name({ phase: entry.phase ?? null, step: entry.step ?? null })}. Add it from where the step stands.`,
      });
    } else if (!/^(SPEC|BUILD|REVIEW|CLOSE)\b/i.test(entry.status)) {
      out.push({
        kind: "design-status-unknown", severity: "warn", file: stepFile, line: entry.line, owner: "session-executor",
        message: `Status "${entry.status}" does not start with SPEC, BUILD, REVIEW or CLOSE`,
        fix: "Rewrite the Status line in the standard form.",
        prompt: `Use session-executor on session ${s}: the ${stepFile} Status "${entry.status}" is not in the standard form. Rewrite it (for example "BUILD, hole not yet filled").`,
      });
    }
  }
  // Requirements coverage.
  const citing = input.requirements === undefined ? citingSteps([plan, done]) : [];
  if (citing.length) {
    out.push({
      kind: "covers-no-requirements", severity: "warn", file: "Plan.md", line: citing[0].line, owner: "session-plan",
      message: `${citing.length} step${citing.length === 1 ? " cites" : "s cite"} covers: ids but the session has no Requirements.md`,
      fix: "Write Requirements.md, or drop the covers: ids.",
      prompt: `Use session-plan on session ${s}: steps cite covers: ids (first at Plan.md:${citing[0].line}) but there is no Requirements.md. Ask me whether to write Requirements.md or drop the ids.`,
    });
  }
  if (input.requirements !== undefined) {
    const req = parseRequirements(input.requirements);
    const cov = coverage(req, [{ file: "Plan.md", plan }, { file: "PlanDone.md", plan: done }]);
    const lineOf = new Map<string, number>();
    for (const r of req.requirements) {
      lineOf.set(r.id, r.line);
      for (const c of r.criteria) lineOf.set(c.id, c.line);
    }
    for (const id of cov.uncovered) {
      out.push({
        kind: "uncovered", severity: "warn", file: "Requirements.md", line: lineOf.get(id) ?? 0, owner: "session-plan",
        message: `${id} has no step that covers it`,
        fix: "Add `covers:` to a step, plan a new step, or mark the criterion (dropped: why).",
        prompt: `Use session-plan on session ${s}: ${id} in Requirements.md has no covering step. Propose a step to cover it, or ask me whether to drop it.`,
      });
    }
    for (const u of cov.unknown) {
      out.push({
        kind: "unknown-id", severity: "error", file: u.file, line: u.line, owner: "session-plan",
        message: `${name(u)} cites ${u.id}, which Requirements.md does not define`,
        fix: "Fix the id in the step's covers: list.",
        prompt: `Use session-plan on session ${s}: ${name(u)} (${u.file}:${u.line}) cites ${u.id}, which is not in Requirements.md. Ask me for the right id and fix the covers: list.`,
      });
    }
  }

  return out.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);
}

export function countIssues(issues: AlignIssue[]): AlignCounts {
  const c: AlignCounts = { error: 0, warn: 0, info: 0 };
  for (const x of issues) c[x.severity]++;
  return c;
}
