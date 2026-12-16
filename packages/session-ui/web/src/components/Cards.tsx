import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ChevronUp, Database, Lightbulb, Scale, Sparkles, StickyNote, UserRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Components } from "react-markdown";
import { Link, useLocation } from "react-router-dom";
import { enc, get } from "@/lib/api";
import { cardHref, cardKey, cutAfter, linkKey, nowCardHref, type Card } from "@/lib/cards";
import { headings } from "@shared/slug";
import { Markdown, StepHref } from "./Markdown";
import { Button, Segmented } from "./ui";

/** Every card of the session (design/cards.md); refreshed while the agent works, as the notes are. */
export function useCards(session: string) {
  return useQuery({ queryKey: ["cards", session], queryFn: () => get<Card[]>(`/api/cards?s=${enc(session)}`), enabled: !!session, refetchInterval: 10_000 });
}

const SEEN_EVENT = "sui:cards-seen";
const seenKey = (session: string) => `sui:cards-seen:${session}`;
const readSeen = (session: string) => { try { return localStorage.getItem(seenKey(session)); } catch { return null; } };

/**
 * When this browser last looked at the session's cards: the write time of the newest card then. The pane's
 * badge and its NEW marks count the cards written after it. With no time yet (a first visit), the newest
 * card now becomes the mark, so only cards written from here on count as new. Every user of the hook hears
 * a mark made by another (opening the Cards tab clears them in the reader).
 */
export function useCardsSeen(session: string, cards: Card[] | undefined) {
  const [seen, setSeen] = useState(() => readSeen(session));
  useEffect(() => {
    setSeen(readSeen(session));
    const on = () => setSeen(readSeen(session));
    window.addEventListener(SEEN_EVENT, on);
    return () => window.removeEventListener(SEEN_EVENT, on);
  }, [session]);
  const markSeen = (list: Card[] | undefined) => {
    const last = (list ?? []).reduce<string | null>((m, c) => (c.at && (!m || c.at > m) ? c.at : m), null);
    if (!last || last === readSeen(session)) return;
    try { localStorage.setItem(seenKey(session), last); } catch { /* private window */ }
    window.dispatchEvent(new Event(SEEN_EVENT));
  };
  useEffect(() => { if (cards && readSeen(session) === null) markSeen(cards); }, [cards, session]); // eslint-disable-line react-hooks/exhaustive-deps
  return { seen, markSeen };
}

/** Shown or hidden for every page, kept per browser (cognitune's Notes on/off). */
const SHOWN_KEY = "session-ui.cards";
const readShown = () => { try { return localStorage.getItem(SHOWN_KEY) !== "off"; } catch { return true; } };

/**
 * The state of the cards on one page (cognitune's GuideView): shown or not, which are folded, the card you
 * are on, and stepping through them in line order. `start` is the page's ?card=; a new value jumps there.
 */
export function useCardView(cards: Card[], start: string | null) {
  const keys = useMemo(() => [...cards].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line).map(cardKey), [cards]);
  const [shown, setShownState] = useState(readShown);
  // Plain notes start folded; a click or fold all / unfold all overrides that per card.
  const [fold, setFold] = useState<Map<string, boolean>>(new Map());
  const [cur, setCur] = useState<string | null>(start);
  const [flash, setFlash] = useState(start ? 1 : 0);
  // The jump last scrolled to: a card drawn anew (new cut points, Cards back on) does not pull the page back.
  const scrolled = useRef(0);
  const setShown = (v: boolean) => {
    setShownState(v);
    try { localStorage.setItem(SHOWN_KEY, v ? "on" : "off"); } catch { /* private window */ }
  };
  const isFolded = (c: Card) => fold.get(cardKey(c)) ?? c.kind === "note";
  const go = (k: string) => {
    setCur(k);
    setFlash((f) => f + 1);
    setFold((m) => new Map(m).set(k, false));
    if (!shown) setShown(true);
  };
  // A card link carries a fresh `jump` in its state, so clicking a link to the card already in the URL
  // (after ← → moved away) still jumps back to it.
  const jump = (useLocation().state as { jump?: number } | null)?.jump;
  useEffect(() => { if (start) go(start); }, [start, jump]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: 1 | -1) => {
    if (!keys.length) return;
    const i = cur ? keys.indexOf(cur) : -1;
    go(keys[i < 0 ? (d > 0 ? 0 : keys.length - 1) : Math.min(keys.length - 1, Math.max(0, i + d))]!);
  };
  // ← → step through the cards, as in cognitune; ignored while typing.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!keys.length || !shown || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });
  return {
    keys, shown, setShown, cur, flash, go, step, isFolded, scrolled,
    pick: (k: string) => setCur(k),
    toggle: (c: Card) => setFold((m) => new Map(m).set(cardKey(c), !isFolded(c))),
    setAll: (folded: boolean) => setFold(new Map(keys.map((k) => [k, folded]))),
    index: cur ? keys.indexOf(cur) : -1,
  };
}
export type CardViewState = ReturnType<typeof useCardView>;

/** The page's card tools: "card 3 of 9" with up and down, fold all, unfold all, and Cards on/off. Nothing without cards. */
export function CardBar({ view }: { view: CardViewState }) {
  const n = view.keys.length;
  if (!n) return null;
  return (
    <div className="flex items-center gap-1" data-card-bar>
      {view.shown && (
        <>
          <span className="px-1 text-small tabular-nums text-muted" data-card-count>{view.index >= 0 ? `card ${view.index + 1} of ${n}` : `${n} ${n === 1 ? "card" : "cards"}`}</span>
          <Button size="sm" variant="ghost" title="Previous card (←)" onClick={() => view.step(-1)} icon={<ChevronUp className="h-3.5 w-3.5" />} />
          <Button size="sm" variant="ghost" title="Next card (→)" onClick={() => view.step(1)} icon={<ChevronDown className="h-3.5 w-3.5" />} />
          <Button size="sm" variant="ghost" title="Fold all cards" onClick={() => view.setAll(true)} icon={<ChevronsDownUp className="h-3.5 w-3.5" />} />
          <Button size="sm" variant="ghost" title="Unfold all cards" onClick={() => view.setAll(false)} icon={<ChevronsUpDown className="h-3.5 w-3.5" />} />
        </>
      )}
      <Segmented value={view.shown ? "on" : "off"} onChange={(v) => view.setShown(v === "on")} options={[
        { value: "on", label: "Cards", title: "Show the agent's cards under their lines" },
        { value: "off", label: "Off", title: "Hide the cards" },
      ]} />
    </div>
  );
}

/**
 * One card, drawn under its block like cognitune's guide note: folded it is one row (kind, title, who);
 * open it adds the text and links to the cards it leads to, in any tab. The card you are on lifts.
 */
export function CardView({ session, card, all, view, where, now }: { session: string; card: Card; all: Card[]; view?: CardViewState; where?: string; now?: boolean }) {
  const href = now ? nowCardHref : cardHref;
  const byKey = new Map(all.map((c) => [cardKey(c), c]));
  const kind = card.kind ?? "core";
  const key = cardKey(card);
  const folded = view?.isFolded(card) ?? false;
  const on = view?.cur === key;
  const box = useRef<HTMLDivElement>(null);
  const flash = on ? view?.flash ?? 0 : 0;
  // Also runs when the card is drawn anew (its tab opened, the file loaded), so a jump lands however late it comes.
  useEffect(() => {
    if (!flash || !view || view.scrolled.current === flash) return;
    view.scrolled.current = flash;
    box.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [flash, view]);
  const Mark = folded ? ChevronRight : ChevronDown;
  return (
    <div
      ref={box}
      id={`card-${key}`}
      data-card={key}
      data-kind={kind}
      data-folded={folded ? "1" : "0"}
      data-focused={on ? "1" : undefined}
      className={clsx("card-v guide-note group my-1.5 ml-10 mr-4 max-w-[44rem] font-sans text-small leading-snug", on && "note-focus", on && flash > 0 && "note-flash", card.stale && "opacity-60")}
      onClickCapture={() => view && view.cur !== key && view.pick(key)}
    >
      <button type="button" aria-expanded={!folded} onClick={() => view?.toggle(card)} title={folded ? "Show this card" : "Fold this card"}
        className={clsx("block w-full px-3 text-left", folded ? "py-1.5" : "pb-0.5 pt-2")}>
        <span className="flex items-center gap-2">
          <KindPill kind={kind} />
          {folded && <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">{card.title}</span>}
          {!folded && <span className="flex-1" />}
          <span className="shrink-0 font-mono text-label text-muted" title="The step that left this card" data-card-step>{card.step}</span>
          {where && <span className="shrink-0 rounded bg-raised px-1.5 font-mono text-label text-muted">{where}</span>}
          {card.who && <span className="shrink-0 text-label text-muted">{card.who}</span>}
          <Mark className="h-3.5 w-3.5 shrink-0 text-muted/70 transition-colors group-hover:text-ink" />
        </span>
        {!folded && <span className="mt-1 block text-body font-semibold leading-snug text-ink">{card.title}</span>}
      </button>
      {!folded && (
        <div className="px-3 pb-2.5">
          <Markdown className="guide-note-text">{card.text}</Markdown>
          {card.stale && <p className="mt-1 text-label text-muted">The line this card was on has changed.</p>}
          {card.links.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {card.links.map((l) => {
                const to = byKey.get(linkKey(l.to, card.step));
                const label = l.label || to?.title || l.to;
                const other = to && (to.file !== card.file || to.in !== card.in) ? ` (${to.file.slice(to.file.lastIndexOf("/") + 1)})` : "";
                return to
                  ? <Link key={l.to} to={href(session, to)} state={{ jump: Date.now() }} className="card-link inline-flex items-center gap-1 rounded-full border border-line bg-bg/70 px-2 py-0.5 text-small font-medium text-accent transition-colors hover:border-accent/60 hover:bg-accent/8">{label}<span className="text-muted">{other}</span> <ArrowRight className="h-3 w-3" /></Link>
                  : <span key={l.to} className="rounded-full border border-dashed border-line px-2 py-0.5 text-small text-muted">{label}</span>;
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const KIND_ICON = { why: Lightbulb, decision: Scale, core: Sparkles, risk: AlertTriangle, data: Database, yours: UserRound, note: StickyNote } as const;

/** A card's kind: a small coloured pill with its icon (design/cards.md § Look). */
export function KindPill({ kind }: { kind: string }) {
  const Icon = KIND_ICON[kind as keyof typeof KIND_ICON] ?? Sparkles;
  return (
    <span className="kind inline-flex shrink-0 items-center gap-1" data-kind={kind}>
      <Icon className="h-3 w-3" aria-hidden />{kind}
    </span>
  );
}

/** Scrolls to the card named by `key` once it is on the page. */
export function useScrollToCard(key: string | null, ready: boolean) {
  useEffect(() => {
    if (!key || !ready) return;
    const t = setTimeout(() => document.getElementById(`card-${key}`)?.scrollIntoView({ block: "center" }), 80);
    return () => clearTimeout(t);
  }, [key, ready]);
}

/**
 * A session markdown file read whole, its cards right under the block each one's line is in (cognitune's
 * notes inside the code). `offset` is the line the text starts at in its file, for a part of a file.
 */
export function InlineDoc({ session, text, cards, all, view, offset = 0, now, components, anchors, className, stepHref }: {
  session: string; text: string; cards: Card[]; all: Card[]; view: CardViewState; offset?: number; now?: boolean;
  components?: Components; anchors?: boolean; className?: string;
  /** Plan files: where the step on a file line opens. */
  stepHref?: (line: number) => string;
}) {
  const shown = view.shown ? cards : [];
  const parts = useMemo(() => cutAfter(text, shown.map((c) => c.line - offset)), [text, shown, offset]);
  // Heading ids from the whole text, so a repeated heading gets the same -1 suffix as the topic list links to.
  const heads = useMemo(() => (anchors ? headings(text) : []), [anchors, text]);
  return (
    <div data-inline-doc className="space-y-[0.9em]" style={{ fontSize: "var(--read-size)" }}>
      {parts.map((p, i) => {
        // A card belongs to the part its line falls in; one past the end (the file shrank) goes under the last.
        const mine = shown.filter((c) => {
          const r = c.line - offset;
          return (i === 0 || r >= p.from) && (i === parts.length - 1 || r < parts[i + 1]!.from);
        }).sort((a, b) => a.line - b.line);
        return (
          <div key={p.from} data-from={offset + p.from}>
            {p.text.trim() && (
              <StepHref.Provider value={stepHref ? (l) => stepHref(offset + p.from - 1 + l) : null}>
                <Markdown lineData className={className} components={components} anchors={anchors && new Map(heads.map((h) => [h.line - p.from + 1, h.slug]))}>{p.text}</Markdown>
              </StepHref.Provider>
            )}
            {mine.length > 0 && <div className="cards-under">{mine.map((c) => <CardView key={cardKey(c)} session={session} card={c} all={all} view={view} now={now} />)}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** The step's cards that sit in the session's documents, for Now's Cards tab; a click opens the document at the card. */
export function StepCards({ session, step, focus }: { session: string; step: string | null; focus?: string | null }) {
  const q = useCards(session);
  const mine = (q.data ?? []).filter((c) => c.in === "session" && c.step.toUpperCase() === step?.toUpperCase());
  if (!mine.length) return null;
  return (
    <section data-step-cards>
      <h3 className="text-section font-semibold">In the documents</h3>
      <ul className="mt-1.5">
        {mine.map((c) => (
          <li key={cardKey(c)}>
            <Link to={nowCardHref(session, c)} state={{ jump: Date.now() }} data-card-link={cardKey(c)} data-kind={c.kind ?? "core"} title={`${c.kind ?? "core"} · ${c.file}`}
              className={clsx("row-hover -mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 text-[14px]", focus === cardKey(c) && "bg-sel")}>
              <KindPill kind={c.kind ?? "core"} />
              <span className="min-w-0 flex-1 truncate text-ink">{c.title}</span>
              <span className="shrink-0 font-mono text-small text-muted">{c.file.slice(c.file.lastIndexOf("/") + 1)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
