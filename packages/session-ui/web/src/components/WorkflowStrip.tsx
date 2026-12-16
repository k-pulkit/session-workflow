import clsx from "clsx";
import { AlertTriangle, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { WorkflowRes } from "@/lib/api";
import { agentRuns, liveStage, nextOptions, yourMove } from "@/lib/stage";
import { copyText } from "./Toast";

const STOPS = ["PLAN", "SPEC", "BUILD", "REVIEW", "CLOSE"] as const;

/** Plan, Spec, Build, Review, Close as bars: done green, the current one blue, a stop the type skips struck out. */
export function Stepper({ stage, type }: { stage: string; type: string }) {
  const short = type === "quick" || type === "spike";
  const at = STOPS.indexOf((stage === "DEBUG" ? "BUILD" : stage) as (typeof STOPS)[number]);
  return (
    <ol className="grid grid-cols-5 gap-1.5" aria-label="Stage" data-stepper>
      {STOPS.map((s, i) => {
        const skip = short && (s === "SPEC" || s === "REVIEW");
        const state = skip ? "skipped" : i < at ? "done" : i === at ? "current" : "future";
        return (
          <li key={s} data-stage={s} data-state={state} aria-current={state === "current" ? "step" : undefined} title={skip ? `${s}: a ${type} step skips it` : undefined}>
            <span aria-hidden className={clsx("block h-1 rounded-full", state === "done" ? "bg-good" : state === "current" ? "bg-accent" : "bg-line")} />
            <span className={clsx("mt-1.5 block text-control", state === "current" ? "font-semibold text-ink" : "text-muted", state === "skipped" && "line-through")}>
              {s[0]}{s.slice(1).toLowerCase()}{state === "current" && stage === "DEBUG" && " (debug)"}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const RUNS: Record<string, string> = {
  loop: "The agent runs each step and commits locally; nothing for you until it stops.",
  batch: "The agent builds the step's tasks and commits each one; you review the whole step when it is done.",
};

type TurnLike = (NonNullable<Parameters<typeof liveStage>[0]> & { interrupted?: boolean; plan?: { text: string; state: string }[]; wrap?: { next?: string[] } | null }) | null | undefined;

/**
 * The step in focus: its stage as bars, then a band with the one thing to do now and the words that do it.
 * The agent's last report is newer than Implementation.md's Status line when it names this step.
 */
export function StageMove({ id, type, mode, w, turn, fallback = "PLAN", extra, turnHref }: {
  id: string; type: string; mode: string; w?: WorkflowRes; turn?: TurnLike; fallback?: string; extra?: ReactNode; turnHref?: string;
}) {
  const stage = liveStage(turn?.interrupted ? null : turn, id, w).stage || fallback;
  const runs = agentRuns(mode, stage);
  const r = w?.rules;
  // What the agent is on this minute: only while its turn runs, and only when that turn is about this step.
  const items = turn && !turn.interrupted && !turn.wrap && turn.step?.toUpperCase() === id.toUpperCase() ? turn.plan ?? [] : [];
  const now = items.findIndex((t) => t.state === "now");
  const move = now >= 0 ? "Wait: the agent is working. It stops when it needs you." : yourMove({ stage, type, mode, openPairItems: w?.state?.open_pair_items, specWritten: w?.state?.spec_written, required: (turn && !turn.interrupted && turn.step?.toUpperCase() === id.toUpperCase() ? turn.rules : r)?.required_now });
  // While the move is to wait, the rules' words are not the user's to say; the agent's own options always show.
  const idle = runs || /^(Wait|Nothing)/.test(move);
  const next = nextOptions(turn?.wrap?.next ?? [], idle ? [] : r?.valid_next_events ?? []).slice(0, 4);
  return (
    <>
      <div className="px-6 pb-5"><Stepper stage={stage} type={type} /></div>
      {now >= 0 && (
        <div className="flex items-center gap-2.5 border-t border-line px-6 py-2.5 text-[14px]" data-agent-now>
          <span aria-hidden className="relative flex h-2 w-2 shrink-0"><span className="absolute inset-0 animate-ping rounded-full bg-accent/60 motion-reduce:hidden" /><span className="h-2 w-2 rounded-full bg-accent" /></span>
          <span className="min-w-0 flex-1 truncate" title={items[now]!.text}><span className="text-muted">Agent:</span> {items[now]!.text}</span>
          {turnHref && <Link to={turnHref} className="shrink-0 text-control text-accent hover:underline">Task {now + 1} of {items.length}</Link>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-b-[inherit] border-t border-line bg-raised/50 px-6 py-3 text-[14px]" data-your-move>
        <p className="min-w-[14rem] flex-1">
          {runs
            ? <><b className="font-semibold">Mode <span data-mode-chip>{mode}</span>:</b> <span className="text-muted">{RUNS[mode] ?? move}</span></>
            : <><b className="font-semibold">Your move:</b> {move}</>}
        </p>
        {r && !r.ok && (
          <span className="flex items-center gap-1.5 text-control text-warn" role="alert">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {r.error}: {r.message}
          </span>
        )}
        {extra}
        {next.map((o, i) => (
          <button key={o} data-primary={i === 0 || undefined} title="Copy, then paste it into the agent" onClick={() => void copyText(o, "Copied: paste it into the agent")} className="copy-chip">
            <Copy className="h-3 w-3" />{o}
          </button>
        ))}
        <ModesHelp mode={mode} />
      </div>
    </>
  );
}

const MODES: [string, string][] = [
  ["pair", "you say each move; the agent builds it and stops for your review and \"commit\"."],
  ["batch", "you say go once per phase; the agent builds, and you review each finished step once."],
  ["loop", "the agent runs the steps itself and commits locally. It never pushes or re-plans."],
];

/** A small ? that opens the session modes: what each one means and how to switch (a native details popover). */
export function ModesHelp({ mode }: { mode?: string | null }) {
  return (
    <details className="relative shrink-0" data-modes-help>
      <summary className="flex h-4 w-4 cursor-pointer list-none items-center justify-center rounded-full border border-line text-label font-semibold leading-none text-muted hover:border-accent hover:text-accent" title="Session modes" aria-label="Session modes">?</summary>
      <div className={clsx("absolute right-0 top-6 z-30 w-80", "whitespace-normal rounded-lg border border-line bg-panel p-3 text-control shadow-lg")} >
        <div className="t-label mb-1.5">Session modes</div>
        {MODES.map(([m, text]) => (
          <p key={m} className="mt-1"><span className={clsx("font-mono font-semibold", m === mode ? "text-accent" : "text-ink")}>{m}</span>{m === mode && <span className="text-muted"> (now)</span>}: <span className="text-muted">{text}</span></p>
        ))}
        <p className="mt-2 text-muted">Switch by telling the agent <span className="font-mono text-ink">mode pair</span>, <span className="font-mono text-ink">mode batch</span> or <span className="font-mono text-ink">mode loop</span>.</p>
      </div>
    </details>
  );
}

/** What workflow_next.py asks of the agent now, folded: for the curious, not the user's move. */
export function AgentRule({ w }: { w: WorkflowRes }) {
  const r = w.rules;
  if (r && !r.ok) {
    return (
      <div className="flex items-center gap-1.5 text-small text-warn" role="alert">
        <AlertTriangle className="h-3.5 w-3.5" /> {r.error}: {r.message}
      </div>
    );
  }
  if (!r) return w.note ? <div className="text-small text-muted">{w.note}</div> : null;
  return (
    <details className="text-small text-muted" data-agent-rule>
      <summary className="cursor-pointer select-none">Agent rule</summary>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>Required now:</span>
        {r.required_now.length ? r.required_now.map((x) => <span key={x} className="font-mono">[ ] {x}</span>) : <span>nothing</span>}
        <span>{r.message}</span>
        {r.valid_next_events.length > 0 && <span className="font-mono">Then: {r.valid_next_events.join(" | ")}</span>}
      </div>
    </details>
  );
}
