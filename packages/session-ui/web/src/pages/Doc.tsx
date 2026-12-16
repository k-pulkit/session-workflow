import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import type { Components } from "react-markdown";
import { Link, useSearchParams } from "react-router-dom";
import { enc, filePath, get, sessionPath, type Config, type FileRes, vscodeHref } from "@/lib/api";
import { docHref } from "@/lib/cards";
import { resolveRel } from "@/lib/paths";
import { useMtimeWatch } from "@/lib/watch";
import { CardBar, InlineDoc, useCards, useCardView } from "@/components/Cards";
import { useSession, useSummary } from "@/components/SessionLayout";
import { Empty, PageSkeleton, Segmented } from "@/components/ui";
import { blocksByLine, Outline, outlineOf, useRoom } from "@/components/Outline";
import { Stepper } from "@/components/WorkflowStrip";
import { useTurn } from "@/components/TurnPane";
import { useDesign, usePlan, useWorkflow } from "@/lib/queries";
import { stepId } from "@/lib/selectedStep";
import { liveStage, stageOf } from "@/lib/stage";
import { PlanSummary } from "@/components/PlanSummary";
import { DocComments } from "@/components/Comments";
import { canComment } from "@shared/rules";
import { AlignmentCard, JournalTailCard } from "./Overview";

/** Relative .md links open in the tab that reads that file; everything else in a new tab. */
export function useDocLinks(session: string, from: string): Components {
  return useMemo<Components>(() => ({
    a: ({ href = "", children }) => {
      if (/\.md(#.*)?$/.test(href) && !/^[a-z]+:/i.test(href)) {
        const [path, anchor] = href.split("#");
        const to = docHref(session, resolveRel(from, path!));
        return <Link to={`${to}${anchor && to.includes("topic=") ? `#${anchor}` : ""}`}>{children}</Link>;
      }
      return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
    },
  }), [session, from]);
}

/** One session file read whole with its cards in place, under a sticky bar (title, `left` tools, the card bar); `top` and `after` go around it. */
export function DocReader({ file, title, left, empty, top, after, outline }: { file: string; title: ReactNode; left?: ReactNode; empty?: ReactNode; top?: ReactNode; after?: ReactNode; outline?: boolean }) {
  const session = useSession();
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity });
  const key = ["file", session, file];
  const q = useQuery({ queryKey: key, queryFn: () => get<FileRes>(`/api/file?s=${enc(session)}&p=${enc(file)}`), retry: false });
  useMtimeWatch(session, [file], () => void qc.invalidateQueries({ queryKey: key }));
  const all = useCards(session).data ?? [];
  const cards = useMemo(() => all.filter((c) => c.in === "session" && c.file === file), [all, file]);
  const view = useCardView(cards, sp.get("card"));
  const components = useDocLinks(session, file);
  // ?line=N (from the Session pane's step list): scroll to the block holding that line of the file and flash it.
  const line = Number(sp.get("line")) || 0;
  useEffect(() => {
    if (!line || !q.data) return;
    const t = setTimeout(() => jumpToLine(line), 80);
    return () => clearTimeout(t);
  }, [line, q.data]);
  const isPlan = /^Plan(Done)?\.md$/.test(file);
  const stepHref = useMemo(() => (isPlan ? (l: number) => `${sessionPath(session, "now")}?file=${file}&line=${l}` : undefined), [isPlan, session, file]);
  const items = useMemo(() => (outline && q.data ? outlineOf(q.data.text) : []), [outline, q.data]);
  const { ref, room } = useRoom(1060);
  return (
    <div ref={ref} className="mx-auto flex max-w-[var(--page-width)] justify-center">
      {items.length > 0 && room && <Outline items={items} onPick={(l) => jumpToLine(l, "start")} />}
      <div className="min-w-0 flex-1 px-6 pb-16 lg:px-8" data-doc-page={file}>
        <div className="sticky top-0 z-10 -mx-6 mb-4 flex flex-wrap items-center gap-2 border-b border-line bg-bg/95 px-6 py-1.5 backdrop-blur lg:-mx-8 lg:px-8">
          <span className="min-w-0 truncate text-control font-medium text-ink">{title}</span>
          {left}
          <span className="flex-1" />
          <CardBar view={view} />
          {canComment(file) && q.data && <span className="text-small text-muted">Select text to comment</span>}
          {!q.error && <Link to={filePath(session, file)} className="rounded-md px-1.5 py-0.5 text-small text-muted hover:bg-raised hover:text-ink" title="The file as written, with comments">Raw</Link>}
          {cfg.data && q.data && <a className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-small text-accent hover:bg-raised" href={vscodeHref(cfg.data.vscode, q.data.abs)}>VS Code <ExternalLink className="h-3 w-3" /></a>}
        </div>
        {top}
        {q.error ? (empty ?? <div className="card"><Empty icon={<FileText />} title={`No ${file} yet`} /></div>)
          : !q.data ? <PageSkeleton rows={5} />
          : <article data-doc className={isPlan ? undefined : "doc-sheet"}><InlineDoc session={session} text={q.data.text} cards={cards} all={all} view={view} components={components} stepHref={stepHref} /></article>}
        {q.data && <DocComments session={session} p={file} />}
        {after}
      </div>
    </div>
  );
}

/** Over Implementation.md: the stage of the step it designs, how much is settled, and the way to the step and its design. */
function BuildSummary({ session }: { session: string }) {
  const design = useDesign(session).data;
  const step = usePlan(session).data?.plan.focus;
  const w = useWorkflow(session).data;
  const turn = useTurn(session, false).data;
  const entry = step && design?.current.entries.find((e) => e.step === step.step && (e.phase ?? null) === step.phase);
  if (!step || !entry) return null;
  const id = stepId(step);
  const stage = liveStage(turn?.interrupted ? null : turn, id, w).stage || stageOf(step).stage || "SPEC";
  // After BUILD the pair items are built: nothing is left to lead.
  const mine = stage === "SPEC" || stage === "BUILD" ? w?.state?.open_pair_items ?? 0 : 0;
  const link = step.designLink;
  return (
    <section className="card mb-4 px-6 py-4" aria-label="Step in focus" data-build-summary>
      <Stepper stage={stage} type={step.type ?? "build"} />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-muted">
        {entry.spec.length > 0 && <span><b className="font-semibold text-ink">{entry.spec.length}</b> question{entry.spec.length === 1 ? "" : "s"} settled</span>}
        {mine > 0 && <span className="text-warn"><b className="font-semibold">{mine}</b> item{mine === 1 ? "" : "s"} for you to lead</span>}
        <span className="flex-1" />
        {link && <Link className="text-accent hover:underline" to={`${docHref(session, link.path)}${link.anchor ? `#${link.anchor}` : ""}`}>Design: {link.label}</Link>}
        <Link className="text-accent hover:underline" to={`${sessionPath(session, "now")}?step=${encodeURIComponent(id)}`}>Open on Now</Link>
      </div>
    </section>
  );
}

/** Plan or Implementation: the open file, or its Done archive (?done=1) when the session has one. */
export function DocPage({ file, done }: { file: string; done: string }) {
  const session = useSession();
  const sum = useSummary(session);
  const [sp, setSp] = useSearchParams();
  const hasDone = !!sum.data?.files.core.includes(done);
  const onDone = sp.get("done") === "1" && hasDone;
  const set = (v: string) => setSp((o) => { const n = new URLSearchParams(o); if (v === "done") n.set("done", "1"); else n.delete("done"); n.delete("card"); return n; }, { replace: true });
  return (
    <DocReader
      key={onDone ? done : file}
      file={onDone ? done : file}
      title={<span className="font-mono">{onDone ? done : file}</span>}
      outline
      top={!onDone && (file === "Plan.md" ? <div className="mb-2"><PlanSummary session={session} onPhase={(l) => jumpToLine(l, "start")} /></div> : <BuildSummary session={session} />)}
      left={hasDone && <Segmented value={onDone ? "done" : "open"} onChange={set} options={[{ value: "open", label: "Open" }, { value: "done", label: "Done" }]} />}
    />
  );
}

/** Overview: Session.md (how we work, open questions) with its cards, then the journal tail and the checks. */
export function OverviewPage() {
  const session = useSession();
  const sum = useSummary(session);
  return (
    <div className="pb-10">
      <DocReader
        outline
        file="Session.md"
        title={<span className="font-mono">Session.md</span>}
        empty={<p className="text-body text-muted">No Session.md in this session.</p>}
        after={<div className="mt-4 space-y-4"><JournalTailCard session={session} lines={sum.data?.journal_tail ?? []} /><AlignmentCard session={session} /></div>}
      />
    </div>
  );
}

/** The last block that starts at or before `line` (InlineDoc's parts carry their first line), scrolled to and flashed. */
export function jumpToLine(line: number, block: ScrollLogicalPosition = "center"): HTMLElement | null {
  let hit: HTMLElement | null = null;
  let best = -1;
  for (const [at, el] of blocksByLine()) if (at <= line && at > best) { best = at; hit = el; }
  if (!hit) return null;
  hit.scrollIntoView?.({ block });
  hit.classList.remove("flash");
  void hit.offsetWidth;
  hit.classList.add("flash");
  return hit;
}
