import clsx from "clsx";
import { StickyNote } from "lucide-react";
import type { Step } from "@shared/plan";
import { splitTitle, stepId } from "@/lib/selectedStep";
import { Inline } from "./Markdown";
import { STEP_COLS, TaskList, taskCount } from "./Tasks";

const DOT_TONE: Record<Step["marker"], string> = { focus: "bg-accent ring-2 ring-accent/25", done: "bg-good", dropped: "bg-m-dropped", todo: "border border-muted/60" };

/** A step in a list (the plan beside Now, the right pane): marker dot, step number, title, then tasks done and cards. The step shown holds its tasks in the same block. */
export function StepRow({ s, on, onPick, cards = 0 }: { s: Step; on: boolean; onPick: (id: string) => void; cards?: number }) {
  const title = splitTitle(s.title).head;
  const past = s.marker === "done" || s.marker === "dropped";
  const tasks = past ? "" : taskCount(s);
  return (
    <li className={clsx("rounded-md", on && "my-1.5 bg-sel pb-1")}>
      <button className={clsx(STEP_COLS, "w-full rounded-md px-2 py-1.5 text-left text-body leading-snug transition-colors", !on && "hover:bg-raised/60")}
        aria-current={on ? "step" : undefined} onClick={() => onPick(stepId(s))} data-step={stepId(s)} title={s.type ? `${s.type}: ${s.title}` : s.title}>
        <span aria-hidden className={clsx("mt-[5px] h-2 w-2 justify-self-center rounded-full", DOT_TONE[s.marker])} data-marker={s.marker} />
        <span className="tabular-nums text-muted">{s.step ?? "·"}</span>
        <span className="flex min-w-0 items-start gap-2">
          <span className={clsx("min-w-0 flex-1 break-words", !on && (past ? "line-clamp-1" : "line-clamp-2"), on ? "font-semibold text-ink" : past ? "text-muted" : "text-ink", s.marker === "dropped" && "line-through")}><Inline>{title}</Inline></span>
          {tasks && <span className="shrink-0 text-small leading-[inherit] tabular-nums text-muted" title={`${tasks} tasks done`} data-task-count>{tasks}</span>}
          {cards > 0 && <span className="flex shrink-0 items-center gap-0.5 text-small leading-[inherit] tabular-nums text-muted" title={`${cards} cards`}><StickyNote className="h-3 w-3" aria-hidden />{cards}</span>}
        </span>
      </button>
      {on && s.tasks.length > 0 && <TaskList step={s} className="mx-2 border-t border-ink/10 pt-1 text-control leading-normal" />}
    </li>
  );
}
