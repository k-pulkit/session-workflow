import { ArrowRight, BookText, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { sessionPath } from "@/lib/api";
import { useAlignment, usePlan } from "@/lib/queries";
import { JournalLine } from "@/components/Journal";
import { Chip, Empty } from "@/components/ui";

export { usePlan };

function CardLink({ to, children }: { to: string; children: React.ReactNode }) {
  return <Link to={to} className="ml-auto flex items-center gap-1 text-body font-medium normal-case tracking-normal text-accent hover:underline">{children} <ArrowRight className="h-3 w-3" /></Link>;
}

/** The last six journal lines, newest first. */
export function JournalTailCard({ session, lines }: { session: string; lines: string[] }) {
  return (
    <section className="card p-4">
      <div className="mb-2 flex items-center gap-2 text-body font-semibold"><BookText className="h-4 w-4 text-muted" /> Journal <CardLink to={sessionPath(session, "journal")}>All lines</CardLink></div>
      <ul>{lines.slice(-6).reverse().map((l, i) => <JournalLine key={i} line={l} compact />)}</ul>
      {!lines.length && <Empty compact icon={<BookText />} title="No journal lines yet">Each closed step, plan approval and decision adds one line.</Empty>}
    </section>
  );
}

/** Link card to the Alignment page, with the issue counts. */
export function AlignmentCard({ session }: { session: string }) {
  const align = useAlignment(session);
  return (
    <Link to={sessionPath(session, "alignment")} className="card row-hover flex items-center gap-3 p-4">
      <ShieldCheck className="h-5 w-5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <div className="text-body font-semibold">Checks</div>
        <div className="text-body text-muted">This session's files checked against the workflow rules, with a ready prompt for each fix.</div>
      </div>
      {align.data?.sessions[0] && (() => {
        const c = align.data.sessions[0].counts;
        return c.error + c.warn ? (
          <span className="flex gap-1.5">{c.error > 0 && <Chip tone="bad">{c.error} error{c.error > 1 ? "s" : ""}</Chip>}{c.warn > 0 && <Chip tone="warn">{c.warn} warning{c.warn > 1 ? "s" : ""}</Chip>}</span>
        ) : <Chip tone="good">aligned</Chip>;
      })()}
      <ArrowRight className="h-4 w-4 shrink-0 text-muted" />
    </Link>
  );
}
