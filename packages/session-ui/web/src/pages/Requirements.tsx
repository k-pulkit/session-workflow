import { anchorText } from "@shared/slug";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, CircleAlert, ClipboardCopy, FileText } from "lucide-react";
import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { Criterion, Requirement, StepRef } from "@shared/requirements";
import { filePath, sessionPath } from "@/lib/api";
import { usePlan, useRequirements } from "@/lib/queries";
import { requirementsPrompt } from "@shared/prompts";
import { copyText } from "@/components/Toast";
import { stepName, stepNo } from "@/lib/stage";
import { Inline } from "@/components/Markdown";
import { useSession } from "@/components/SessionLayout";
import { Badge, Button, Chip, Empty, ErrorNote, Meter, PageSkeleton } from "@/components/ui";

const EARS = /\b(WHEN|WHILE|IF|WHERE|THEN|THE SYSTEM SHALL|SHALL)\b/g;

/** EARS keywords (WHEN, THE SYSTEM SHALL, ...) set in small caps so the condition and the behaviour stand apart. */
function Ears({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(EARS)) {
    if (m.index! > last) parts.push(<Inline key={`t${last}`}>{text.slice(last, m.index)}</Inline>);
    parts.push(<span key={`k${m.index}`} className="mx-0.5 rounded bg-accent/10 px-1 py-px font-mono text-label font-semibold tracking-wide text-accent">{m[0]}</span>);
    last = m.index! + m[0].length;
  }
  if (last < text.length) parts.push(<Inline key={`t${last}`}>{text.slice(last)}</Inline>);
  return <>{parts}</>;
}

const MARK_TONE = { done: "good", focus: "accent", todo: "muted", dropped: "muted" } as const;

function StepChip({ r }: { r: StepRef }) {
  const session = useSession();
  const nav = useNavigate();
  return (
    <Chip
      tone={MARK_TONE[r.marker]}
      mono
      className={clsx(r.marker === "dropped" && "line-through opacity-60")}
      title={`${stepName(r)} (${r.marker}${r.file === "PlanDone.md" ? ", PlanDone.md" : ""}): ${r.title}`}
      onClick={() => nav(`${sessionPath(session, "tasks")}?file=${r.file}&line=${r.line}`)}
    >
      {r.marker === "done" && <CheckCircle2 className="h-3 w-3" />}
      {stepNo(r) || `line ${r.line}`}
    </Chip>
  );
}

function CriterionRow({ c, by }: { c: Criterion; by: StepRef[] }) {
  const live = by.filter((r) => r.marker !== "dropped");
  return (
    <li id={c.id} className="flex items-start gap-3 px-5 py-3">
      <span className={clsx("mt-px w-12 shrink-0 font-mono text-small font-semibold", c.dropped ? "text-muted line-through" : "text-ink")}>{c.id}</span>
      <div className={clsx("min-w-0 flex-1 text-body leading-relaxed", c.dropped && "text-muted line-through decoration-muted/40")}><Ears text={c.text} /></div>
      <div className="flex max-w-[40%] shrink-0 flex-wrap justify-end gap-1">
        {c.dropped ? (
          <Badge>dropped</Badge>
        ) : live.length ? (
          by.map((r) => <StepChip key={`${r.file}:${r.line}`} r={r} />)
        ) : (
          <Badge tone="warn" title="No step in Plan.md or PlanDone.md says covers: this id"><CircleAlert className="h-3 w-3" /> uncovered</Badge>
        )}
      </div>
    </li>
  );
}

function RequirementCard({ r, by }: { r: Requirement; by: Record<string, StepRef[]> }) {
  const ids = r.criteria.filter((c) => !c.dropped);
  const covered = ids.filter((c) => (by[c.id] ?? []).some((s) => s.marker !== "dropped")).length;
  return (
    <section id={r.id} className={clsx("card", r.dropped && "opacity-60")}>
      <div className="flex items-start gap-3 px-5 py-4">
        <span className="grid h-8 min-w-[2.5rem] shrink-0 place-items-center rounded-lg bg-accent/10 px-2 font-mono text-body font-bold text-accent">{r.id}</span>
        <div className="min-w-0 flex-1">
          <h2 className={clsx("text-section font-semibold leading-snug tracking-tight", r.dropped && "line-through")}><Inline>{r.title || "Untitled requirement"}</Inline></h2>
          {r.story && <p className="mt-1 text-body italic leading-snug text-muted"><Inline>{r.story}</Inline></p>}
        </div>
        {r.criteria.length > 0 && !r.dropped && (
          <div className="shrink-0 text-right">
            <div className={clsx("text-small font-medium tabular-nums", covered === ids.length ? "text-good" : "text-warn")}>{covered}/{ids.length} covered</div>
            <Meter className="mt-1 w-20" parts={[{ n: covered, cls: "bg-good", label: "covered" }, { n: ids.length - covered, cls: "bg-warn/50", label: "uncovered" }]} />
          </div>
        )}
      </div>
      {r.criteria.length > 0 ? (
        <ul className="divide-y divide-line border-t border-line">
          {r.criteria.map((c) => <CriterionRow key={c.id} c={c} by={by[c.id] ?? []} />)}
        </ul>
      ) : (
        <div className="flex items-center gap-2 border-t border-line px-5 py-3 text-body text-muted">
          No acceptance criteria. Covered by:
          {(by[r.id] ?? []).length ? (by[r.id] ?? []).map((s) => <StepChip key={`${s.file}:${s.line}`} r={s} />) : <Badge tone="warn">nothing yet</Badge>}
        </div>
      )}
    </section>
  );
}

/** Requirements.md as cards of EARS criteria, each with the steps that cover it. */
export function RequirementsPage() {
  const session = useSession();
  const q = useRequirements(session);
  const plan = usePlan(session);
  const { hash } = useLocation();
  useEffect(() => {
    if (!q.data || !hash) return;
    const el = document.getElementById(anchorText(hash.slice(1)));
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }, [q.data, hash]);
  if (q.error) return <div className="page"><ErrorNote error={(q.error as Error).message} /></div>;
  if (!q.data) return <PageSkeleton rows={4} />;
  const d = q.data;
  if (!d.hasRequirements) {
    const steps = plan.data ? [plan.data.plan, plan.data.done].flatMap((m) => m.phases.flatMap((p) => p.steps)).length : 0;
    const prompt = requirementsPrompt(session, steps);
    return (
      <div className="page">
        <Head />
        <div className="card mt-6">
          <Empty icon={<FileText />} title="No Requirements.md in this session">
            Requirements are optional. For a bigger feature, ask session-plan to <span className="font-mono">write requirements</span>: numbered
            requirements with EARS acceptance criteria that steps then cite with <span className="font-mono">covers: R1.1</span>.
          </Empty>
          <div className="border-t border-line px-5 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button icon={<ClipboardCopy className="h-4 w-4" />} onClick={() => void copyText(prompt, "Prompt copied: paste it into Claude Code")}>
                Copy prompt to create requirements
              </Button>
              <span className="text-body text-muted">
                {steps > 0 ? `Drafts them from this session's plan (${steps} steps) and proposes covers: lines.` : "No plan yet: Claude asks about the goal first."}
              </span>
            </div>
            <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-raised px-3 py-2 font-mono text-small leading-relaxed text-muted">{prompt}</pre>
          </div>
        </div>
      </div>
    );
  }
  const covered = d.total - d.uncovered.length;
  return (
    <div className="page">
      <Head
        right={
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className={clsx("text-body font-semibold tabular-nums", d.uncovered.length ? "text-warn" : "text-good")}>{covered}/{d.total} criteria covered</div>
              <Meter className="mt-1 w-40" parts={[{ n: covered, cls: "bg-good", label: "covered" }, { n: d.uncovered.length, cls: "bg-warn/50", label: "uncovered" }]} />
            </div>
            <Link to={filePath(session, "Requirements.md")} className="text-body text-accent hover:underline">Open file</Link>
          </div>
        }
      />
      {d.unknown.length > 0 && (
        <div className="mt-5 rounded-lg border border-bad/30 bg-bad/[0.06] px-4 py-3">
          <div className="flex items-center gap-2 text-body font-semibold text-bad"><AlertTriangle className="h-4 w-4" /> Steps cite ids that Requirements.md does not define</div>
          <ul className="mt-2 space-y-1">
            {d.unknown.map((u, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 text-body">
                <Chip tone="bad" mono>{u.id}</Chip>
                <span className="text-muted">cited by</span>
                <Link className="font-mono text-accent hover:underline" to={`${sessionPath(session, "tasks")}?file=${u.file}&line=${u.line}`}>{stepName(u)}</Link>
                <span className="text-muted">({u.file}:{u.line})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-6 space-y-4">
        {d.model.requirements.map((r) => <RequirementCard key={r.id} r={r} by={d.by} />)}
      </div>
    </div>
  );
}

function Head({ right }: { right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="page-title"><span className="page-icon"><FileText /></span>Requirements</h1>
        <p className="page-sub">What must be true when this is done, as EARS acceptance criteria, and the tasks that cover each one.</p>
      </div>
      {right}
    </div>
  );
}
