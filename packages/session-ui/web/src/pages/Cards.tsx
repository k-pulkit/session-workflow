import clsx from "clsx";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, FileText, FolderOpen, Layers } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CardCode, FilterChips, kindOf, LeadsTo, ScopePick, useCardFilter, usePlace, useStepNotes, type CardFilter } from "@/components/PaneCards";
import { KindPill } from "@/components/Cards";
import { Inline } from "@/components/Markdown";
import { useSession } from "@/components/SessionLayout";
import { useShownStep } from "@/components/SessionPane";
import { Empty } from "@/components/ui";
import { cardHref, cardKey, type Card } from "@/lib/cards";
import { useWide } from "@/lib/wide";

type Row = { c: Card; n: number };

/** The session's cards: labels on top, all of them in posting order on the left, the open one large with its code. */
export function CardsPage() {
  const session = useSession();
  // Another session is another page: its own labels, its own "new" mark.
  return <CardsView key={session} session={session} />;
}

function CardsView({ session }: { session: string }) {
  const { id: step } = useShownStep(session);
  const f = useCardFilter(session, step, "all");
  const [sp, setSp] = useSearchParams();
  const wide = useWide(700);
  const roomy = useWide(1240); // room for a third column; below it the glance goes under the card
  const want = sp.get("card");
  const go = (c: Card) => setSp((o) => { const n = new URLSearchParams(o); n.set("card", cardKey(c)); return n; }, { replace: true });
  // The open card: the one in the address, else the first new one, else the first of the step the pane is about.
  // That first pick holds, so a card posted while you read never takes its place.
  const [held, setHeld] = useState<string | null>(null);
  const at = (k: string | null) => (k ? f.all.find((c) => cardKey(c).toUpperCase() === k.toUpperCase()) : undefined);
  const cur = at(want) ?? at(held) ?? f.hits.find(({ c }) => f.isNew(c))?.c ?? f.mine[0] ?? f.all[0];
  const curKey = cur && cardKey(cur);
  useEffect(() => { if (curKey) setHeld(curKey); }, [curKey]);
  // Its place among all cards, so ← → work from it also when the labels hide it.
  const order = cur ? f.all.indexOf(cur) : -1;
  const prev = [...f.hits].reverse().find(({ c }) => f.all.indexOf(c) < order);
  const next = f.hits.find(({ c }) => f.all.indexOf(c) > order);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || t.closest?.("input, textarea, select, [contenteditable], .peek-body")) return;
      const to = e.key === "ArrowRight" ? next : e.key === "ArrowLeft" ? prev : undefined;
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      if (to) go(to.c);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });
  if (!f.ready) return null;
  if (!cur) return <div className="page"><Empty icon={<Layers />} title="No cards yet">The agent leaves a card where a choice, a risk or the main logic needs a word: in the plan, the design and the code.</Empty></div>;
  const reader = <Reader key={cardKey(cur)} session={session} card={cur} f={f} prev={prev} next={next} go={go} />;
  const list = <CardList f={f} cur={cur} go={go} own={wide} />;
  const mates = f.hits.filter(({ c }) => c.step === cur.step);
  const third = roomy && mates.length > 1; // a lone card has nothing to glance at: the reader takes the room
  const glance = mates.length > 1 && <Glance rows={mates} cur={cur} go={go} column={third} />;
  return (
    <div className={clsx("mx-auto flex w-full max-w-[var(--page-width)] flex-col px-4 pt-4 lg:px-8", wide ? "h-full" : "pb-16")} data-cards-page>
      <h1 className="sr-only">Cards</h1>
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2"><FilterChips f={f} /><span className="flex-1" /><ScopePick f={f} step={step} /></div>
      {wide
        ? <div data-card-columns={third ? 3 : 2} className={clsx("grid min-h-0 flex-1 gap-4 pb-4", third ? "grid-cols-[clamp(15rem,21%,21rem)_minmax(0,1fr)_clamp(15rem,20%,20rem)]" : "grid-cols-[clamp(13.5rem,30%,23rem)_minmax(0,1fr)]")}>{list}<div key={cardKey(cur)} className="min-h-0 overflow-y-auto pb-8" data-card-scroll>{reader}{!third && glance}</div>{third && glance}</div>
        : <div className="flex flex-col gap-4">{reader}{list}</div>}
    </div>
  );
}

/** The list, folded by step in the order the steps got their first card; the open card's step is unfolded. */
function CardList({ f, cur, go, own }: { f: CardFilter; cur: Card; go: (c: Card) => void; own: boolean }) {
  const [folds, setFolds] = useState<Map<string, boolean>>(new Map());
  const box = useRef<HTMLElement>(null);
  const key = cardKey(cur);
  const folded = folds.get(cur.step) === false; // its rows are drawn only after the unfold below
  // The open card's step unfolds when the reader gets there, also one the user had folded.
  useEffect(() => { setFolds((m) => (m.get(cur.step) === false ? new Map(m).set(cur.step, true) : m)); }, [cur.step, key]);
  // Only a list with its own scroll follows the open card: on a phone this would pull the page off the card.
  useEffect(() => { if (own) box.current?.querySelector("[data-card-row][aria-current]")?.scrollIntoView?.({ block: "nearest" }); }, [key, f.hits.length, f.scope, folded, own]);
  const groups = new Map<string, Row[]>();
  for (const r of f.hits) groups.set(r.c.step, [...(groups.get(r.c.step) ?? []), r]);
  const one = groups.size === 1;
  return (
    <nav ref={box} className={clsx("card max-h-full min-h-0 overflow-y-auto p-2", own && "self-start")} aria-label="All cards">
      {!f.hits.length && <p className="p-2 text-body text-muted">No card has these labels.</p>}
      {[...groups].map(([step, rows]) => {
        const open = one || (folds.get(step) ?? step === cur.step);
        return (
          <section key={step} data-card-step-group={step}>
            {!one && (
              <button className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-small hover:bg-raised" aria-expanded={open} onClick={() => setFolds((m) => new Map(m).set(step, !open))}>
                {open ? <ChevronDown className="h-3.5 w-3.5 text-muted" /> : <ChevronRight className="h-3.5 w-3.5 text-muted" />}
                <span className="font-mono font-semibold">{step}</span><span className="text-muted">{rows.length} {rows.length === 1 ? "card" : "cards"}</span>
              </button>
            )}
            {open && rows.map(({ c, n }) => {
              const on = c === cur;
              return (
                <button key={cardKey(c)} onClick={() => go(c)} aria-current={on || undefined} data-card-row={cardKey(c)}
                  className={clsx("block w-full rounded-md px-2 py-1.5 text-left", on ? "bg-sel ring-1 ring-accent/40" : "hover:bg-raised")}>
                  <span className="flex items-center gap-2">
                    <span className="min-w-[1.2rem] shrink-0 font-mono text-label text-muted">{n}</span>
                    <KindPill kind={kindOf(c)} />
                    {f.isNew(c) && <span className="text-label font-bold text-accent">NEW</span>}
                    <span className="ml-auto min-w-0 truncate font-mono text-label text-muted" title={c.file}>{c.file.slice(c.file.lastIndexOf("/") + 1)}</span>
                  </span>
                  <span className={clsx("mt-0.5 block truncate pl-7 text-body", on ? "font-semibold text-ink" : "text-ink/90")} title={c.title}>{c.title || c.anchor}</span>
                </button>
              );
            })}
          </section>
        );
      })}
    </nav>
  );
}

/** The open card's step at a glance: each card with its text, in posting order, as the labels allow. */
function Glance({ rows, cur, go, column }: { rows: Row[]; cur: Card; go: (c: Card) => void; column: boolean }) {
  const box = useRef<HTMLElement>(null);
  const key = cardKey(cur);
  // Into view when it is out of it; a card you clicked stays under the pointer.
  useEffect(() => {
    const el = column ? box.current?.querySelector("[aria-current]") : null;
    if (!el) return;
    const [r, b] = [el.getBoundingClientRect(), box.current!.getBoundingClientRect()];
    if (r.top < b.top || r.bottom > b.bottom) el.scrollIntoView?.({ block: "center" });
  }, [key, column]);
  return (
    <aside ref={box} className={clsx(column ? "min-h-0 overflow-y-auto pr-1" : "mt-5")} aria-label={`${cur.step} at a glance`} data-card-glance>
      <h2 className="mb-2 text-small text-muted"><span className="font-mono font-semibold text-ink">{cur.step}</span> at a glance</h2>
      <div className={clsx("grid gap-2", !column && "sm:grid-cols-2")}>
        {rows.map(({ c, n }) => {
          const on = c === cur;
          return (
            <button key={cardKey(c)} onClick={() => go(c)} aria-current={on || undefined} data-glance-card={cardKey(c)}
              className={clsx("block w-full rounded-lg border px-3 py-2.5 text-left", on ? "border-accent/50 bg-sel" : "border-line bg-panel hover:border-accent/50")}>
              <span className="flex items-center gap-2"><KindPill kind={kindOf(c)} /><span className="ml-auto font-mono text-label text-muted">{n}</span></span>
              <span className="mt-1 block text-body font-semibold leading-snug text-ink">{c.title || c.anchor}</span>
              {c.text && <span className="mt-0.5 line-clamp-3 text-small leading-relaxed text-muted">{c.text.replace(/[`*]/g, "")}</span>}
            </button>
          );
        })}
      </div>
    </aside>
  );
}

const TREE_ROWS = 6;
const JOINED_MAX = 28;

/** The tree's rows: one per folder, or for a long path the middle folders joined in one ("x/y/z"), cut with "…" when that is long too. */
export function treeRows(parts: string[]): string[] {
  if (parts.length <= TREE_ROWS) return parts;
  const mid = parts.slice(2, -2);
  const whole = mid.join("/");
  return [parts[0]!, parts[1]!, whole.length <= JOINED_MAX || mid.length < 4 ? whole : `${mid[0]}/${mid[1]}/…/${mid.at(-1)}`, ...parts.slice(-2)];
}

/** Where the card's file is, as a file tree with only the folders that lead to it. `root` is the repo's or the session's name. */
export function PathTree({ root, file, line }: { root?: string; file: string; line?: string }) {
  const parts = treeRows([...(root ? [root] : []), ...file.split("/").filter(Boolean)]);
  return (
    <ul className="font-mono text-small leading-none" aria-label={`Where ${file} is`} data-path-tree>
      {parts.map((p, i) => {
        const last = i === parts.length - 1;
        return (
          <li key={i} className="flex h-[1.6rem] items-center" title={last || p.includes("/") ? file : undefined}>
            {Array.from({ length: i }, (_, k) => <span key={k} aria-hidden className={clsx("h-full shrink-0 border-r border-line", k ? "w-4" : "w-[0.8rem]")} />)}
            <span className={clsx("flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1", i > 0 && "ml-1", last ? "bg-sel font-semibold text-ink" : "text-muted")}>
              {last ? <FileText className="h-3.5 w-3.5 shrink-0 text-accent" /> : <FolderOpen className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{p}</span>{last && line && <span className="shrink-0 font-normal text-muted">line {line}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Reader({ session, card: c, f, prev, next, go }: { session: string; card: Card; f: CardFilter; prev?: Row; next?: Row; go: (c: Card) => void }) {
  const row = f.numbered.find((r) => r.c === c);
  const doc = c.in === "session";
  const line = /:(\d+)$/.exec(usePlace(session, c))?.[1];
  const repo = useStepNotes(session, doc ? null : c.step)?.repoRoot?.replace(/\/$/, "").split("/").pop();
  return (
    <article className="card p-5 sm:p-6" data-card-reader={cardKey(c)} aria-label="Open card">
      <div className="flex items-center gap-3 text-small text-muted">
        <span data-card-pos>{row ? <>Card <b className="text-ink">{row.n}</b> of {f.numbered.length}</> : "Not in this step"}</span>
        <span className="font-mono">{c.step}</span>
        {c.who && <span>{c.who}</span>}
        <span className="ml-auto flex gap-1.5">
          <button className="trail-arrow" onClick={() => prev && go(prev.c)} aria-disabled={!prev} aria-label="Previous card"><ArrowLeft className="h-4 w-4" /></button>
          <button className="trail-arrow trail-arrow-next" onClick={() => next && go(next.c)} aria-disabled={!next} aria-label="Next card"><ArrowRight className="h-4 w-4" /></button>
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-start gap-x-8 gap-y-3">
        <div className="min-w-[min(100%,17rem)] flex-1">
          <KindPill kind={kindOf(c)} />
          <h2 className="mt-2 text-section font-semibold leading-snug">{c.title || c.anchor}</h2>
          {c.text && <div className="mt-1.5 max-w-[75ch] text-[15px] leading-relaxed text-ink/85"><Inline>{c.text}</Inline></div>}
        </div>
        <div className="min-w-0 max-w-full"><PathTree root={doc ? session : repo} file={c.file} line={line} /></div>
      </div>
      <CardCode session={session} card={c} big />
      <LeadsTo session={session} card={c} all={f.all} onPick={(k) => { const to = f.all.find((x) => cardKey(x) === k); if (to) go(to); return !!to; }} />
      <Link to={cardHref(session, c)} state={{ jump: Date.now() }} className="mt-3 inline-block text-body text-accent hover:underline">{c.in === "session" ? `Read it in ${c.file}` : "See its step on Now"} →</Link>
    </article>
  );
}
