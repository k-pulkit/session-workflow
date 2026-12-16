/** Ready-to-paste Claude Code prompts the dashboard offers on empty states. */

/**
 * The prompt that asks session-plan for a Requirements.md. With steps in
 * Plan.md or PlanDone.md it derives the requirements from them and proposes
 * `covers:` lines; without any it starts from the session's goal.
 */
export function requirementsPrompt(session: string, steps: number): string {
  const source = steps > 0
    ? `Derive them from the session's Plan.md and PlanDone.md (${steps} steps): what each phase and step must make true for a user or another system, not how it is built.`
    : `The session has no plan steps yet: ask me 2-3 questions about the goal, the users and the scope first, then draft from my answers.`
  return [
    `Use session-plan to write requirements for session ${session}.`,
    source,
    `Draft them in drafts/Requirements.draft.md (not Requirements.md yet), following session-plan's Requirements.md format:`,
    `- Numbered requirements (R1, R2, ...), each with a short title and a one-line user story ("As a <who>, I want <what>, so that <why>").`,
    `- Under each, acceptance criteria in EARS form ("WHEN <condition> THE SYSTEM SHALL <behaviour>"), ids R1.1, R1.2, ...`,
    `- One observable behaviour per criterion, in plain words a reviewer can read without the code. Include the error and edge cases (empty input, missing config, a failed call, a retry), not only the happy path.`,
    `- No implementation detail (no file, class or function names) unless it is part of the contract.`,
    steps > 0
      ? `Then run the analyze pass: add [DECIDE] markers for vague terms, conflicts, untestable criteria and missing cases, and propose a covers: line for each Plan.md step, with [ASSUME] markers where the mapping is a guess.`
      : `Then run the analyze pass: add [DECIDE] markers for vague terms, conflicts, untestable criteria and missing cases.`,
    `Open the draft with code and stop: I will answer the markers before anything is written to Requirements.md or Plan.md.`,
  ].join('\n')
}

/** What the slim prompt says about the plan, from the Alignment issues and the plan size. */
export interface SlimFacts {
  /** step-size issues. */
  bigSteps: number;
  /** True when the header is over the limit. */
  bigHeader: boolean;
  /** Titles of `##` sections that are not Contents or a phase. */
  sections: string[];
  /** Words in steps and words that are not plan, when known. */
  stepWords?: number;
  otherWords?: number;
}

/**
 * The prompt that asks session-plan's "slim the plan" mode for a reviewed draft: step detail to
 * design/<topic>.md, rules and notes to Session.md, dated decisions to Journal decision lines.
 */
export function slimPlanPrompt(session: string, f: SlimFacts): string {
  const found: string[] = [];
  if (f.bigSteps) found.push(`${f.bigSteps} step${f.bigSteps === 1 ? "" : "s"} over 80 words`);
  if (f.bigHeader) found.push("a header over 150 words");
  if (f.sections.length) found.push(`sections that are not plan (${f.sections.map((x) => `"${x}"`).join(", ")})`);
  const size = f.stepWords !== undefined && f.otherWords !== undefined ? ` Plan.md now has ${f.stepWords} words in steps and ${f.otherWords} words that are not plan.` : "";
  return [
    `Use session-plan's "slim the plan" mode on session ${session}.`,
    `The Alignment check found ${found.length ? found.join(", ") : "plan-shape issues"}.${size}`,
    `Draft the result in drafts/Plan.slim.draft.md (do not change Plan.md yet):`,
    `- Each step becomes one short line (about 60 words at most): what and why, its type, covers: ids, and a design: link to the section that holds its detail.`,
    `- Step detail (how it works, data shapes, scripts, edge cases) moves to design/<topic>.md, one file per topic, written as how the feature works now.`,
    `- Rules for how the session runs, notes, open questions and later-phase ideas move to Session.md.`,
    `- Dated decisions and history move to Journal.md as decision lines ("- [YYYY-MM-DD HH:MM] decision: (who) what was decided"); list them in the draft, do not append them yet.`,
    `- The header keeps only the goal, the repos and branches, and the mode.`,
    `- Keep every step's marker, number, type and covers: ids exactly as they are; drop no information, only move it.`,
    `Mark choices with [DECIDE], guesses with [ASSUME] and facts to check with [VERIFY]. Open the draft with code and stop: I will review it before anything is written.`,
  ].join("\n");
}

/** SlimFacts from one session's Alignment issues (kind + message) and its plan size. */
export function slimFactsFrom(issues: { kind: string; message: string }[], size?: { stepWords: number; otherWords: number }): SlimFacts {
  return {
    bigSteps: issues.filter((x) => x.kind === "step-size").length,
    bigHeader: issues.some((x) => x.kind === "header-size"),
    sections: issues.filter((x) => x.kind === "plan-section").map((x) => /section "([^"]*)"/.exec(x.message)?.[1] ?? "").filter(Boolean),
    ...(size ? { stepWords: size.stepWords, otherWords: size.otherWords } : {}),
  };
}

/**
 * The prompt that asks session-flow's align mode for one reviewed run over an old or messy session:
 * rename the step-design pair, markers and types, slim the plan, tidy, then a strict re-check. Each
 * hand-off says what it will change, from the Alignment issues (kinds only).
 */
export function alignSessionPrompt(session: string, issues: { kind: string }[]): string {
  const has = (...k: string[]) => issues.some((x) => k.includes(x.kind));
  const count = (k: string) => issues.filter((x) => x.kind === k).length;
  const rename = has("step-file-old-name", "step-file-both")
    ? `Rename the step-design pair Design.md/DesignDone.md to Implementation.md/ImplementationDone.md: plain moves inside the session folder, content unchanged${has("step-file-both") ? " (both pairs exist: say how the old pair merges)" : ""}; then fix this session's link lines in .claude/CLAUDE.md.`
    : "Rename the step-design pair: nothing to rename (the session already uses Implementation.md).";
  const marks = ["plan-marker", "untyped-step", "old-type", "focus-count", "task-number", "task-focus", "task-open", "task-missing", "task-who", "phase-finished", "phase-duplicate"].map((k) => [k, count(k)] as const).filter(([, n]) => n);
  const shape = ["step-size", "task-size", "header-size", "plan-section", "design-link"].map((k) => [k, count(k)] as const).filter(([, n]) => n);
  const list = (xs: (readonly [string, number])[]) => xs.map(([k, n]) => `${n} ${k}`).join(", ");
  return [
    `/session-flow align session ${session}.`,
    `Write drafts/Align.draft.md (change no session file yet) that lists the hand-offs below in this order, each with exactly what it will change:`,
    `1. ${rename}`,
    `2. Fix markers and types (session-plan): ${marks.length ? list(marks) : "none found; say so"}.`,
    `3. Slim the plan (session-plan's "slim the plan" draft): ${shape.length ? list(shape) : "no shape issues found; say so"}; fold loose design documents into design/ and Session.md${has("session-md-missing") ? ", and write the missing Session.md" : ""}.`,
    `4. Tidy the folder (session-flow tidy mode): archive-only moves after a zip snapshot.`,
    `5. Re-check: session-ui check --drift --strict on the session should come back clean.`,
    `Mark choices with [DECIDE] and guesses with [ASSUME]. Open the draft with code and stop: I will review it before any hand-off runs.`,
  ].join("\n");
}
