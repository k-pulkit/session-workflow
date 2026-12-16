import { ArrowRight, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { DesignEntry } from "@shared/design";
import type { Mode, Step } from "@shared/plan";
import { filePath, sessionPath } from "@/lib/api";
import { useDesign, useWorkflow } from "@/lib/queries";
import { splitTitle, stepId } from "@/lib/selectedStep";
import { stageOf, startPhrase } from "@/lib/stage";
import { Inline } from "./Markdown";
import { TypePill } from "./Pills";
import { useSummary } from "./SessionLayout";
import { copyText } from "./Toast";
import { useTurn } from "./TurnPane";
import { StageMove } from "./WorkflowStrip";
import { StepDoc } from "./StepDoc";

/** True when `path` is session-design's draft for this step: drafts/Implementation-P1S1.draft.md, -P1-S1, -1.1. */
export function starterOf(path: string, step: Pick<Step, "phase" | "step">): boolean {
  const m = /^drafts\/Implementation-P?(\d+)[^\dA-Za-z]*S?(\w+?)\.draft\.md$/i.exec(path);
  return !!m && Number(m[1]) === step.phase && m[2]!.toLowerCase() === String(step.step).toLowerCase();
}

/**
 * Now for one step: its card (what it is, its stage, the move), then the plan (`rail`) beside the step's documents.
 * Each fact shows once: the title, the stage and the move are only in the top card.
 */
export function StepView({ session, step, mode, focus, planFile = "Plan.md", rail, card }: { session: string; step: Step; mode: Mode; focus: boolean; planFile?: string; rail: ReactNode; card?: string | null }) {
  const design = useDesign(session);
  const w = useWorkflow(session).data;
  const turn = useTurn(session, false).data;
  const type = step.type ?? w?.state?.type ?? "build";
  const mine = (e: DesignEntry) => e.step === step.step && (e.phase ?? null) === step.phase;
  const archived = step.marker === "done" ? design.data?.done.find(mine) : undefined;
  // A step just closed may still have its record in Implementation.md.
  const entry = archived ?? design.data?.current.entries.find(mine);
  const file = (archived ? design.data?.doneFile : design.data?.file) ?? "Implementation.md";
  const { head, rest } = splitTitle(step.title);
  // session-design's starter, before Implementation.md has an entry for the step.
  const sum = useSummary(session);
  const starter = !entry && focus ? sum.data?.files.drafts.find((d) => starterOf(d.path, step))?.path : undefined;
  return (
    <div className="page-wide" data-step-view={stepId(step)}>
      <header className="card" data-step-card>
        <div className="px-6 pb-4 pt-5">
          <div className="flex flex-wrap items-center gap-2 text-body text-muted">
            <span>{step.phase !== null ? `Phase ${step.phase}, step ${step.step}` : `Step ${step.step ?? "?"}`}</span>
            {step.type && <TypePill type={step.type} />}
            {step.covers.map((c) => <Link key={c} to={sessionPath(session, "requirements")} className="req-chip" title={`Covers ${c}`}>{c}</Link>)}
            {step.repo && <span className="font-mono text-small">{step.repo}</span>}
          </div>
          <h1 className="mt-1 line-clamp-2 text-title font-semibold tracking-tight" title={head}><Inline>{head}</Inline></h1>
          {rest && <p className="mt-1 max-w-[75ch] text-[14px] leading-relaxed text-muted"><Inline>{rest}</Inline></p>}
          {!focus && step.outcome && <p className="mt-2 text-[14px]"><span className="font-medium">Outcome:</span> <Inline>{step.outcome.text}</Inline> <span className="text-small text-muted">{step.outcome.date}</span></p>}
          {step.marker === "todo" && !focus && (
            <button className="copy-chip mt-3" data-primary title="Copy, then paste it into the agent" onClick={() => void copyText(startPhrase(step), "Copied: paste it into Claude Code to start")}>
              <Copy className="h-3 w-3" /> {startPhrase(step)}
            </button>
          )}
        </div>
        {focus && (
          <StageMove id={stepId(step)} type={type} mode={mode} w={w} turn={turn} turnHref={sessionPath(session, "turn")} fallback={stageOf(step).stage ?? "PLAN"}
            extra={starter && (
              <Link to={filePath(session, starter)} data-starter title={starter} className="flex shrink-0 items-center gap-1 text-control font-medium text-accent hover:underline">
                Open the design starter <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )} />
        )}
      </header>
      <div className="now-grid">
        {rail}
        <StepDoc key={stepId(step)} session={session} step={step} planFile={planFile} entry={entry && { ...entry, file }} live={focus} card={card} />
      </div>
    </div>
  );
}
