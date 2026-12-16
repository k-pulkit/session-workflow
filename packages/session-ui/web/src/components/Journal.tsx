import clsx from "clsx";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Inline } from "./Markdown";

export const KIND_CLS: Record<string, string> = {
  plan: "bg-warn/15 text-warn",
  code: "bg-good/12 text-good",
  bugfix: "bg-bad/12 text-bad",
  spike: "bg-t-spike/12 text-t-spike",
  note: "bg-raised text-muted",
  decision: "bg-accent/12 text-accent",
};

/** Splits "- [2026-01-02 10:00] code: text" into its parts; null when the line has another shape. */
export function parseJournalLine(line: string): { date: string; time: string; kind: string; text: string } | null {
  const m = /^-?\s*\[(\d{4}-\d\d-\d\d)(?: (\d\d:\d\d))?\]\s*([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
  return m ? { date: m[1], time: m[2] ?? "", kind: m[3].toLowerCase(), text: m[4] } : null;
}

export function KindTag({ kind, legacy }: { kind: string; legacy?: boolean }) {
  return (
    <span
      className={clsx("inline-flex h-[20px] w-[68px] shrink-0 items-center justify-center rounded-md font-mono text-label font-semibold", KIND_CLS[kind] ?? "bg-raised text-muted", legacy && "opacity-70 ring-1 ring-inset ring-line")}
      title={legacy ? `${kind}: a type from an older workflow version (append-only, kept as written)` : kind}
    >
      {kind}
    </span>
  );
}

// "Phase 9/Step 4", "Phase 2 / Step 2b" and "P9/S4" in a line.
const STEP_REF = /\b(?:Phase\s+(\d+)\s*\/\s*Step\s+(\d+\w*)|P(\d+)\/S(\d+\w*))/g;

/** The line's text; a step it names opens that step on Now. */
function JournalText({ text, stepHref }: { text: string; stepHref?: (id: string) => string }) {
  if (!stepHref) return <Inline>{text}</Inline>;
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(STEP_REF)) {
    if (m.index > at) out.push(<Inline key={at}>{text.slice(at, m.index)}</Inline>);
    out.push(<Link key={`s${m.index}`} className="text-accent hover:underline" to={stepHref(`P${m[1] ?? m[3]}/S${m[2] ?? m[4]}`)}>{m[0]}</Link>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(<Inline key={at}>{text.slice(at)}</Inline>);
  return <>{out}</>;
}

/** One Journal.md line: time, type tag and text. */
export function JournalLine({ line, compact, showDate = true, id, className, stepHref }: { stepHref?: (id: string) => string; line: string; compact?: boolean; showDate?: boolean; id?: string; className?: string }) {
  const m = parseJournalLine(line);
  if (!m) return <li id={id} className={clsx("py-1.5 text-body text-muted", className)}><Inline>{line.replace(/^- /, "")}</Inline></li>;
  const legacy = !KIND_CLS[m.kind];
  return (
    <li id={id} className={clsx("flex items-start gap-3 border-b border-line/60 last:border-0", compact ? "py-1.5" : "py-2.5", className)}>
      <span className={clsx("shrink-0 pt-[2px] font-mono text-small tabular-nums text-muted", showDate ? "w-[118px]" : "w-11")}>
        {showDate ? `${m.date}${m.time ? ` ${m.time}` : ""}` : m.time || "–"}
      </span>
      <KindTag kind={m.kind} legacy={legacy} />
      <span className={clsx("min-w-0 flex-1 leading-snug", compact ? "line-clamp-2 text-body" : "text-body")}><JournalText text={m.text} stepHref={stepHref} /></span>
    </li>
  );
}
