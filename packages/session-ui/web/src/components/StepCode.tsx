import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { GuideNote, StepNotes } from "@shared/guide";
import { enc, get, type Config, openLine, vscodeHref } from "@/lib/api";
import { useScrollToCard } from "./Cards";

/** `gone`: no longer in the working tree, so there is nothing to open. */
type Changed = { path: string; add: number; del: number; gone?: boolean };
export type FileNotes = Changed & { notes: GuideNote[] };
export type Placed = StepNotes & { changed?: Changed[]; dirty?: Changed[]; repoRoot?: string };

/** Changed files first, then any noted file outside them, each with its notes in line order; unnoted files first so they stand out. */
export function filesWithNotes(g: StepNotes & { changed?: Changed[] }): FileNotes[] {
  // Cards on session files (Plan.md, design/) are not code: the card view shows them.
  g = { ...g, notes: g.notes.filter((n) => n.in !== "session") };
  const by = new Map<string, FileNotes>();
  for (const f of [...(g.changed ?? []), ...g.notes.map((n) => ({ path: n.file, add: 0, del: 0 }))]) if (!by.has(f.path)) by.set(f.path, { ...f, notes: [] });
  for (const n of g.notes) by.get(n.file)!.notes.push(n);
  return [...by.values()]
    .map((f) => ({ ...f, notes: f.notes.sort((a, b) => a.line - b.line) }))
    .sort((a, b) => Number(a.notes.length > 0) - Number(b.notes.length > 0) || a.path.localeCompare(b.path));
}

/**
 * The step's files split by whether a commit covers them. The working tree belongs to the step only while it
 * is in focus (`live`). Notes files from before `committed` was stamped count as committed.
 */
export function splitByCommit(g: Placed, live = true): { fresh: FileNotes[]; sealed: FileNotes[] } {
  const done = new Set(g.committed ?? (g.commits.length ? g.notes.map((n) => n.id) : []));
  const fresh = filesWithNotes({ ...g, notes: g.notes.filter((n) => !done.has(n.id)), changed: live ? (g.dirty ?? (g.commits.length ? [] : g.changed)) : [] });
  const noted = new Set(fresh.filter((f) => f.notes.length).map((f) => f.path));
  const sealed = g.commits.length ? filesWithNotes({ ...g, notes: g.notes.filter((n) => done.has(n.id)) }) : [];
  // A committed file whose notes are all still uncommitted is already listed above with them.
  // Noted files first: a busy working tree must not push the notes off screen.
  fresh.sort((a, b) => Number(b.notes.length > 0) - Number(a.notes.length > 0));
  return { fresh, sealed: sealed.filter((f) => f.notes.length || !noted.has(f.path)) };
}

/** One file and, unfolded, its notes; each line number opens the file there in VS Code. */
export function FileRow({ f, href, start, focusId, stepKey }: { f: FileNotes; href?: (line?: number) => string; start: boolean; focusId?: string | null; stepKey: string }) {
  const has = !!focusId && f.notes.some((n) => n.id === focusId);
  const [open, setOpen] = useState((start || has) && f.notes.length > 0);
  useScrollToCard(has ? `${stepKey}#${focusId}` : null, open);
  const cut = f.path.lastIndexOf("/") + 1;
  return (
    <li className="border-t border-line">
      {/* The chevron opens the notes; the name opens the file in VS Code (a file with no notes has only the link). */}
      <div className="row-hover flex w-full items-center gap-2 px-3 py-1.5 font-mono text-small" title={f.path}>
        <button className="grid shrink-0 place-items-center text-muted disabled:invisible" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!f.notes.length} aria-label={`Notes on ${f.path}`}>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
        {href && !f.gone
          ? <a className="min-w-0 flex-1 truncate hover:text-accent hover:underline" href={href(1)} data-file-link title={`Open ${f.path} in VS Code`}>{f.path.slice(cut)}</a>
          : <span className="min-w-0 flex-1 truncate">{f.path.slice(cut)}</span>}
        {(f.add > 0 || f.del > 0) && <span className="shrink-0"><span className="text-good">+{f.add}</span> <span className="text-bad">−{f.del}</span></span>}
        {f.notes.length ? <button className="shrink-0 text-muted hover:text-ink" onClick={() => setOpen((o) => !o)}>{f.notes.length}</button> : <span className="shrink-0 text-warn">no notes</span>}
      </div>
      {open && (
        <ul className="pb-2 pl-8 pr-3" data-file-notes>
          <li className="truncate font-mono text-label text-muted" title={f.path}>{f.path.slice(0, cut)}</li>
          {f.notes.map((n) => (
            <li key={n.id} id={`card-${stepKey}#${n.id}`} className={clsx("flex gap-2 rounded-md py-1 text-small leading-snug", n.stale && "opacity-60", n.id === focusId && "bg-accent/10 ring-2 ring-accent/40")}>
              {href && !n.gone ? <a className="w-11 shrink-0 font-mono tabular-nums text-accent hover:underline" href={href(openLine(n))} title={n.now === null ? "This line was rewritten since: opens the file" : "Open in VS Code"}>L{n.line}</a> : <span className="w-11 shrink-0 font-mono tabular-nums text-muted">L{n.line}</span>}
              <span className="min-w-0 flex-1">
                {n.kind && n.kind !== "core" && n.kind !== "note" && <span className="kind mr-1" data-kind={n.kind}>{n.kind}</span>}
                {n.title && <span className="font-medium text-ink">{n.title}. </span>}
                <span className="text-muted">{n.text}</span>
                {n.stale && <span className="ml-1 text-warn">(line changed since)</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Group({ title, files, href, openAll, focusId, stepKey }: { title: string; files: FileNotes[]; href?: (path: string, line?: number) => string; openAll?: boolean; focusId?: string | null; stepKey: string }) {
  if (!files.length) return null;
  return (
    <section className="mt-3">
      <h3 className="px-3 pb-1 text-label font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <ul className="border-b border-line">
        {files.map((f) => <FileRow key={f.path} f={f} start={!!openAll || f.notes.some((n) => n.weight === "attention")} href={href ? (line) => href(f.path, line) : undefined} focusId={focusId} stepKey={stepKey} />)}
      </ul>
    </section>
  );
}

/** The selected step's files split by commit, with the links into VS Code. */
export function useStepFiles(session: string, step: string | null, live: boolean) {
  const notes = useQuery({
    queryKey: ["plan", session, "notes", step],
    queryFn: () => get<Placed | null>(`/api/notes?s=${enc(session)}&step=${enc(step!)}`),
    enabled: !!step,
    // Notes arrive while the agent works and no session file watch covers them.
    refetchInterval: 10_000,
  });
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity });
  const g = notes.data;
  const { fresh, sealed } = g ? splitByCommit(g, live) : { fresh: [], sealed: [] };
  // The server's resolved repo (the notes' repo, or the session's git top level); the paths are relative to it.
  const base = cfg.data && g?.repoRoot ? `${g.repoRoot.replace(/\/$/, "")}/` : undefined;
  return {
    brief: g?.brief, commits: g?.commits.length ?? 0, fresh, sealed,
    count: new Set([...fresh, ...sealed].map((f) => f.path)).size,
    href: base ? (path: string, line?: number) => vscodeHref(cfg.data!.vscode, `${base}${path}`, line) : undefined,
  };
}

/** The selected step's files and the agent's notes on them (design/notes.md): Now's Changed files tab. */
export function StepFiles({ data, step, focus }: { data: ReturnType<typeof useStepFiles>; step: string; focus?: string | null }) {
  // ?card=P2-S4#n3 from a card link: open that note's file and scroll to it.
  const stepKey = step.replace("/", "-").toUpperCase();
  const focusId = focus && focus.toUpperCase().startsWith(`${stepKey}#`) ? focus.slice(stepKey.length + 1) : null;
  return (
    <div aria-label="Files and notes" data-step-files>
      {data.brief && <p className="max-w-[75ch] text-[14px] leading-relaxed text-muted">{data.brief}</p>}
      <Group title="Not committed yet" files={data.fresh} href={data.href} openAll focusId={focusId} stepKey={stepKey} />
      <Group title={`Committed (${data.commits} ${data.commits === 1 ? "commit" : "commits"})`} files={data.sealed} href={data.href} focusId={focusId} stepKey={stepKey} />
    </div>
  );
}
