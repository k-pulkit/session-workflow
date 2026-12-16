import clsx from "clsx";
import { Link } from "react-router-dom";
import { allSteps, type Step } from "@shared/plan";
import { sessionPath } from "@/lib/api";
import { useCoverage, usePlan } from "@/lib/queries";
import { MARKER_LABEL } from "@/lib/stage";
import { Progress } from "./ui";

const DOT: Record<Step["marker"], string> = { done: "bg-good", focus: "bg-accent", todo: "bg-line-strong", dropped: "bg-m-dropped" };
const count = (steps: Step[], m: Step["marker"]) => steps.filter((s) => s.marker === m).length;

/** The plan at a glance, over Plan.md: steps done, each state's count, the open phases, the criteria covered. Dropped steps are not in the total. */
export function PlanSummary({ session, onPhase }: { session: string; onPhase?: (line: number) => void }) {
  const plan = usePlan(session).data;
  const cov = useCoverage(session).data;
  if (!plan) return null;
  const steps = [...allSteps(plan.plan), ...allSteps(plan.done)];
  const dropped = count(steps, "dropped");
  const total = steps.length - dropped;
  if (!total) return null;
  const done = count(steps, "done");
  const focus = count(steps, "focus");
  const phases = plan.plan.phases.filter((p) => p.number !== null && p.steps.length);
  const pct = (n: number) => ({ width: `${(100 * n) / total}%` });
  return (
    <section className="card px-6 py-4" aria-label="Plan progress" data-plan-summary>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-body">
        <span className="text-[14px] text-muted"><b className="mr-1 text-title font-semibold text-ink">{done}</b>of {total} steps done</span>
        {(["focus", "todo", "dropped"] as const).filter((m) => count(steps, m) > 0).map((m) => (
          <span key={m} className="flex items-center gap-1.5 text-muted"><span aria-hidden className={clsx("h-2 w-2 rounded-full", DOT[m])} />{MARKER_LABEL[m]} <b className="font-semibold text-ink">{count(steps, m)}</b></span>
        ))}
        {cov?.hasRequirements && cov.total > 0 && (
          <Link to={sessionPath(session, "requirements")} className={clsx("ml-auto hover:underline", cov.uncovered.length ? "text-warn" : "text-good")} title={cov.uncovered.length ? `Not covered: ${cov.uncovered.join(", ")}` : "Every criterion has a step"}>
            {cov.total - cov.uncovered.length} of {cov.total} criteria covered
          </Link>
        )}
      </div>
      <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
        <span className="bg-good" style={pct(done)} /><span className="bg-accent" style={pct(focus)} />
      </div>
      {phases.length > 1 && (
        <div className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {phases.map((p) => {
            const live = p.steps.filter((s) => s.marker !== "dropped");
            return (
              <button key={p.line} className="block w-full text-left" onClick={() => onPhase?.(p.line)} title={`Go to phase ${p.number}: ${p.title}`}>
                <span className="flex gap-2 text-body"><span className="min-w-0 flex-1 truncate"><span className="text-muted">Phase {p.number}</span> {p.title}</span><span className="tabular-nums text-muted">{count(live, "done")}/{live.length}</span></span>
                <Progress className="mt-1 !h-1" done={count(live, "done")} total={live.length} />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
