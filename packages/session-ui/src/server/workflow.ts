import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageFromStatus } from "../shared/design.js";
import { allSteps, type Mode, type Step } from "../shared/plan.js";
import { isFile } from "./paths.js";
import { planModels } from "./session.js";

/** workflow_next.py's output fields (see its docstring). */
export interface RulesOut {
  ok: boolean;
  stage: string;
  required_now: string[];
  message: string;
  valid_next_events: string[];
  error?: string;
}

/** The state the server read from Plan.md and Implementation.md's Status line. */
export interface WorkflowState {
  type: "build" | "quick" | "spike";
  stage: string;
  mode: Mode;
  open_pair_items: number;
  design_next?: string;
  /** build/SPEC: Implementation.md already holds the step's `### Code` section (the approved design). */
  spec_written?: boolean;
  /** batch, loop at SPEC: design/decisions.md has no section for the phase yet. */
  decisions_missing?: boolean;
  /** batch at SPEC: a build step of the phase is done, so the phase had its go. */
  phase_started?: boolean;
  /** The step's open tasks, the one in progress first. */
  open_tasks?: string[];
}

export interface WorkflowRes {
  mode: Mode;
  /** The step in focus; null when no step is in focus. */
  focus: { phase: number | null; step: string | null; type?: string; title: string; status?: string } | null;
  /** The next `[ ]` step, for "Pick a step" when nothing is in focus. */
  next: { phase: number | null; step: string | null; type?: string; title: string } | null;
  state: WorkflowState | null;
  /** workflow_next.py's answer; null when the script or python3 is missing, or the stage needs no call. */
  rules: RulesOut | null;
  /** Why `rules` is null, in words for the strip. */
  note?: string;
}

/**
 * Where workflow_next.py lives: the repo's tools/agent-turn/ above this package (found by walking up
 * from this module), else the installed copy under ~/.claude/tools/agent-turn/. "" when neither exists.
 */
export function findWorkflowScript(): string {
  let d = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const p = join(d, "tools", "agent-turn", "workflow_next.py");
    if (isFile(p)) return p;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  const home = join(homedir(), ".claude", "tools", "agent-turn", "workflow_next.py");
  return isFile(home) ? home : "";
}

/** design/decisions.md has a `## Phase N` section with text (workflow_next.py _decisions_missing). */
function hasDecisions(dir: string, phase: number | null): boolean {
  let text: string;
  try {
    text = readFileSync(join(dir, "design", "decisions.md"), "utf8");
  } catch {
    return false;
  }
  const at = text.split(/^(?=##\s)/m).find((s) => new RegExp(`^##\\s+Phase\\s+${phase}\\b`, "i").test(s));
  return !!at && at.split("\n").slice(1).join("\n").trim() !== "";
}

const brief = (s: Step) => ({ phase: s.phase, step: s.step, type: s.type, title: s.title || s.text });

/** The workflow strip's data: step and stage from the session files, the rest from workflow_next.py. */
export function workflowFor(dir: string, script = findWorkflowScript()): WorkflowRes {
  const { plan } = planModels(dir);
  const f = plan.focus;
  const nextStep = allSteps(plan).find((s) => s.marker === "todo");
  const out: WorkflowRes = { mode: plan.mode, focus: null, next: nextStep ? brief(nextStep) : null, state: null, rules: null };
  if (!f) return out;
  out.focus = { ...brief(f), status: f.design?.status };
  const type = f.type === "quick" || f.type === "spike" ? f.type : "build";
  const { stage } = stageFromStatus(f.design?.status, f.marker, f.type);
  const st = /^DEBUG\b/i.test(f.design?.status ?? "") ? "DEBUG" : stage && stage !== "PLAN" ? stage : type === "build" ? "SPEC" : "BUILD";
  out.state = { type, stage: st, mode: plan.mode, open_pair_items: f.design?.openPairItems ?? 0, ...(st === "BUILD" && f.design?.designNext ? { design_next: f.design.designNext } : {}), ...(st === "SPEC" && type === "build" && f.design?.hasCode ? { spec_written: true } : {}) };
  if (st === "SPEC" && plan.mode !== "pair" && type === "build") {
    if (!hasDecisions(dir, f.phase)) out.state.decisions_missing = true;
    if (plan.phases.some((p) => p.steps.includes(f) && p.steps.some((s) => s !== f && s.marker === "done" && (s.type === "build" || s.type === "build+hole")))) out.state.phase_started = true;
  }
  const open = [...f.tasks.filter((t) => t.marker === "focus"), ...f.tasks.filter((t) => t.marker === "todo")].map((t) => t.id);
  if (open.length) out.state.open_tasks = open;
  // CLOSE has nothing to ask with no event: the rules would answer "already_closed".
  if (st === "CLOSE") return { ...out, note: "Close the step: journal line, step [x], Implementation.md archived." };
  if (!script) return { ...out, note: "rules not available (workflow_next.py not found)" };
  const r = spawnSync("python3", [script, JSON.stringify(out.state)], { encoding: "utf8", timeout: 5000 });
  try {
    out.rules = JSON.parse(r.stdout) as RulesOut;
  } catch {
    out.note = `rules not available (${r.error ? "python3 not found" : (r.stderr || "no output").trim().split("\n").pop()})`;
  }
  return out;
}
