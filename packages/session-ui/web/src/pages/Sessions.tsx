import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleDashed, FolderOpen, Loader } from "lucide-react";
import { Link } from "react-router-dom";
import { get, sessionPath, type SessionRow } from "@/lib/api";
import { useAlignment } from "@/lib/queries";
import { Logo } from "@/components/Shell";
import { Badge, Empty, ErrorNote, Progress, Skeleton } from "@/components/ui";

/** Two letters for a session's tile: "landing-pipeline" -> "LP". */
function initials(name: string): string {
  const parts = name.split("/").pop()!.split(/[-_ .]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0]?.slice(0, 2) ?? "?").toUpperCase();
}

/** Hover text for a card's one state: the alignment counts, then the step types. */
function alignTitle(c: { error: number; warn: number }, types: Record<string, number>): string {
  const t = Object.entries(types).map(([k, n]) => `${k} ${n}`).join(", ");
  return `${c.error} error${c.error === 1 ? "" : "s"}, ${c.warn} warning${c.warn === 1 ? "" : "s"}${t ? ` · steps: ${t}` : ""}`;
}

/** Every session under .claude/sessions: progress, the step in focus, mode and alignment. */
export function SessionsPage() {
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => get<SessionRow[]>("/api/sessions"), refetchInterval: 15_000 });
  const align = useAlignment("all");
  const counts = new Map((align.data?.sessions ?? []).map((s) => [s.session, s.counts]));
  const list = q.data ?? [];
  const open = list.reduce((n, s) => n + (s.plan.total - s.plan.done), 0);
  return (
    <div className="h-full overflow-auto">
      <div className="page">
        <div className="flex items-center gap-3 pt-4">
          <Logo className="h-11 w-11" />
          <div>
            <h1 className="text-title font-semibold tracking-tight">session-ui</h1>
            <p className="text-body text-muted">Plans, designs and journals of your session workflow, read live from .claude/sessions.</p>
          </div>
        </div>

        <div className="mt-10 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Sessions</h2>
            <p className="text-body text-muted">
              {q.data ? `${list.length} session${list.length === 1 ? "" : "s"} · ${open} open step${open === 1 ? "" : "s"}` : "Each folder under .claude/sessions that holds a Plan.md."}
            </p>
          </div>
          <Link to="/alignment" className="flex items-center gap-1 text-body text-accent hover:underline">Checks for all sessions <ArrowRight className="h-3 w-3" /></Link>
        </div>

        {q.error && <div className="mt-4"><ErrorNote error={String((q.error as Error).message)} /></div>}
        <div className="mt-4 grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {q.isLoading && [1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[132px]" />)}
          {list.map((s) => {
            const c = counts.get(s.name);
            const pct = s.plan.total ? Math.round((100 * s.plan.done) / s.plan.total) : 0;
            return (
              <Link key={s.name} to={sessionPath(s.name)} className="card group flex flex-col gap-3 p-4 transition-colors hover:border-accent/40">
                <div className="flex items-center gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-accent/10 text-body font-bold text-accent">{initials(s.name)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-section font-semibold">{s.name}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-small text-muted">
                      <span className="tabular-nums">{s.plan.done}/{s.plan.total} steps · {pct}% · mode {s.plan.mode || "pair"}</span>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted transition-colors group-hover:text-accent" />
                </div>
                <Progress done={s.plan.done} total={s.plan.total} />
                <div className="flex min-h-[20px] items-center gap-2 text-body">
                  {s.plan.focus ? (
                    <><Loader className="h-3.5 w-3.5 shrink-0 text-m-focus" /><span className="truncate">{s.plan.focus}</span></>
                  ) : s.plan.next ? (
                    <><CircleDashed className="h-3.5 w-3.5 shrink-0 text-muted" /><span className="truncate text-muted">Next: {s.plan.next.replace(/\s+[—–-]+\s+why\b.*$/i, "")}</span></>
                  ) : (
                    <><CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-good" /><span className="text-muted">Nothing open</span></>
                  )}
                </div>
                {c && (
                  <div className="flex items-center">
                    {/* One state per card; the counts and step types sit in the hover title, so a list of
                        sessions does not read as a wall of red and yellow numbers. */}
                    {c.error || c.warn ? (
                      <Badge title={alignTitle(c, s.plan.types)}><AlertTriangle className="h-3 w-3 text-warn" />needs alignment</Badge>
                    ) : (
                      <Badge title={alignTitle(c, s.plan.types)}><CheckCircle2 className="h-3 w-3 text-good" />aligned</Badge>
                    )}
                  </div>
                )}
              </Link>
            );
          })}
        </div>
        {q.data && !list.length && (
          <div className="card mt-4 border-dashed">
            <Empty icon={<FolderOpen />} title="No sessions found">
              Start one with session-plan, or run session-ui with <span className="kbd">--root</span> pointing at the folder that holds .claude/sessions.
            </Empty>
          </div>
        )}
      </div>
    </div>
  );
}
