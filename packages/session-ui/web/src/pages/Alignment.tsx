import clsx from "clsx";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCopy, Hand, Info, Scissors, ShieldCheck, Wand2, XCircle } from "lucide-react";
import { needsAlign, needsSlim } from "@shared/alignment";
import { pairDue, pairedStepLine, type PairedStep } from "@shared/plan";
import { alignSessionPrompt, slimFactsFrom, slimPlanPrompt } from "@shared/prompts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { get, sessionPath, targetPath, type AlignCounts, type SessionRow, type AlignIssue, type PlanSize, type Severity } from "@/lib/api";
import { useAlignment } from "@/lib/queries";
import { Inline } from "@/components/Markdown";
import { copyText } from "@/components/Toast";
import { Button, Chip, Empty, ErrorNote, PageSkeleton, Segmented } from "@/components/ui";

const SEV: Record<Severity, { icon: typeof Info; cls: string; label: string }> = {
  error: { icon: XCircle, cls: "text-bad", label: "Errors" },
  warn: { icon: AlertTriangle, cls: "text-warn", label: "Warnings" },
  info: { icon: Info, cls: "text-muted", label: "Info" },
};

/** Where an issue's file:line opens: the structured view when there is one, else the file reader. */
function issueLink(session: string, x: AlignIssue): string {
  const line = x.line || undefined;
  if (x.file === "Plan.md" || x.file === "PlanDone.md") return targetPath(session, { tab: "tasks", file: x.file, line });
  if (x.file === "Implementation.md") return sessionPath(session, "implementation");
  if (x.file === "Design.md") return targetPath(session, { tab: "design" });
  if (x.file === "Session.md") return `${sessionPath(session, "overview")}${line ? `?line=${line}` : ""}`;
  if (x.file === "Journal.md") return targetPath(session, { tab: "journal", line });
  return targetPath(session, { tab: "file", file: x.file, line });
}

function Counts({ c, size = "md" }: { c: AlignCounts; size?: "sm" | "md" }) {
  const all = c.error + c.warn;
  if (!all && !c.info) return <Chip tone="good"><CheckCircle2 className="h-3 w-3" /> aligned</Chip>;
  return (
    <span className={clsx("flex items-center gap-1.5", size === "sm" && "text-small")}>
      {c.error > 0 && <Chip tone="bad"><XCircle className="h-3 w-3" /> {c.error}</Chip>}
      {c.warn > 0 && <Chip tone="warn"><AlertTriangle className="h-3 w-3" /> {c.warn}</Chip>}
      {c.info > 0 && <Chip><Info className="h-3 w-3" /> {c.info}</Chip>}
      {!all && <Chip tone="good"><CheckCircle2 className="h-3 w-3" /> no issues</Chip>}
    </span>
  );
}

function IssueRow({ x, session }: { x: AlignIssue; session: string }) {
  const S = SEV[x.severity];
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <S.icon className={clsx("mt-0.5 h-4 w-4 shrink-0", S.cls)} />
      <div className="min-w-0 flex-1">
        <div className="text-body leading-snug"><Inline>{x.message}</Inline></div>
        {x.fix && <div className="mt-0.5 text-body leading-snug text-muted"><Inline>{x.fix}</Inline></div>}
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Link to={issueLink(session, x)} className="font-mono text-small text-accent hover:underline">{x.file}{x.line ? `:${x.line}` : ""}</Link>
          {x.owner && <Chip mono title="The skill that owns this fix">{x.owner}</Chip>}
          <span className="font-mono text-label text-muted/70">{x.kind}</span>
        </div>
      </div>
      {x.prompt && (
        <Button size="sm" icon={<ClipboardCopy className="h-3.5 w-3.5" />} title={x.prompt} onClick={() => void copyText(x.prompt, "Instruction copied: paste it into Claude Code")}>
          Copy instruction
        </Button>
      )}
    </li>
  );
}

/**
 * Plan size (words in steps vs. not plan) and the fix prompts: "align this session" when session-flow's
 * align mode has work (old step-file names, plan shape, markers and types, no Session.md), shown first;
 * "slim this plan" as the narrower option when the plan has shape issues.
 */
export function SlimCard({ session, issues, size }: { session: string; issues: AlignIssue[]; size?: PlanSize }) {
  const slim = needsSlim(issues);
  const align = needsAlign(issues);
  const [show, setShow] = useState<"align" | "slim" | null>(null);
  if (!align && (!size || (!slim && !size.steps))) return null;
  // The goal, repos and mode lines are plan too: a slim plan reads close to 100%.
  const planWords = size ? size.stepWords + (size.headerPlanWords ?? 0) : 0;
  const total = planWords + (size?.otherWords ?? 0);
  const pct = total ? Math.round((100 * planWords) / total) : 100;
  const prompts = {
    align: align ? alignSessionPrompt(session, issues) : "",
    slim: slim ? slimPlanPrompt(session, slimFactsFrom(issues, size)) : "",
  };
  const toggle = (k: "align" | "slim") => (
    <button type="button" className="text-small text-accent hover:underline" onClick={() => setShow((x) => (x === k ? null : k))}>{show === k ? "Hide prompt" : "Show prompt"}</button>
  );
  return (
    <div className={"card mb-3 px-4 py-3"}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 text-body">
          {size ? (
            <>
              <span className="font-semibold text-ink">Plan size</span>
              <span className="ml-2 text-muted">
                {size.stepWords} words in {size.steps} steps{size.bigSteps ? ` (${size.bigSteps} over 80)` : ""} · {size.otherWords} words that are not plan · {pct}% plan
              </span>
              <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-raised" title={`${pct}% of Plan.md's words are steps or the goal, repos and mode lines`}>
                <span className="bg-good" style={{ width: `${pct}%` }} />
                <span className="bg-warn/50" style={{ width: `${100 - pct}%` }} />
              </div>
            </>
          ) : <span className="font-semibold text-ink">Session shape</span>}
        </div>
        {align && (
          <>
            <Button size="sm" icon={<Wand2 className="h-3.5 w-3.5" />} title={prompts.align} onClick={() => void copyText(prompts.align, "Prompt copied: paste it into Claude Code")}>
              Copy prompt to align this session
            </Button>
            {toggle("align")}
          </>
        )}
        {slim && (
          <>
            <Button size="sm" icon={<Scissors className="h-3.5 w-3.5" />} title={prompts.slim} onClick={() => void copyText(prompts.slim, "Prompt copied: paste it into Claude Code")}>
              {align ? "Only slim the plan" : "Copy prompt to slim this plan"}
            </Button>
            {toggle("slim")}
          </>
        )}
      </div>
      {show && prompts[show] && <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap rounded-md bg-raised px-3 py-2 font-mono text-small leading-relaxed text-muted">{prompts[show]}</pre>}
    </div>
  );
}

/** When the user last paired on a step, across every session (read from `code` journal lines). Info only. */
function PairedCard({ paired }: { paired: PairedStep | null }) {
  const due = pairDue(paired);
  return (
    <div className={"card mt-5 flex items-center gap-3 px-4 py-3 text-body"}>
      <Hand className={clsx("h-4 w-4", due ? "text-warn" : "text-muted")} />
      <span className="min-w-0 flex-1">{pairedStepLine(paired)}</span>
      <span className="text-muted" title="A code line in any session's Journal.md that says &quot;paired (N moves)&quot; (or an old &quot;hole owned&quot;)">all sessions</span>
    </div>
  );
}

/** The /session-flow checks for one session, or every session with per-session counts. */
export function AlignmentPage() {
  const { session } = useParams();
  const scope = session ?? "all";
  const q = useAlignment(scope);
  const [sev, setSev] = useState<"all" | Severity>("all");
  // The last-paired-step bar only means something where the user pairs: on a loop or batch session
  // "due" would read as an error. Shown when this session (or, on the all-sessions page, any session)
  // is in mode pair; a missing Mode line counts as pair, as on the sessions page.
  const list = useQuery({ queryKey: ["sessions"], queryFn: () => get<SessionRow[]>("/api/sessions") });
  // An unloaded or failed list counts as pair, so the bar is not lost.
  const pairs = !list.data || list.data.filter((s) => !session || s.name === session).some((s) => (s.plan.mode || "pair") === "pair");
  if (q.error) return <div className="page"><ErrorNote error={(q.error as Error).message} /></div>;
  if (!q.data) return <PageSkeleton rows={5} />;
  const rows = q.data.sessions;
  const total: AlignCounts = { error: 0, warn: 0, info: 0 };
  for (const r of rows) for (const k of ["error", "warn", "info"] as const) total[k] += r.counts[k];
  const many = !session;
  const prompts = rows.flatMap((r) => r.issues).filter((x) => sev === "all" || x.severity === sev).flatMap((x) => (x.prompt ? [x.prompt] : []));
  return (
    <div className="h-full overflow-auto">
      <div className="page">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="page-title"><span className="page-icon"><ShieldCheck /></span>Checks{many ? ": all sessions" : ""}</h1>
            <p className="page-sub">
              Where the session files stray from the shape the skills expect. Each fix is an instruction to copy to the agent.
            </p>
          </div>
          {!many && <Link to="/alignment" className="flex items-center gap-1 text-body text-accent hover:underline">All sessions <ArrowRight className="h-3 w-3" /></Link>}
        </div>

        {pairs && q.data.lastPairedStep !== undefined && <PairedCard paired={q.data.lastPairedStep} />}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Segmented<"all" | Severity>
            value={sev}
            onChange={setSev}
            options={[
              { value: "all", label: `All ${total.error + total.warn + total.info}` },
              ...(["error", "warn", "info"] as const).filter((k) => total[k] || sev === k).map((k) => ({ value: k, label: `${SEV[k].label} ${total[k]}` })),
            ]}
          />
          <span className="flex-1" />
          {!many && prompts.length > 1 && (
            <Button size="sm" variant="primary" icon={<ClipboardCopy />} data-copy-all onClick={() => void copyText(prompts.map((x, i) => `${i + 1}. ${x}`).join("\n"), `${prompts.length} instructions copied: paste them into the agent`)}>
              Copy {prompts.length} fixes
            </Button>
          )}
        </div>

        {many && rows.length > 1 && (
          <div className="card mt-5 divide-y divide-line overflow-hidden">
            {rows.map((r) => (
              <a key={r.session} href={`#al-${r.session}`} className="row-hover flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1 truncate font-mono text-body">{r.session}</span>
                <Counts c={r.counts} size="sm" />
              </a>
            ))}
          </div>
        )}

        {!rows.length && <div className="card mt-6"><Empty icon={<ShieldCheck />} title="No sessions found" /></div>}

        {rows.map((r) => {
          const issues = r.issues.filter((x) => sev === "all" || x.severity === sev);
          return (
            <section key={r.session} id={`al-${r.session}`} className="mt-8 scroll-mt-4">
              {many && (
                <div className="mb-2 flex items-center gap-3">
                  <Link to={sessionPath(r.session, "alignment")} className="font-mono text-section font-semibold hover:text-accent">{r.session}</Link>
                  <span className="h-px flex-1 bg-line" />
                  <Counts c={r.counts} size="sm" />
                </div>
              )}
              <SlimCard session={r.session} issues={r.issues} size={r.planSize} />
              {issues.length ? (
                <ul className="card divide-y divide-line">{issues.map((x, i) => <IssueRow key={i} x={x} session={r.session} />)}</ul>
              ) : (
                <div className="card flex items-center gap-3 px-4 py-3 text-body text-muted">
                  <CheckCircle2 className="h-5 w-5 text-good" />
                  {r.issues.length ? "Nothing at this level." : "All aligned: no issues found by the mechanical checks."}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
