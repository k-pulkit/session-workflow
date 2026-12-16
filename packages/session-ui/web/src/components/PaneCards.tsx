import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { kindOfWeight } from "@shared/guide";
import { enc, get } from "@/lib/api";
import { cardHref, cardKey, isNewCard, linkKey, trailOrder, type Card } from "@/lib/cards";
import { KindPill, useCards, useCardsSeen } from "./Cards";
import { Inline } from "./Markdown";
import type { Placed } from "./StepCode";
import { Peek } from "./Trail";

export const kindOf = (c: Card) => c.kind ?? kindOfWeight(c.weight);
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const same = (a: string, b: string | null) => a.toUpperCase() === b?.toUpperCase();

/** A step's notes as Now reads them, its lines placed on the code; one query for every section that needs them. */
export function useStepNotes(session: string, step: string | null) {
  return useQuery({
    queryKey: ["plan", session, "notes", step],
    queryFn: () => get<Placed | null>(`/api/notes?s=${enc(session)}&step=${enc(step!)}`),
    enabled: !!step,
    refetchInterval: 10_000,
  }).data;
}

/** A code card's lines, in a small read-only window. Nothing for a card on a session document. */
export function CardCode({ session, card, big }: { session: string; card: Card; big?: boolean }) {
  const code = card.in !== "session";
  const g = useStepNotes(session, code ? card.step : null);
  const note = g?.notes.find((n) => n.id === card.id);
  if (!code || !g || !note) return null;
  const committed = g.commits.length > 0 && (g.committed ?? g.notes.map((n) => n.id)).includes(card.id);
  return <div className={big ? "mt-4" : "mt-2"} {...(big ? {} : { "data-pane-peek": true })}><Peek session={session} step={card.step} card={{ ...note, step: card.step }} committed={committed} repoRoot={g.repoRoot} /></div>;
}

/** The cards this one leads to: one in `onPick`'s list opens there, any other on its page. */
export function LeadsTo({ session, card, all, onPick }: { session: string; card: Card; all: Card[]; onPick: (key: string) => boolean }) {
  const to = card.links.flatMap((l) => {
    const c = all.find((x) => cardKey(x).toUpperCase() === linkKey(l.to, card.step).toUpperCase());
    return c ? [{ c, label: l.label || c.title }] : [];
  });
  if (!to.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5" data-leads-to>
      {to.map(({ c, label }) => (
        <Link key={cardKey(c)} to={cardHref(session, c)} state={{ jump: Date.now() }} onClick={(e) => { if (onPick(cardKey(c))) e.preventDefault(); }}
          className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-small font-medium text-accent hover:border-accent/60">
          {label} <ArrowRight className="h-3 w-3" />
        </Link>
      ))}
    </div>
  );
}

/**
 * One card at a time, in the order the agent posted them, walked with ← →. `want` is a card another section
 * asks for (a file's first card). It opens on the first new card, and stays on the card being read when more arrive.
 */
export function CardReader({ session, step, want }: { session: string; step: string; want?: { key: string; at: number } | null }) {
  const all = useCards(session).data;
  const { seen } = useCardsSeen(session, all);
  const list = useMemo(() => trailOrder((all ?? []).filter((c) => same(c.step, step))), [all, step]);
  const [key, setKey] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const at = list.findIndex((c) => cardKey(c) === key);
  useEffect(() => {
    if (at < 0 && list.length) setKey(cardKey(list.find((c) => isNewCard(c, seen)) ?? list[0]!));
  }, [at, list, seen]);
  useEffect(() => {
    // A file row of the step before this one may still be asking: only a card of this step counts.
    if (!want || !list.some((c) => cardKey(c) === want.key)) return;
    setKey(want.key);
    box.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  const i = Math.max(0, at);
  const c = list[i]!;
  const go = (d: 1 | -1) => { const n = list[i + d]; if (n) setKey(cardKey(n)); };
  const pick = (k: string) => { const hit = list.some((x) => cardKey(x) === k); if (hit) setKey(k); return hit; };
  return (
    // The page has its own ← → cards: these keys work only while this section has the focus, and stop here.
    <section ref={box} className="pane-card" data-pane-reader={cardKey(c)} aria-label="Cards of this step" onKeyDown={(e) => {
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.stopPropagation();
      if ((e.target as HTMLElement).closest(".peek-body")) return; // there the keys scroll the code
      e.preventDefault();
      go(e.key === "ArrowRight" ? 1 : -1);
    }}>
      <h3 className="pane-h">
        Cards <span className="t-meta font-normal tabular-nums" data-reader-pos>{i + 1} of {list.length}</span>
        <span className="ml-auto flex gap-1">
          {/* aria-disabled, not disabled: a disabled button drops the focus, and with it the arrow keys. */}
          <button className="pane-arrow" onClick={() => go(-1)} aria-disabled={i === 0} aria-label="Previous card"><ArrowLeft className="h-3.5 w-3.5" /></button>
          <button className="pane-arrow" onClick={() => go(1)} aria-disabled={i === list.length - 1} aria-label="Next card"><ArrowRight className="h-3.5 w-3.5" /></button>
        </span>
      </h3>
      <CardHead session={session} card={c} fresh={isNewCard(c, seen)} placed />
      <CardCode session={session} card={c} />
      <LeadsTo session={session} card={c} all={all ?? []} onPick={pick} />
    </section>
  );
}

/** "jobs/extract.py:26": a code card's line is asked from the step's notes when `placed`, and left out until known. */
export function usePlace(session: string, c: Card, placed = true): string {
  const code = c.in !== "session";
  const at = useStepNotes(session, code && placed ? c.step : null)?.notes.find((x) => x.id === c.id)?.line;
  return code ? (at ? `${c.file}:${at}` : c.file) : `${c.file}:${c.line}`;
}

/**
 * A card's kind, place, title and text. The title opens the card where it lives. /api/cards has a code card's
 * line as it was written; `placed` asks the step's notes where that line is now, and without it no line shows.
 */
function CardHead({ session, card: c, fresh, n, placed }: { session: string; card: Card; fresh: boolean; n?: number; placed: boolean }) {
  const where = base(usePlace(session, c, placed));
  return (
    <>
      <div className="flex items-center gap-2">
        {n !== undefined && <span className="shrink-0 font-mono text-label text-muted" title="Its place in the order the agent posted them">{n}</span>}
        <KindPill kind={kindOf(c)} />
        {fresh && <span className="shrink-0 text-label font-bold text-accent" data-card-fresh>NEW</span>}
        <span className="ml-auto min-w-0 truncate font-mono text-label text-muted" title={`${c.step} · ${c.file}`} data-card-where>{where}</span>
      </div>
      <Link to={cardHref(session, c)} state={{ jump: Date.now() }} title={c.in === "session" ? `Open in ${c.file}` : "Open on Now"} className="mt-1 block text-body font-semibold leading-snug text-ink hover:text-accent" data-card-link={cardKey(c)}>{c.title || c.anchor}</Link>
      {c.text && <div className="mt-0.5 text-small leading-relaxed text-ink/85"><Inline>{c.text}</Inline></div>}
    </>
  );
}

/** How many cards the feed draws at once; earlier ones come on request. */
export const FEED = 40;

/**
 * The session's cards numbered in the order the agent posted them, with the labels picked: kinds, new, one step
 * or all. A filter hides cards and never renumbers them. Both card views use it, so they always agree.
 */
export function useCardFilter(session: string, step: string | null, start: "step" | "all") {
  const data = useCards(session).data;
  const { seen, markSeen } = useCardsSeen(session, data);
  // Opening a card view marks the cards seen, so New means: newer than the mark before this opening.
  const [before, setBefore] = useState(seen);
  const [scope, setScope] = useState(start);
  const [kinds, setKinds] = useState<Set<string>>(new Set());
  const [onlyNew, setOnlyNew] = useState(false);
  useEffect(() => { if (before === null && seen) setBefore(seen); }, [before, seen]);
  // Cards that land while the view is open are seen at once.
  useEffect(() => { markSeen(data); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => trailOrder(data ?? []), [data]);
  const mine = useMemo(() => all.filter((c) => same(c.step, step)), [all, step]);
  // A step with no cards yet: the whole session, so the view is never blank.
  const whole = scope === "all" || !mine.length;
  const list = whole ? all : mine;
  const isNew = (c: Card) => isNewCard(c, before);
  const counts = new Map<string, number>([...kinds].map((k) => [k, 0]));
  for (const c of list) counts.set(kindOf(c), (counts.get(kindOf(c)) ?? 0) + 1);
  const numbered = list.map((c, i) => ({ c, n: i + 1 }));
  return {
    ready: !!data, all, mine, whole, numbered, isNew, scope, setScope, kinds, onlyNew,
    fresh: list.filter(isNew).length,
    counts: [...counts].sort(([a], [b]) => a.localeCompare(b)),
    hits: numbered.filter(({ c }) => (!kinds.size || kinds.has(kindOf(c))) && (!onlyNew || isNew(c))),
    clear: () => { setKinds(new Set()); setOnlyNew(false); },
    flipKind: (k: string) => setKinds((s) => flip(s, k)),
    flipNew: () => setOnlyNew((v) => !v),
  };
}
export type CardFilter = ReturnType<typeof useCardFilter>;

const flip = (s: Set<string>, k: string) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; };

/** The labels: All, New, then each kind with its count. */
export function FilterChips({ f }: { f: CardFilter }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter cards">
      <button className="trail-chip pane-chip" aria-pressed={!f.kinds.size && !f.onlyNew} onClick={f.clear} data-feed-filter="all">All <span className="opacity-70">{f.numbered.length}</span></button>
      {(f.fresh > 0 || f.onlyNew) && <button className="trail-chip pane-chip" aria-pressed={f.onlyNew} onClick={f.flipNew} data-feed-filter="new">New <span className="opacity-70">{f.fresh}</span></button>}
      {f.counts.map(([k, n]) => (
        <button key={k} className={clsx("trail-chip capitalize", f.kinds.size > 0 && !f.kinds.has(k) && "opacity-50")} data-kind={k} aria-pressed={f.kinds.has(k)} onClick={() => f.flipKind(k)} data-feed-filter={k}>{k} <span className="opacity-70">{n}</span></button>
      ))}
    </div>
  );
}

/** "P2/S2 only" or "All steps"; nothing when they are the same cards. */
export function ScopePick({ f, step }: { f: CardFilter; step: string | null }) {
  if (!f.mine.length || f.mine.length === f.all.length) return null;
  return (
    <div className="flex gap-3 text-small" role="group" aria-label="Steps">
      {([["step", `${step} only`], ["all", `All steps (${f.all.length})`]] as const).map(([v, label]) => (
        <button key={v} aria-pressed={f.scope === v} onClick={() => f.setScope(v)} className={f.scope === v ? "font-semibold text-ink" : "text-accent hover:underline"} data-feed-scope={v}>{label}</button>
      ))}
    </div>
  );
}

/** The pane's Cards tab: every card as its own box, its code on request. */
export function CardFeed({ session, step }: { session: string; step: string | null }) {
  const f = useCardFilter(session, step, "step");
  const [max, setMax] = useState(FEED);
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => setMax(FEED), [f.scope]);
  if (!f.ready) return null;
  if (!f.all.length) return <p className="p-3 text-muted">No cards yet. The agent leaves them as it plans, designs and builds.</p>;
  const shown = f.hits.slice(-max);
  return (
    <div className="pb-3" data-card-feed>
      <div className="sticky top-0 z-10 space-y-2 border-b border-line/60 bg-side px-2.5 pb-2 pt-2.5"><FilterChips f={f} /><ScopePick f={f} step={step} /></div>
      <div className="flex flex-col gap-2 px-2.5 pt-2.5">
        {f.hits.length > shown.length && <button className="self-start text-small text-accent hover:underline" onClick={() => setMax((m) => m + FEED)} data-feed-earlier>Show {Math.min(FEED, f.hits.length - shown.length)} earlier</button>}
        {!f.hits.length && <p className="text-muted">No card has these labels.</p>}
        {shown.map(({ c, n }, i) => {
          const k = cardKey(c);
          const isOpen = open.has(k);
          return (
            <div key={k} className="contents">
              {f.whole && c.step !== shown[i - 1]?.c.step && <div className="mt-1 font-mono text-small font-semibold text-muted" data-feed-step={c.step}>{c.step}</div>}
              <article className="pane-card" data-feed-card={k}>
                <CardHead session={session} card={c} fresh={f.isNew(c)} n={n} placed={isOpen} />
                {c.in !== "session" && (
                  <button className="mt-1.5 inline-flex items-center gap-1 text-small text-accent hover:underline" aria-expanded={isOpen} onClick={() => setOpen((s) => flip(s, k))} data-feed-code>
                    {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}{isOpen ? "Hide code" : "Show code"}
                  </button>
                )}
                {isOpen && <CardCode session={session} card={c} />}
              </article>
            </div>
          );
        })}
      </div>
    </div>
  );
}
