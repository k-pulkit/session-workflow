import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ExternalLink, Folder } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { kindOfWeight } from "@shared/guide";
import { enc, get, type Config, openLine, vscodeHref } from "@/lib/api";
import { cardKey, stepTrail, trailTree, type Card } from "@/lib/cards";
import { fileLines } from "@/lib/shiki";
import { KindPill } from "./Cards";
import { Inline } from "./Markdown";
import type { Placed } from "./StepCode";

const kindOf = (c: Card) => c.kind ?? kindOfWeight(c.weight);
const MAP_KEY = "sui:trail-map";
const readMap = (): "tree" | "order" => { try { return localStorage.getItem(MAP_KEY) === "order" ? "order" : "tree"; } catch { return "tree"; } };

/**
 * Now's card trail (the canvas's Now artboard): the step's code cards in the order the agent meant them to
 * be read, walked with ← →. Kind chips dim the other kinds and the walk skips them; a map shows the trail as
 * a tree of files (Tree) or as the route with its link labels (Order); the current card sits over a
 * read-only peek of its file at its line.
 */
export function TrailView({ session, step }: { session: string; step: string }) {
  const notes = useQuery({
    queryKey: ["plan", session, "notes", step],
    queryFn: () => get<Placed | null>(`/api/notes?s=${enc(session)}&step=${enc(step)}`),
    refetchInterval: 10_000,
  });
  const g = notes.data;
  // Placed notes: committed cards sit on the step's last commit, the rest on the working tree.
  const trail = useMemo(() => stepTrail((g?.notes ?? []).filter((n) => n.in !== "session").map((n) => ({ ...n, step: g!.step })), g?.route), [g]);
  const tree = useMemo(() => trailTree(trail, g?.order), [trail, g?.order]);
  const [sp, setSp] = useSearchParams();
  const [kinds, setKinds] = useState<Set<string>>(new Set());
  const [map, setMapState] = useState(readMap);
  const setMap = (m: "tree" | "order") => { setMapState(m); try { localStorage.setItem(MAP_KEY, m); } catch { /* private window */ } };
  const on = (c: Card) => !kinds.size || kinds.has(kindOf(c));
  const want = sp.get("card");
  const at = Math.max(0, trail.findIndex((c) => cardKey(c).toUpperCase() === want?.toUpperCase()));
  const cur = trail[at];
  const go = (i: number) => {
    const c = trail[i];
    if (c) setSp((o) => { const n = new URLSearchParams(o); n.set("card", cardKey(c)); return n; }, { replace: true });
  };
  // The next card in the walk that the filter keeps, or -1.
  const nextOn = (d: 1 | -1) => {
    for (let i = at + d; i >= 0 && i < trail.length; i += d) if (on(trail[i]!)) return i;
    return -1;
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]")) return;
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      const i = nextOn(d);
      if (i >= 0) go(i);
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  if (!g) return <p className="text-small text-muted">{notes.isLoading ? "Loading the trail…" : "No notes for this step."}</p>;
  if (!trail.length || !cur) return <p className="text-small text-muted">No cards on the code.</p>;
  const counts = new Map<string, number>();
  for (const c of trail) counts.set(kindOf(c), (counts.get(kindOf(c)) ?? 0) + 1);
  const shown = trail.filter(on);
  const pos = shown.indexOf(cur) + 1;
  const nextI = nextOn(1);
  const toggle = (k: string) => setKinds((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const committed = g.commits.length > 0 && (g.committed ?? g.notes.map((n) => n.id)).includes(cur.id);
  return (
    <div className="space-y-3" data-trail>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by kind">
          {[...counts].map(([k, n]) => (
            <button key={k} onClick={() => toggle(k)} aria-pressed={kinds.has(k)} data-trail-kind={k}
              className={clsx("trail-chip", kinds.size > 0 && !kinds.has(k) && "opacity-50")} data-kind={k}>
              {k} <span className="opacity-70">{n}</span>
            </button>
          ))}
        </div>
        <span className="ml-auto text-control text-muted" data-trail-pos>{pos ? <>card <b className="text-ink">{pos}</b> of {shown.length}</> : `${shown.length} shown`}</span>
        <button className="trail-arrow" onClick={() => { const i = nextOn(-1); if (i >= 0) go(i); }} disabled={nextOn(-1) < 0} aria-label="Previous card (left arrow)"><ArrowLeft className="h-4 w-4" /></button>
        <button className="trail-arrow trail-arrow-next" onClick={() => nextI >= 0 && go(nextI)} disabled={nextI < 0} aria-label="Next card (right arrow)" data-trail-next><ArrowRight className="h-4 w-4" /></button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(220px,300px)_1fr]">
        <nav aria-label="Trail map" className="min-w-0 space-y-2">
          <div className="seg flex" role="group" aria-label="Map view">
            {(["tree", "order"] as const).map((m) => (
              <button key={m} onClick={() => setMap(m)} aria-pressed={map === m} className="seg-item flex-1 capitalize" data-trail-map={m}>{m}</button>
            ))}
          </div>
          {map === "tree" ? (
            <div data-trail-tree>
              {tree.map((d) => (
                <div key={d.dir} className="mb-2">
                  <div className="flex items-center gap-1.5 px-1 py-0.5 font-mono text-small text-muted"><Folder className="h-3.5 w-3.5" aria-hidden />{d.dir}</div>
                  {d.files.map((f) => (
                    <div key={f.path} className="ml-2 border-l border-line pl-2">
                      <button onClick={() => go(trail.indexOf(f.cards[0]!.card))} className="flex w-full items-start gap-2 rounded px-1 py-1 text-left hover:bg-raised" title={f.path}>
                        <span className="trail-square" title="the file's place in review order">{f.n ?? "·"}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-small text-ink">{f.name}</span>
                          {f.why && <span className="block text-small leading-snug text-muted">{f.why}</span>}
                        </span>
                      </button>
                      {f.cards.map(({ card, n }) => <MapCard key={card.id} card={card} n={n} cur={card === cur} dim={!on(card)} onClick={() => go(n - 1)} where={`:${card.line}`} />)}
                    </div>
                  ))}
                </div>
              ))}
              <p className="px-1 text-label text-muted">Square: the file's place in review order. Circle: the card's place on the trail.</p>
            </div>
          ) : (
            <ol data-trail-order>
              {trail.map((c, i) => {
                const label = c.links.find((l) => l.label && trail[i + 1] && [trail[i + 1]!.id, cardKey(trail[i + 1]!)].includes(l.to))?.label;
                return (
                  <li key={c.id}>
                    <MapCard card={c} n={i + 1} cur={c === cur} dim={!on(c)} onClick={() => go(i)} where={`${c.file.slice(c.file.lastIndexOf("/") + 1)}:${c.line}`} />
                    {label && <div className="ml-3 border-l border-dashed border-line py-0.5 pl-3 text-small italic text-muted" data-trail-link>{label}</div>}
                  </li>
                );
              })}
            </ol>
          )}
        </nav>
        <main className="min-w-0 space-y-3">
          <section className="trail-card" data-kind={kindOf(cur)} aria-label="Current card" data-trail-card={cur.id}>
            <div className="flex flex-wrap items-center gap-2 text-small text-muted">
              <KindPill kind={kindOf(cur)} />
              <span>#{at + 1} on the trail</span>
              <span className="font-mono">{cur.file}:{cur.line}</span>
              {cur.stale && <span className="text-warn">line changed since</span>}
            </div>
            <h3 className="mt-1.5 text-section font-semibold leading-snug">{cur.title || cur.anchor}</h3>
            <p className="mt-1 text-body leading-relaxed text-ink/85"><Inline>{cur.text}</Inline></p>
            {nextI >= 0 && (
              <button onClick={() => go(nextI)} className="mt-2 rounded-md border border-accent/30 bg-accent/5 px-2.5 py-1 text-control text-accent hover:bg-accent/10">
                Next on the trail: #{nextI + 1} {trail[nextI]!.title} →
              </button>
            )}
          </section>
          <Peek session={session} step={step} card={cur} committed={committed} repoRoot={g.repoRoot} />
        </main>
      </div>
    </div>
  );
}

function MapCard({ card, n, cur, dim, onClick, where }: { card: Card; n: number; cur: boolean; dim: boolean; onClick: () => void; where: string }) {
  return (
    <button onClick={onClick} aria-current={cur || undefined} data-trail-row={card.id}
      className={clsx("flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-control", cur ? "bg-accent/10 ring-1 ring-accent/40" : "hover:bg-raised", dim && "opacity-40")}>
      <span className={clsx("trail-num", cur && "trail-num-cur")}>{n}</span>
      <span aria-hidden className="kind-dot h-2 w-2 shrink-0 rounded-full" data-kind={kindOf(card)} />
      <span className="min-w-0 flex-1 truncate">{card.title || card.anchor}</span>
      <span className="shrink-0 font-mono text-label text-muted">{where}</span>
    </button>
  );
}

/**
 * The card's file, read-only, scrolled to its line and the line marked: committed cards read the file at the
 * step's last commit, where their lines were placed. VS Code opens the working tree, where that line is now.
 */
export function Peek({ session, step, card, committed, repoRoot }: { session: string; step: string; card: Card; committed: boolean; repoRoot?: string }) {
  const at = committed ? "commit" : "tree";
  const src = useQuery({
    queryKey: ["source", session, step, card.file, at],
    queryFn: () => get<{ text: string }>(`/api/source?s=${enc(session)}&step=${enc(step)}&p=${enc(card.file)}&at=${at}`),
    retry: false,
  });
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity });
  const href = cfg.data && repoRoot && !card.gone ? vscodeHref(cfg.data.vscode, `${repoRoot.replace(/\/$/, "")}/${card.file}`, openLine(card)) : undefined;
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => {
    const l = src.data?.text.split("\n") ?? [];
    if (l.length > 1 && l[l.length - 1] === "") l.pop();
    return l;
  }, [src.data]);
  // Plain lines first; the colours follow once the highlighter has loaded.
  const [painted, setPainted] = useState<{ of: string; lines: string[] } | null>(null);
  const text = src.data?.text;
  useEffect(() => {
    if (text === undefined) return;
    let live = true;
    fileLines(text, card.file).then((l) => { if (live && l) setPainted({ of: text, lines: l }); }).catch(() => {});
    return () => { live = false; };
  }, [text, card.file]);
  const colours = painted && painted.of === text ? painted.lines : null;
  // Scroll inside the peek only, so the page and the card above stay put.
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>("[data-peek-hit]");
    if (box.current && el) box.current.scrollTop = el.offsetTop - box.current.clientHeight / 3;
  }, [lines, card.line, card.file]);
  return (
    <section className="peek" aria-label="Read-only peek" data-peek={card.file}>
      <div className="peek-bar">
        <span className="max-w-[70%] shrink-0 truncate font-mono" title={card.file}>{card.file}</span>
        <span className="peek-tag">read-only{committed ? " · at the step's commit" : ""}</span>
        {href && <a href={href} title={card.now === null ? "This line was rewritten since: opens the file at its top" : undefined} className="ml-auto inline-flex shrink-0 items-center gap-1 hover:underline" data-peek-vscode>{card.now === null ? "Line rewritten since: open file" : "Open in VS Code"} <ExternalLink className="h-3 w-3" /></a>}
      </div>
      <div ref={box} className="peek-body">
        {src.error ? <p className="p-3 text-small">File not found: {card.file}{committed ? " at the step's commit" : ""}.</p>
          : !src.data ? <p className="p-3 text-small">Loading…</p>
          : (
            <pre className="peek-code">
              {lines.map((l, i) => (
                <div key={i} className={clsx("peek-line", i + 1 === card.line && "peek-hit")} data-peek-hit={i + 1 === card.line || undefined}>
                  <span className="peek-n">{i + 1}</span>
                  {colours?.[i] ? <code className="shiki" dangerouslySetInnerHTML={{ __html: colours[i]! }} /> : <code>{l || " "}</code>}
                </div>
              ))}
            </pre>
          )}
      </div>
    </section>
  );
}
