import clsx from "clsx";
import { BookText, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { enc, get, sessionPath, type FileRes } from "@/lib/api";
import { JournalLine, KIND_CLS, parseJournalLine } from "@/components/Journal";
import { useSession } from "@/components/SessionLayout";
import { Empty, ErrorNote, PageSkeleton } from "@/components/ui";
import { useJumpTo } from "@/lib/jump";

/** "Tue 14 Oct 2026" for a YYYY-MM-DD date. */
function dayLabel(d: string): string {
  const t = new Date(`${d}T00:00:00`);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

/** Journal.md, newest first, grouped by day, with a type filter and a text filter. */
export function JournalPage() {
  const session = useSession();
  const q = useQuery({ queryKey: ["session", session, "journal"], queryFn: () => get<FileRes>(`/api/file?s=${enc(session)}&p=Journal.md`) });
  const [kind, setKind] = useState<string>("all");
  const [text, setText] = useState("");
  const [sp] = useSearchParams();
  const jump = sp.get("line") ? Number(sp.get("line")) : null;
  // A deep link to a line clears the filters, or the target may be filtered out and never shown.
  useEffect(() => {
    if (jump === null) return;
    setKind("all");
    setText("");
  }, [jump]);
  useJumpTo(jump ? `jl-${jump}` : null, !!q.data);
  const lines = useMemo(
    () => (q.data?.text ?? "").split("\n").map((l, i) => ({ l, n: i + 1 })).filter((x) => /^[-*]\s/.test(x.l)).reverse(),
    [q.data],
  );
  const kinds = useMemo(() => {
    const c: Record<string, number> = {};
    for (const x of lines) {
      const k = parseJournalLine(x.l)?.kind ?? "other";
      c[k] = (c[k] ?? 0) + 1;
    }
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [lines]);
  if (q.error) return <div className="page"><ErrorNote error={(q.error as Error).message} /></div>;
  if (!q.data) return <PageSkeleton rows={6} />;
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = lines.filter((x) => {
    const k = parseJournalLine(x.l)?.kind ?? "other";
    return (kind === "all" || k === kind) && words.every((w) => x.l.toLowerCase().includes(w));
  });
  const groups: { day: string; items: typeof shown }[] = [];
  for (const x of shown) {
    const day = parseJournalLine(x.l)?.date ?? "undated";
    if (groups[groups.length - 1]?.day !== day) groups.push({ day, items: [] });
    groups[groups.length - 1].items.push(x);
  }
  return (
    <div className="page">
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="page-title"><span className="page-icon"><BookText /></span>Journal</h1>
          <p className="page-sub">What happened, newest first: one line per approved plan, closed step, decision, fix or note.</p>
        </div>
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input className="input pl-8" placeholder="Filter lines" value={text} onChange={(e) => setText(e.target.value)} aria-label="Filter journal lines" />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5">
        {[["all", lines.length] as [string, number], ...kinds].map(([k, n]) => (
          <button
            key={k}
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className={clsx(
              "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-small font-medium transition",
              kind === k ? "border-accent/50 bg-accent/10 text-accent" : "border-line bg-panel text-muted hover:text-ink",
            )}
          >
            {k !== "all" && <span className={clsx("h-2 w-2 rounded-full", (KIND_CLS[k] ?? "bg-raised").split(" ")[0])} />}
            {k}
            <span className="tabular-nums opacity-70">{n}</span>
          </button>
        ))}
      </div>
      {!lines.length && <div className="card mt-6"><Empty icon={<BookText />} title="No journal lines yet">Each skill appends one line at a boundary: plan approved, step closed, bug fixed.</Empty></div>}
      {lines.length > 0 && !shown.length && <div className="mt-6 text-center text-body text-muted">No line matches.</div>}
      {groups.map((g) => (
        <section key={g.day} className="mt-6">
          <div className="mb-2 flex items-center gap-3">
            <h2 className="flex-1 text-body font-semibold">{dayLabel(g.day)}</h2>
            <span className="text-small tabular-nums text-muted">{g.items.length}</span>
          </div>
          <ul className="card px-4 py-1">
            {g.items.map((x) => (
              <JournalLine key={x.n} id={`jl-${x.n}`} line={x.l} showDate={false} stepHref={(id) => `${sessionPath(session, "now")}?step=${encodeURIComponent(id)}`} className={clsx(jump === x.n && "flash")} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
