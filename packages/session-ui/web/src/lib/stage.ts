import type { Mode, Step } from "@shared/plan";
import { stageFromStatus, STAGES, type Stage } from "@shared/design";

export { STAGES, type Stage };

/** Stages a step type skips: quick and spike have no SPEC and no REVIEW. */
export function skipped(type?: Step["type"]): Set<Stage> {
  return new Set(type === "quick" || type === "spike" ? ["SPEC", "REVIEW"] : []);
}

/** The stage of a step, read from Implementation.md's Status line when it names the step. */
export function stageOf(step?: Step): { stage: Stage | null; detail: string } {
  return stageFromStatus(step?.design?.status, step?.marker, step?.type);
}

export const MARKER_LABEL: Record<Step["marker"], string> = { todo: "To do", focus: "In focus", done: "Done", dropped: "Dropped" };

/** "2.3" for Phase 2 / Step 3; "S3" with no phase. */
export function stepNo(s: { phase: number | null | undefined; step: string | null | undefined }): string {
  if (!s.step) return "";
  return s.phase !== null && s.phase !== undefined ? `${s.phase}.${s.step}` : `S${s.step}`;
}

/** "Phase 2 / Step 3". */
export function stepName(s: { phase: number | null | undefined; step: string | null | undefined }): string {
  if (!s.step) return "step";
  return s.phase !== null && s.phase !== undefined ? `Phase ${s.phase} / Step ${s.step}` : `Step ${s.step}`;
}

/** What "Start task" copies: the words that start this step: session-design for a build step, session-executor for quick and spike. */
export function startPhrase(s: Step): string {
  const verb = s.type === "quick" ? "do quick step" : s.type === "spike" ? "spike" : "design";
  return `${verb} ${stepName(s)}`;
}

/** True when the mode runs the step and the human has nothing to do: show the mode, not a "Nothing" move. */
export function agentRuns(mode: Mode | string, stage: string): boolean {
  return mode === "loop" || (mode === "batch" && stage !== "REVIEW" && stage !== "SPEC");
}

/** One sentence for the human: what to do now, from the stage, step type, mode and open pair items. */
export function yourMove(o: { stage: string; type: string; mode: Mode | string; openPairItems?: number; specWritten?: boolean; required?: string[] }): string {
  const { stage, type, mode } = o;
  if (mode === "loop" || mode === "batch") {
    if (mode === "batch" && stage === "SPEC" && o.required?.includes("go")) return "Read the phase's decision page (design/decisions.md), then say go.";
    if (mode === "batch" && stage === "REVIEW") return "Review the step: the report in Implementation.md and the guide, then say approved.";
    return `Nothing: ${mode} mode runs this step.`;
  }
  if (stage === "SPEC") return o.specWritten ? "Read the design in Implementation.md, then say go." : "Answer the questions that touch more than one task, then say go.";
  if (stage === "DEBUG") return "Read the evidence and name the cause.";
  if (stage === "REVIEW") return "Read the batch summary in chat, then say commit.";
  if (stage === "CLOSE") return "Nothing: the agent closes the step.";
  if (stage === "BUILD") {
    if (type === "quick" || type === "spike") return "Wait for the agent; it says done when finished.";
    const design = mode === "pair" ? o.required?.map((r) => /^task_design \((.+?),/.exec(r)?.[1]).find(Boolean) : undefined;
    if (design) return `Design ${design}: read the guide, then answer the four questions in chat.`;
    return mode === "pair" && (o.openPairItems ?? 0) > 0 ? "Say your next move." : "Wait for the agent to finish the build.";
  }
  return "Nothing yet: the agent is between stages.";
}

type LiveRules = { required_now?: string[]; valid_next_events?: string[] } | null | undefined;

/**
 * The stage to show for the step in focus: the agent's last report when it names that step (it moves
 * with the work), else the workflow's stage from Implementation.md's Status line (it moves only at a few points).
 */
export function liveStage(
  turn: { step: string | null; stage: string | null; rules: LiveRules } | null | undefined,
  stepId: string | null,
  wf: { state?: { stage: string } | null; rules?: LiveRules } | null | undefined,
): { stage: string; rules: LiveRules } {
  const ours = !!turn?.step && !!stepId && turn.step.toUpperCase() === stepId.toUpperCase() && !!turn.stage && turn.stage !== "PLAN";
  return ours ? { stage: turn!.stage!, rules: turn!.rules } : { stage: wf?.state?.stage ?? "", rules: wf?.rules };
}

const EVENT_WORDS: Record<string, string> = { go: "go", approved: "approved", move_done: "move", undo: "undo", batch_ready: "show the batch", commit: "commit", cause_found: "cause found", done: "done", timebox_up: "timebox up" };

/** What the user can say now: the agent's own options, else the words for the events the rules allow. */
export function nextOptions(next: string[], events: string[]): string[] {
  return next.length ? next : events.map((e) => EVENT_WORDS[e]).filter((w): w is string => !!w);
}
