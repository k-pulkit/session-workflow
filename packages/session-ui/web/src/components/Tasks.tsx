import clsx from "clsx";
import { type Step, taskProgress } from "@shared/plan";
import { Inline } from "./Markdown";

const MARK: Record<Step["marker"], string> = { done: "✓", focus: "●", dropped: "–", todo: "○" };
const WORD: Record<Step["marker"], string> = { done: "done", focus: "in progress", dropped: "dropped", todo: "to do" };

/** A step's numbered tasks as one line each: marker, number, text. Nothing when the step has none. */
export function TaskList({ step, className }: { step: Pick<Step, "tasks">; className?: string }) {
  if (!step.tasks.length) return null;
  return (
    <ul className={clsx("space-y-0.5", className)} aria-label="Tasks" data-tasks>
      {step.tasks.map((t) => (
        <li key={t.line} className="flex gap-1.5" data-task={t.id} data-marker={t.marker}>
          <span role="img" aria-label={WORD[t.marker]} className={clsx("w-3 shrink-0 text-center", t.marker === "focus" ? "text-accent" : t.marker === "done" ? "text-good" : "text-muted")}>{MARK[t.marker]}</span>
          <span className="shrink-0 tabular-nums text-muted">{t.id}</span>
          <span className={clsx("min-w-0 break-words", t.marker === "focus" ? "font-semibold text-ink" : t.marker === "todo" ? "text-ink" : "text-muted", t.marker === "dropped" && "line-through")}><Inline>{t.text}</Inline></span>
        </li>
      ))}
    </ul>
  );
}

/** "2/4": tasks done of the live ones; "" when the step has none. */
export function taskCount(step: Pick<Step, "tasks">): string {
  const { done, total } = taskProgress(step);
  return total ? `${done}/${total}` : "";
}
