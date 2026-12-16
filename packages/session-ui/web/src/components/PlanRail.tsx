import clsx from "clsx";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { allSteps, type Phase, phaseProgress } from "@shared/plan";
import type { PlanRes } from "@/lib/api";
import { sameStep, stepId } from "@/lib/selectedStep";
import { useCards } from "./Cards";
import { StepRow } from "./StepRow";

function PhaseBlock({ p, selected, onPick, counts }: { p: Phase; selected: string; onPick: (id: string) => void; counts: Map<string, number> }) {
  const { done, total } = phaseProgress(p);
  return (
    <div>
      <div className="flex items-baseline gap-2 px-2 pb-1.5 pt-4 text-body">
        <h2 className="min-w-0 flex-1 font-semibold leading-snug">{p.title}</h2>
        <span className="shrink-0 tabular-nums text-muted" title={p.number !== null ? `Phase ${p.number}` : undefined} data-phase-count>{done}/{total}</span>
      </div>
      <ul className="space-y-px">{p.steps.map((s) => <StepRow key={s.line} s={s} on={sameStep(selected, stepId(s))} onPick={onPick} cards={counts.get(stepId(s).toUpperCase()) ?? 0} />)}</ul>
    </div>
  );
}

/** The plan beside the step: open phases, then the finished ones folded (opened when the selected step is there). */
export function PlanRail({ plan, selected, onPick, session }: { plan: PlanRes; selected: string; onPick: (id: string) => void; session?: string }) {
  const counts = new Map<string, number>();
  for (const c of useCards(session ?? "").data ?? []) counts.set(c.step.toUpperCase(), (counts.get(c.step.toUpperCase()) ?? 0) + 1);
  const done = allSteps(plan.done);
  const [open, setOpen] = useState<boolean | null>(null);
  const showDone = open ?? done.some((s) => sameStep(selected, stepId(s)));
  // The card scrolls on its own when the plan is long: bring the selected step into its view, not the page's.
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = box.current;
    const on = nav?.querySelector<HTMLElement>("[aria-current=step]");
    if (nav && on && nav.scrollHeight > nav.clientHeight) nav.scrollTop += on.getBoundingClientRect().top - nav.getBoundingClientRect().top - nav.clientHeight / 3;
  }, [selected]);
  return (
    <nav ref={box} className="card now-plan" aria-label="Plan" data-plan-rail>
      {plan.plan.phases.map((p) => <PhaseBlock key={p.line} p={p} selected={selected} onPick={onPick} counts={counts} />)}
      {done.length > 0 && (
        <div className={clsx("pt-1", plan.plan.phases.length > 0 && "mt-2 border-t border-line")}>
          <button className="row-hover flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-body text-muted" aria-expanded={showDone} onClick={() => setOpen(!showDone)}>
            {showDone ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            Done ({done.length} steps)
          </button>
          {showDone && [...plan.done.phases].reverse().map((p) => <PhaseBlock key={p.line} p={p} selected={selected} onPick={onPick} counts={counts} />)}
        </div>
      )}
    </nav>
  );
}
