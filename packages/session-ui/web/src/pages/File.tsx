import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Components } from "react-markdown";
import { Link, useSearchParams } from "react-router-dom";
import { enc, filePath, get, type Config, type FileRes, vscodeHref } from "@/lib/api";
import { resolveRel } from "@/lib/paths";
import { useMtimeWatch } from "@/lib/watch";
import { useDesignTopics } from "@/lib/queries";
import { ago } from "@/components/TurnPane";
import { Markdown } from "@/components/Markdown";
import { useSession, useSummary } from "@/components/SessionLayout";
import { Button, Empty, ErrorNote, PageSkeleton } from "@/components/ui";
import { useReadingSize } from "@/lib/reading";
import { CardBar, InlineDoc, useCards, useCardView } from "@/components/Cards";

/** A lens: HTML in a frame, anything else as text. */
function LensView({ session, p }: { session: string; p: string }) {
  const raw = `/raw?s=${enc(session)}&p=${enc(p)}`;
  const text = useQuery({ queryKey: ["raw", session, p], queryFn: async () => (await fetch(raw)).text(), enabled: !/\.html?$/.test(p) });
  return (
    <div className="px-8 py-6">
      <div className="mb-3 flex items-center gap-3">
        <span className="font-mono text-body text-muted">{session} / {p}</span>
        <a href={raw} target="_blank" rel="noreferrer" className="ml-auto flex items-center gap-1 text-body text-accent hover:underline">open in a new tab <ExternalLink className="h-3 w-3" /></a>
      </div>
      {/\.html?$/.test(p) ? (
        <iframe src={raw} className="h-[78vh] w-full rounded-md border border-line bg-white" title={p} />
      ) : (
        <pre className="overflow-auto rounded-md border border-line bg-raised p-3 font-mono text-body">{text.data ?? "loading..."}</pre>
      )}
    </div>
  );
}

/** Files with nothing picked: the files that changed last, whoever wrote them. */
function RecentFiles({ session }: { session: string }) {
  const f = useSummary(session).data?.files;
  const topics = useDesignTopics(session).data?.topics;
  const [now] = useState(() => Date.now());
  if (!f) return <PageSkeleton rows={5} />;
  const all = [...f.core.map((path) => ({ path, mtime: f.core_mtime[path] ?? 0 })), ...f.learnings, ...f.drafts, ...f.lenses, ...(topics ?? [])]
    .sort((a, b) => b.mtime - a.mtime).slice(0, 12);
  return (
    <div className="page !max-w-[54rem]">
      <h1 className="page-title"><span className="page-icon"><FileText /></span>Files</h1>
      <p className="page-sub">The session's files, last changed first. Drafts have answer boxes for their open questions.</p>
      {all.length ? (
        <ul className="card mt-4 divide-y divide-line overflow-hidden" data-recent-files>
          {all.map((x) => (
            <li key={x.path}>
              <Link to={filePath(session, x.path)} className="row-hover flex items-center gap-3 px-5 py-2.5">
                <FileText className="h-4 w-4 shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate font-mono text-body">{x.path}</span>
                <span className="shrink-0 text-control text-muted">{ago(new Date(x.mtime * 1000).toISOString(), now)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <div className="card mt-4"><Empty icon={<FileText />} title="No files in this session yet" /></div>}
    </div>
  );
}

export interface FileExtrasProps { session: string; p: string; file: FileRes; reload: () => void }

/** Markdown file reader with mermaid, live refresh on change, and optional per-file tools. */
export function FilePage({ tools: Tools, above: Above, below: Below }: {
  tools?: React.ComponentType<FileExtrasProps>;
  above?: React.ComponentType<FileExtrasProps>;
  below?: React.ComponentType<FileExtrasProps>;
}) {
  const session = useSession();
  const [sp, setSp] = useSearchParams();
  const p = sp.get("p") ?? "";
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity });
  const key = ["file", session, p];
  const q = useQuery({ queryKey: key, queryFn: () => get<FileRes>(`/api/file?s=${enc(session)}&p=${enc(p)}`), enabled: !!p && !p.startsWith("lenses/") });
  const reload = () => void qc.invalidateQueries({ queryKey: key });
  useMtimeWatch(p && !p.startsWith("lenses/") ? session : undefined, [p], reload);
  const fs = useReadingSize();
  const allCards = useCards(session);
  const cards = useMemo(() => (allCards.data ?? []).filter((c) => c.in === "session" && c.file === p), [allCards.data, p]);
  const view = useCardView(cards, sp.get("card"));
  // Cards by default when the file has cards (design/cards.md § View); ?view=raw shows the file as on disk.
  const raw = sp.get("view") === "raw" || !cards.length || !!sp.get("line"); // ?line=N scrolls the raw text
  const setView = (v: "cards" | "raw") => setSp((o) => { const n = new URLSearchParams(o); if (v === "raw") n.set("view", "raw"); else n.delete("view"); return n; }, { replace: true });
  const line = Number(sp.get("line")) || 0;
  // ?line=N (from search or Alignment): scroll to the block holding that source line and flash it.
  useEffect(() => {
    if (!line || !q.data) return;
    const t = setTimeout(() => {
      let hit: HTMLElement | null = null;
      for (const el of document.querySelectorAll<HTMLElement>("[data-doc] [data-ls]")) if (Number(el.dataset.ls) <= line) hit = el;
      if (!hit) return;
      hit.scrollIntoView({ block: "center" });
      hit.classList.remove("flash");
      void hit.offsetWidth;
      hit.classList.add("flash");
    }, 80);
    return () => clearTimeout(t);
  }, [line, q.data, p]);

  // Relative .md links open inside the app; everything else in a new tab.
  const components = useMemo<Components>(() => ({
    a: ({ href = "", children }) => {
      if (/\.md(#.*)?$/.test(href) && !/^[a-z]+:/i.test(href)) {
        return <Link to={filePath(session, resolveRel(p, href.replace(/#.*$/, "")))}>{children}</Link>;
      }
      return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
    },
  }), [session, p]);

  if (!p) return <RecentFiles session={session} />;
  if (p.startsWith("lenses/")) return <LensView session={session} p={p} />;
  if (q.error) return <div className="p-8"><ErrorNote error={(q.error as Error).message} /></div>;
  if (!q.data) return <PageSkeleton rows={5} />;
  const x: FileExtrasProps = { session, p, file: q.data, reload };
  return (
    <div className="mx-auto max-w-[56rem] px-6 pb-16 lg:px-10">
      <div className="sticky top-0 z-10 -mx-6 mb-5 flex flex-wrap items-center gap-2 border-b border-line bg-bg/95 px-6 py-2.5 backdrop-blur lg:-mx-10 lg:px-10">
        <span className="min-w-0 flex-1 truncate font-mono text-body text-muted">{p}</span>
        {!raw && <CardBar view={view} />}
        {cards.length > 0 && (
          <div className="seg" role="group" aria-label="View">
            <button className="seg-item py-0.5" aria-pressed={!raw} onClick={() => setView("cards")}>With cards</button>
            <button className="seg-item py-0.5" aria-pressed={raw} onClick={() => setView("raw")}>Raw file</button>
          </div>
        )}
        {Tools && <Tools {...x} />}
        <Button size="sm" variant="ghost" title="Smaller text" onClick={() => fs.change(-1)} icon={<Minus className="h-3 w-3" />} />
        <Button size="sm" variant="ghost" title="Larger text" onClick={() => fs.change(1)} icon={<Plus className="h-3 w-3" />} />
        {cfg.data && <a className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-body text-accent hover:bg-raised" href={vscodeHref(cfg.data.vscode, q.data.abs)}>VS Code <ExternalLink className="h-3 w-3" /></a>}
      </div>
      {Above && <Above {...x} />}
      {raw ? (
        <article data-doc className="doc-sheet">
          <Markdown lineData components={components}>{q.data.text}</Markdown>
        </article>
      ) : (
        <article data-doc className="doc-sheet"><InlineDoc session={session} text={q.data.text} cards={cards} all={allCards.data ?? []} view={view} components={components} /></article>
      )}
      {Below && <Below {...x} />}
    </div>
  );
}
