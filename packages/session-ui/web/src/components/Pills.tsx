import clsx from "clsx";
import { Check, Minus, Repeat, Layers, Users } from "lucide-react";
import type { Mode, Step, StepType } from "@shared/plan";
import { stageStops, type Stage } from "@shared/design";
import { MARKER_LABEL } from "@/lib/stage";

const STATUS_CLS: Record<Step["marker"], string> = {
  todo: "border-line text-muted",
  focus: "border-accent/30 bg-panel text-accent font-semibold",
  done: "border-transparent bg-good/12 text-good font-semibold",
  dropped: "border-line text-muted line-through",
};

/** A step marker as a status pill, one width so a column of them lines up: To do, In focus, Done, Dropped. */
export function StatusBadge({ marker, optional }: { marker: Step["marker"]; optional?: boolean }) {
  const label = MARKER_LABEL[marker];
  return (
    <span className={clsx("inline-flex h-[20px] w-[5.25rem] shrink-0 items-center justify-center whitespace-nowrap rounded-full border text-small", STATUS_CLS[marker])}
      title={optional ? `${label} (optional task)` : label} data-status={marker}>
      {label}
    </span>
  );
}

/** Old name kept for the pages that still use it. */
export const MarkerPill = StatusBadge;

const TYPE_CLS: Record<StepType, string> = {
  "build+hole": "bg-t-hole/10 text-t-hole",
  build: "bg-t-build/10 text-t-build",
  quick: "bg-t-quick/10 text-t-quick",
  spike: "bg-t-spike/10 text-t-spike",
};

export function TypePill({ type, raw }: { type?: StepType; raw?: string }) {
  if (!type) return <span className="inline-flex h-[20px] shrink-0 items-center rounded-[5px] bg-raised px-1.5 text-label text-muted">untyped</span>;
  return (
    <span
      className={clsx("inline-flex h-[20px] shrink-0 items-center rounded-[5px] px-1.5 text-label font-semibold", TYPE_CLS[type])}
      title={raw ? `written as [${raw}]` : `step type: ${type}`}
    >
      {type}
    </span>
  );
}

const MODE_TIP: Record<Mode, string> = {
  pair: "Mode pair: you say each move; SPEC answers, every move, a review per file, your commit",
  batch: "Mode batch: you say go once per phase and review each finished step once; the agent builds and commits",
  loop: "Mode loop: the agent runs the whole plan, no stops; bug review, Implementation.md and journal still run",
};
const MODE_ICON = { pair: Users, batch: Layers, loop: Repeat };

/** The session's `**Mode:**` from Plan.md (or the old Pace line it maps from). */
export function ModePill({ mode, raw }: { mode: Mode; raw?: string }) {
  const Icon = MODE_ICON[mode] ?? Users;
  return (
    <span
      className={clsx(
        "inline-flex h-[20px] shrink-0 items-center gap-1 rounded-sm bg-raised px-1.5 text-label font-medium text-muted",
        mode === "batch" ? "[&>svg]:text-warn" : mode === "loop" ? "[&>svg]:text-t-spike" : "",
        raw && "italic",
      )}
      title={raw ? `${MODE_TIP[mode]} (Plan.md says "${raw}", not a known mode)` : MODE_TIP[mode]}
    >
      <Icon className="h-3 w-3" strokeWidth={2.25} />
      mode {mode}
    </span>
  );
}

/**
 * SPEC > BUILD > REVIEW > CLOSE as a stepper: done stops get a check, the current one is lit, a
 * stop the type does not use is struck out. Each stop says what is produced there under the mode.
 */
export function Stepper({ stage, type, mode = "pair", size = "md" }: { stage: Stage | null; type?: StepType; mode?: Mode; size?: "sm" | "md" }) {
  const stops = stageStops(type, mode);
  const order = ["PLAN", "SPEC", "BUILD", "REVIEW", "CLOSE"];
  const at = stage ? order.indexOf(stage) : 0;
  return (
    <ol className="flex w-full items-start">
      {stops.map((s, i) => {
        const idx = order.indexOf(s.stage);
        const done = !s.skipped && idx < at;
        const cur = !s.skipped && idx === at;
        return (
          <li key={s.stage} className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center">
              <span
                className={clsx(
                  "grid shrink-0 place-items-center rounded-full border text-label font-semibold",
                  size === "sm" ? "h-5 w-5" : "h-6 w-6",
                  s.skipped ? "border-dashed border-line text-muted/60" : done ? "border-good bg-good text-white dark:text-bg" : cur ? "border-accent bg-accent text-accent-ink ring-4 ring-accent/15" : "border-line bg-panel text-muted",
                )}
              >
                {s.skipped ? <Minus className="h-3 w-3" /> : done ? <Check className="h-3 w-3" strokeWidth={3} /> : i + 1}
              </span>
              {i < stops.length - 1 && <span className={clsx("mx-1.5 h-px flex-1", done ? "bg-good/60" : "bg-line")} />}
            </div>
            <div className={clsx("mt-1.5 pr-2 font-semibold tracking-wide", size === "sm" ? "text-label" : "text-small", s.skipped ? "text-muted/60 line-through" : cur ? "text-accent" : done ? "text-good" : "text-muted")}>
              {s.stage}
            </div>
            {size === "md" && <div className={clsx("pr-2 text-small leading-snug", s.skipped ? "text-muted/50" : "text-muted")}>{s.note}</div>}
          </li>
        );
      })}
    </ol>
  );
}
