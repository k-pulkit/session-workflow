import clsx from "clsx";
import { useState } from "react";
import { type Step, taskProgress } from "@shared/plan";
import { Inline } from "./Markdown";

const MARK: Record<Step["marker"], string> = { done: "✓", focus: "●", dropped: "–", todo: "○" };
const WORD: Record<Step["marker"], string> = { done: "done", focus: "in progress", dropped: "dropped", todo: "to do" };

/** Marker, number, text: the plan rail's steps use the same columns, so their text lines up with the tasks'. */
export const STEP_COLS = "grid grid-cols-[0.75rem_2.4rem_minmax(0,1fr)] gap-x-1.5";

/** Who writes the task in mode pair. "pair" stands out: those wait for the user's moves. */
function Who({ who }: { who: "pair" | "agent" }) {
  return (
    <span data-who={who} title={who === "pair" ? "You say each move" : "The agent builds it"}
      className={clsx("mr-1.5 inline-block rounded px-1 text-label font-semibold leading-[1.5]", who === "pair" ? "bg-accent/15 text-accent" : "bg-ink/5 text-muted")}>{who}</span>
  );
}

function Task({ t }: { t: Step["tasks"][number] }) {
  const [open, setOpen] = useState(false);
  const whole = open || t.marker === "focus";
  return (
    <li data-task={t.id} data-marker={t.marker}>
      <button type="button" className={clsx(STEP_COLS, "w-full rounded py-1 text-left hover:bg-ink/5")} title={whole ? undefined : t.text} aria-expanded={whole} onClick={() => setOpen(!open)}>
        <span role="img" aria-label={WORD[t.marker]} className={clsx("text-center", t.marker === "focus" ? "text-accent" : t.marker === "done" ? "text-good" : "text-muted")}>{MARK[t.marker]}</span>
        <span className="tabular-nums text-muted">{t.id}</span>
        <span className={clsx("min-w-0 break-words", !whole && "line-clamp-2", t.marker === "focus" ? "font-medium text-ink" : t.marker === "todo" ? "text-ink" : "text-muted", t.marker === "dropped" && "line-through")}>{t.who && <Who who={t.who} />}<Inline>{t.text}</Inline></span>
      </button>
    </li>
  );
}

/** A step's numbered tasks: two lines each, the whole text on a click and for the one in progress. Nothing when the step has none. */
export function TaskList({ step, className }: { step: Pick<Step, "tasks">; className?: string }) {
  if (!step.tasks.length) return null;
  return (
    <ul className={className} aria-label="Tasks" data-tasks>
      {step.tasks.map((t) => <Task key={t.line} t={t} />)}
    </ul>
  );
}

/** "2/4": tasks done of the live ones; "" when the step has none. */
export function taskCount(step: Pick<Step, "tasks">): string {
  const { done, total } = taskProgress(step);
  return total ? `${done}/${total}` : "";
}
