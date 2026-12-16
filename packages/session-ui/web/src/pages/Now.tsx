import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { allSteps } from "@shared/plan";
import { filePath, sessionPath } from "@/lib/api";
import { useDesign, usePlan } from "@/lib/queries";
import { pickStep, stepId } from "@/lib/selectedStep";
import { useSession } from "@/components/SessionLayout";
import { PlanRail } from "@/components/PlanRail";
import { StepView } from "@/components/StepView";
import { Empty, ErrorNote, PageSkeleton } from "@/components/ui";
import { ListChecks } from "lucide-react";
import { DesignPage } from "./Design";

/** Now: one selected step (`?step=`) in a card, then the plan beside that step's documents, files and cards. */
export function NowPage() {
  const session = useSession();
  const plan = usePlan(session);
  const design = useDesign(session);
  const [sp, setSp] = useSearchParams();
  if (plan.error) return <ErrorNote error={(plan.error as Error).message} />;
  if (!plan.data || (sp.get("file") && !design.data)) return <PageSkeleton rows={3} />;
  // Old links name a plan line or a step record by file and line (search, requirements, checks): turn them into a step.
  const file = sp.get("file");
  const line = Number(sp.get("line"));
  if (file && line) {
    const hit =
      file === "Plan.md" ? allSteps(plan.data.plan).find((x) => x.line === line)
      : file === "PlanDone.md" ? allSteps(plan.data.done).find((x) => x.line === line)
      : file === "ImplementationDone.md" || file === "DesignDone.md" ? design.data?.done.find((x) => x.line === line)
      : [...(design.data?.current.entries ?? [])].reverse().find((x) => x.line <= line);
    return <Navigate to={`${sessionPath(session, "now")}${hit?.step ? `?step=${encodeURIComponent(stepId(hit))}` : ""}`} replace />;
  }
  const step = pickStep(plan.data, sp.get("step"));
  const id = step ? stepId(step) : "";
  const pick = (x: string) => {
    setSp({ step: x });
    // The step's card is at the top of the page, above the plan.
    document.getElementById("page-scroll")?.scrollTo?.({ top: 0 });
  };
  const inFocus = plan.data.plan.focus;
  const focus = !!step && !!inFocus && step.line === inFocus.line && stepId(step) === stepId(inFocus);
  const empty = !allSteps(plan.data.plan).length && !allSteps(plan.data.done).length;
  const planFile = step && allSteps(plan.data.done).some((x) => x.line === step.line && stepId(x) === id) ? "PlanDone.md" : "Plan.md";
  const rail = <PlanRail plan={plan.data} selected={id} onPick={pick} session={session} />;
  if (step) return <StepView key={id} session={session} step={step} mode={plan.data.plan.mode ?? "pair"} focus={focus} planFile={planFile} rail={rail} card={sp.get("card")} />;
  return (
    <div className="page-wide">
      <div className={empty ? undefined : "now-grid !mt-0"}>
        {!empty && rail}
        <div className="card">
          <Empty icon={<ListChecks />} title={empty ? "No steps yet" : "Every step is done or dropped"}
            action={<Link to={filePath(session, "Plan.md")} className="rounded-md bg-accent px-3 py-1.5 text-body font-medium text-accent-ink hover:opacity-90">Open Plan.md</Link>}>
            {empty ? "session-plan writes the phases and steps into Plan.md." : "Pick a finished step to read it, or plan the next phase."}
          </Empty>
        </div>
      </div>
    </div>
  );
}

/** Design: the design/ topics. Old design?file= links go to the topic or to the step on Now. */
export function DesignTab() {
  const session = useSession();
  const [sp] = useSearchParams();
  const { hash } = useLocation();
  const f = sp.get("file");
  if (!sp.get("topic") && f?.startsWith("design/")) {
    return <Navigate to={`${sessionPath(session, "design")}?topic=${encodeURIComponent(f)}${hash}`} replace />;
  }
  if (!sp.get("topic") && (f || sp.get("line"))) {
    const q = new URLSearchParams(sp);
    if (!q.get("file")) q.set("file", "Implementation.md");
    return <Navigate to={`${sessionPath(session, "now")}?${q.toString()}${hash}`} replace />;
  }
  return <DesignPage />;
}

/** An old page address: goes to the tab that holds it now, the query string kept. */
export function OldPage({ to }: { to: "now" | "journal" }) {
  const session = useSession();
  const [sp] = useSearchParams();
  const { hash } = useLocation();
  // Search hits and alignment issues link to a journal line; Files takes the same ?line=.
  const line = sp.get("line");
  if (to === "journal") return <Navigate to={`${filePath(session, "Journal.md")}${line ? `&line=${encodeURIComponent(line)}` : ""}`} replace />;
  const q = sp.toString();
  return <Navigate to={`${sessionPath(session, "now")}${q ? `?${q}` : ""}${hash}`} replace />;
}
