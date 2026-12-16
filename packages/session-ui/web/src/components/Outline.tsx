import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { headings } from "@shared/slug";

export interface OutlineItem { line: number; label: string; num?: string; depth: number }

const PHASE = /^Phase\s+(\d+)\s*[—–-]\s*(.+)$/;
const STEP = /^(?:\d{4}-\d{2}-\d{2}\s*[—–-]\s*)?Phase\s+(\d+)\s*\/\s*Steps?\s+([\w.-]+)\s*(?:\[[\w+-]+\])?\s*[—–-]\s*(.+)$/;

/** A long file's sections: its ## headings, with the ### ones under them while there are few. Under three sections is no outline. */
export function outlineOf(text: string): OutlineItem[] {
  const hs = headings(text).filter((h) => h.depth === 2 || h.depth === 3);
  const top = hs.filter((h) => h.depth === 2);
  const list = (top.length > 2 ? top : hs).map((h) => {
    const st = STEP.exec(h.text);
    const ph = PHASE.exec(h.text);
    return { line: h.line, depth: h.depth, ...(st ? { num: `${st[1]}.${st[2]}`, label: st[3]! } : ph ? { num: ph[1]!, label: ph[2]! } : { label: h.text }) };
  });
  return list.length > 2 ? list : [];
}

/** Every drawn block by the file line it starts on (InlineDoc's parts carry their first line). */
export function blocksByLine(): Map<number, HTMLElement> {
  const out = new Map<number, HTMLElement>();
  for (const part of document.querySelectorAll<HTMLElement>("[data-inline-doc] [data-from]")) {
    const from = Number(part.dataset.from);
    for (const el of part.querySelectorAll<HTMLElement>("[data-ls]")) {
      const at = from + Number(el.dataset.ls) - 1;
      if (!out.has(at)) out.set(at, el);
    }
  }
  return out;
}

/** True while `ref`'s box is at least `px` wide, so the outline goes when the side pane takes the room. */
export function useRoom(px: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(true);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return; // jsdom has none
    const ro = new ResizeObserver(([e]) => setRoom(e!.contentRect.width >= px));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [px]);
  return { ref, room };
}

/** The sections beside the text; the one being read is marked, a click scrolls to it. */
export function Outline({ items, onPick }: { items: OutlineItem[]; onPick: (line: number) => void }) {
  const [at, setAt] = useState(items[0]?.line);
  const box = useRef<HTMLElement>(null);
  const key = useMemo(() => items.map((i) => i.line).join(), [items]);
  useEffect(() => {
    const page = document.getElementById("page-scroll");
    if (!page) return;
    let frame = 0;
    let blocks = blocksByLine();
    const look = () => {
      frame = 0;
      if (items.some((i) => !blocks.get(i.line)?.isConnected)) blocks = blocksByLine();
      const edge = page.getBoundingClientRect().top + 140;
      let on = items[0]?.line;
      for (const i of items) if ((blocks.get(i.line)?.getBoundingClientRect().top ?? Infinity) <= edge) on = i.line;
      // At the very end the last section may be too short to reach the top.
      if (page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2) on = items[items.length - 1]?.line;
      setAt(on);
    };
    const on = () => { frame ||= requestAnimationFrame(look); };
    page.addEventListener("scroll", on, { passive: true });
    on(); // another file in the same place: its own first section
    return () => { page.removeEventListener("scroll", on); cancelAnimationFrame(frame); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // A long outline scrolls on its own: keep the marked row in view.
  useEffect(() => {
    const nav = box.current;
    const row = nav?.querySelector<HTMLElement>("[aria-current]");
    if (!nav || !row || nav.scrollHeight <= nav.clientHeight) return;
    const y = row.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    if (y < 0 || y > nav.clientHeight - 40) nav.scrollTop += y - nav.clientHeight / 3;
  }, [at]);
  return (
    <nav ref={box} className="doc-outline" aria-label="On this page" data-outline>
      {items.map((i) => (
        <button key={i.line} onClick={() => { onPick(i.line); setAt(i.line); }} aria-current={i.line === at ? "true" : undefined} title={i.label}
          className={clsx("flex w-full gap-2 rounded-md py-1 pr-2 text-left text-control leading-snug", i.depth === 3 ? "pl-5" : "pl-2",
            i.line === at ? "bg-sel font-medium text-ink" : "text-muted hover:text-ink")}>
          {i.num && <span className="shrink-0 tabular-nums">{i.num}</span>}
          <span className="line-clamp-2 min-w-0">{i.label}</span>
        </button>
      ))}
    </nav>
  );
}
