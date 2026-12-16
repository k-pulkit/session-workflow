// Generated from packages/session-ui/src/shared/plan.ts by `npm run build:mod`. Do not edit.
// plan.ts sha256: 98aeb46995e4692f1ed6f0ad871c7dfea9996e7fa168f352d86581d9036120d8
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
export declare const MODES: readonly Mode[];
/** The old `**Pace:**` values, read when there is no Mode line: full and light pair, loop stays loop. */
export declare const PACE_TO_MODE: Readonly<Record<string, Mode>>;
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
    outcome?: {
        date: string;
        text: string;
    };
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
    counts: Record<Marker, number> & {
        total: number;
    };
}
/** The text with every `covers: R1.1, R2.3` list cut out (for word counts). */
export declare function stripCovers(s: string): string;
/** Matches the whole `design: ...` piece (for display code that hides it). */
export declare const DESIGN_LINK_TEXT: RegExp;
/** The first `design:` link in a step's text. */
export declare function designLinkIn(s: string): DesignLink | undefined;
/**
 * Splits one step's text (checkbox removed) into its parts. Order in real files:
 * `Step 2a (repo) [type]: title — why x: reason. Outcome 2026-01-01: text`, any part optional.
 */
export declare function parseStepText(raw: string): Pick<Step, "step" | "repo" | "type" | "typeRaw" | "title" | "reason" | "outcome" | "covers" | "designLink">;
/** `## Phase 2 / Step 4 [build+hole] — title` and its `Status:` line, from Implementation.md. */
export declare function parseDesign(text: string): DesignInfo | undefined;
/**
 * True when the lines (one entry's body) hold a `### Code` heading before the next `##` entry
 * heading. Fenced code blocks are skipped, since a snippet may hold a `#` line.
 */
export declare function hasCodeSection(lines: string[]): boolean;
/**
 * Checklist items from one entry's body lines (after its heading): each bullet of the
 * `### Code` section whose first backticked text is a path is a file item (deduped by
 * path); a `Tests:` or `Test cases:` line is the one tests item, and the bullets under
 * it are its cases. Fenced blocks are skipped; the section ends at the next heading.
 */
export declare function codeItems(lines: string[]): CodeItem[];
/**
 * How many bullets of one entry's `### Code` section are marked `pair` and not done: the
 * `open_pair_items` that workflow_next.py takes at BUILD. Fenced blocks are skipped; the section
 * ends at the next heading.
 */
export declare function openPairItems(lines: string[]): number;
/** The first open pair item's task ("2b.3", "the step" without one) when its mark says "to design". */
export declare function designNext(lines: string[]): string | undefined;
/** A `Status:` past the SPEC questions: "SPEC answered", or any BUILD, DEBUG or REVIEW status. */
export declare function pastSpec(status: string | undefined): boolean;
/**
 * True when a build step's Implementation.md entry is past SPEC but has no `### Code` section
 * (workflow_next.py's `code_plan`, required before "go"). quick and spike steps have no SPEC.
 */
export declare function missingCodeSection(type: StepType | undefined, status: string | undefined, hasCode: boolean | undefined): boolean;
/** Parses Plan.md (or PlanDone.md) text, joining Implementation.md's step record when given. */
export declare function parsePlan(planText: string, designText?: string): PlanModel;
/** Task progress of a step: done of the tasks still counted, and the one in progress (else the next open one). */
export declare function taskProgress(s: Pick<Step, "tasks">): {
    done: number;
    total: number;
    now?: Task;
};
export declare function allSteps(m: PlanModel): Step[];
/** Phase progress: done of the steps still counted (dropped steps are left out). */
export declare function phaseProgress(p: Phase): {
    done: number;
    total: number;
};
/**
 * Days since the last paired step after which it is reported as "due". The one place this number
 * lives: skills name it as "the due mark".
 */
export declare const PAIR_DUE_DAYS = 14;
export interface PairedStep {
    session: string;
    /** The journal stamp, `YYYY-MM-DD HH:MM` (or `YYYY-MM-DD` on a date-only line). */
    stamp: string;
    /** 1-based line in that session's Journal.md. */
    line: number;
    /** Whole days from the stamp's date to today. */
    days: number;
}
/**
 * The newest `code` journal line, over every given session, that records a paired step
 * (`paired (N moves)` with N >= 1, or an old "hole owned" line). `today` is YYYY-MM-DD
 * (default: the local date). Null when no journal has one.
 */
export declare function lastPairedStep(journals: {
    session: string;
    text: string;
}[], today?: string): PairedStep | null;
/** True when the last paired step is older than PAIR_DUE_DAYS, or there is none. */
export declare function pairDue(h: PairedStep | null): boolean;
/** One line, only meant for a session in mode `pair`: "Last paired step: 13 days ago (orders-app, 2026-11-18)", plus "due" past PAIR_DUE_DAYS. */
export declare function pairedStepLine(h: PairedStep | null, withWhere?: boolean): string;
/** @deprecated Use PAIR_DUE_DAYS. */
export declare const HOLE_DUE_DAYS = 14;
/** @deprecated Use PairedStep. */
export type OwnedHole = PairedStep;
/** @deprecated Use lastPairedStep. */
export declare const lastOwnedHole: typeof lastPairedStep;
/** @deprecated Use pairDue. */
export declare const holeDue: typeof pairDue;
/** @deprecated Use pairedStepLine. */
export declare const ownedHoleLine: typeof pairedStepLine;
