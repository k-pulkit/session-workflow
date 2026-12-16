import clsx from "clsx";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { allSteps, type Phase, type Step, phaseProgress } from "@shared/plan";
import type { PlanRes } from "@/lib/api";
import { sameStep, splitTitle, stepId } from "@/lib/selectedStep";
import { Inline } from "./Markdown";
import { useCards } from "./Cards";
import { TaskList, taskCount } from "./Tasks";

const DOT_TONE: Record<Step["marker"], string> = { focus: "bg-accent ring-2 ring-accent/25", done: "bg-good", dropped: "bg-m-dropped", todo: "border border-muted/60" };

/** One row: marker dot, step number, the whole title, the card count. */
function Row({ s, on, onPick, cards }: { s: Step; on: boolean; onPick: (id: string) => void; cards: number }) {
  const title = splitTitle(s.title).head;
  const past = s.marker === "done" || s.marker === "dropped";
  return (
    <li>
      <button className={clsx("flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-body leading-snug transition-colors", on ? "bg-sel" : "hover:bg-raised/60")}
        aria-current={on ? "step" : undefined} onClick={() => onPick(stepId(s))} data-step={stepId(s)} title={s.type ? `${s.type}: ${s.title}` : s.title}>
        <span aria-hidden className={clsx("mt-[5px] h-2 w-2 shrink-0 rounded-full", DOT_TONE[s.marker])} data-marker={s.marker} />
        <span className="w-5 shrink-0 tabular-nums text-muted">{s.step ?? "·"}</span>
        <span className={clsx("line-clamp-2 min-w-0 flex-1 break-words", on ? "font-semibold text-ink" : past ? "text-muted" : "text-ink", s.marker === "dropped" && "line-through")}><Inline>{title}</Inline></span>
        {taskCount(s) && !past && <span className="shrink-0 text-small tabular-nums text-muted" title={`${taskCount(s)} tasks done`} data-task-count>{taskCount(s)}</span>}
        {cards > 0 && <span className="shrink-0 text-small tabular-nums text-muted" title={`${cards} cards`}>{cards}</span>}
      </button>
      {on && <TaskList step={s} className="pb-2 pl-[30px] pr-2.5 pt-1 text-control leading-snug" />}
    </li>
  );
}

function PhaseBlock({ p, selected, onPick, counts }: { p: Phase; selected: string; onPick: (id: string) => void; counts: Map<string, number> }) {
  const { done, total } = phaseProgress(p);
  return (
    <div>
      <div className="flex items-baseline gap-2 px-2.5 pb-1 pt-3 text-body">
        <h2 className="min-w-0 flex-1 font-semibold leading-snug">{p.title}</h2>
        <span className="shrink-0 tabular-nums text-muted" title={p.number !== null ? `Phase ${p.number}` : undefined} data-phase-count>{done}/{total}</span>
      </div>
      <ul className="space-y-px">{p.steps.map((s) => <Row key={s.line} s={s} on={sameStep(selected, stepId(s))} onPick={onPick} cards={counts.get(stepId(s).toUpperCase()) ?? 0} />)}</ul>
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
