import type { GuideNote } from "@shared/guide";
import { filePath, sessionPath } from "./api";

/** A card as /api/cards sends it: a note with its step ("P15/S1"). */
export type Card = GuideNote & { step: string };

/** A card's key across the session: "P15-S1#n2", the form a cross-step link uses. */
export const cardKey = (c: { step: string; id: string }) => `${c.step.replace("/", "-")}#${c.id}`;

/** The key a link names: "n3" is in the card's own step, "P15-S2#n1" in another. */
export const linkKey = (to: string, step: string) => (to.includes("#") ? to.toUpperCase().replace(/#N/, "#n") : `${step.replace("/", "-")}#${to}`);

const idNum = (id: string) => Number(/\d+/.exec(id)?.[0] ?? 0);

/**
 * The session's cards in the order the agent wrote them: by write time, then by id number, since one note
 * call stamps all its cards with the same time. Cards with no time (old notes) come first.
 */
export function trailOrder(cards: Card[]): Card[] {
  return [...cards].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "") || idNum(a.id) - idNum(b.id));
}

/** Written after `seen`, the time the Cards tab was last opened; nothing is new before the first open. */
export const isNewCard = (c: Card, seen: string | null) => !!seen && !!c.at && c.at > seen;

/**
 * One step's walk: the agent's `route` when it gave one (ids it no longer has are skipped), then every
 * card the route leaves out, in write order.
 */
export function stepTrail(cards: Card[], route: string[] = []): Card[] {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const first = [...new Set(route)].flatMap((id) => byId.get(id) ?? []);
  const inRoute = new Set(first.map((c) => c.id));
  return [...first, ...trailOrder(cards.filter((c) => !inRoute.has(c.id)))];
}

/** A folder of the trail's tree: its files in review order, each with its cards and their trail places. */
export interface TrailDir {
  dir: string;
  files: { path: string; name: string; n: number | null; why: string; cards: { card: Card; n: number }[] }[];
}

/**
 * The trail as a tree (the canvas's Tree map): folders, then files in the notes' review `order` (its place
 * is `n`; a file the order leaves out comes after, with none), then each file's cards in trail order.
 * Folders come in the order of their first file.
 */
export function trailTree(trail: Card[], order: { file: string; why: string }[] = []): TrailDir[] {
  const place = new Map(order.map((o, i) => [o.file, { n: i + 1, why: o.why }]));
  const files = new Map<string, TrailDir["files"][number]>();
  trail.forEach((card, i) => {
    let f = files.get(card.file);
    if (!f) {
      const at = place.get(card.file);
      f = { path: card.file, name: card.file.slice(card.file.lastIndexOf("/") + 1), n: at?.n ?? null, why: at?.why ?? "", cards: [] };
      files.set(card.file, f);
    }
    f.cards.push({ card, n: i + 1 });
  });
  const sorted = [...files.values()].sort((a, b) => (a.n ?? Infinity) - (b.n ?? Infinity) || a.cards[0]!.n - b.cards[0]!.n);
  const dirs = new Map<string, TrailDir>();
  for (const f of sorted) {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1) : "./";
    if (!dirs.has(dir)) dirs.set(dir, { dir, files: [] });
    dirs.get(dir)!.files.push(f);
  }
  return [...dirs.values()];
}

/** Where a card opens on Now: its step, with the tab that holds it picked from the card. */
export const nowCardHref = (session: string, c: Card) => `${sessionPath(session, "now")}?step=${encodeURIComponent(c.step)}&card=${encodeURIComponent(cardKey(c))}`;

/** Where a card opens on the Cards tab. */
export const cardsHref = (session: string, c: Card) => `${sessionPath(session, "cards")}?card=${encodeURIComponent(cardKey(c))}`;

/** Where a session file is read: its doc tab (Plan, Implementation, a Design topic, Overview), else the Files page. */
export function docHref(session: string, file: string): string {
  if (file === "Plan.md") return sessionPath(session, "plan");
  if (file === "PlanDone.md") return `${sessionPath(session, "plan")}?done=1`;
  if (file === "Implementation.md") return sessionPath(session, "implementation");
  if (file === "ImplementationDone.md") return `${sessionPath(session, "implementation")}?done=1`;
  if (file === "Session.md") return sessionPath(session, "overview");
  if (/^design\/.+\.md$/.test(file)) return `${sessionPath(session, "design")}?topic=${encodeURIComponent(file)}`;
  return filePath(session, file);
}

/** Where a card opens: its doc tab scrolled to it, or the step's Now page for a code card. */
export function cardHref(session: string, c: Card): string {
  if (c.in !== "session") return nowCardHref(session, c);
  const to = docHref(session, c.file);
  return `${to}${to.includes("?") ? "&" : "?"}card=${encodeURIComponent(cardKey(c))}`;
}

const ITEM = /^(\s*)([-*+]|\d+[.)])\s/;
const FENCE = /^\s*(```|~~~)/;
const HEAD = /^#{1,6}\s/;

/**
 * Cuts markdown right after the block that holds each line in `at` (1-based), so a card can sit under its
 * block the way cognitune draws a note under its line. A block is a heading, a whole fenced code block, a
 * top-level list item with its nested lines, or a run of non-blank lines (paragraph, table, quote).
 */
export function cutAfter(text: string, at: number[]): { from: number; text: string }[] {
  const lines = text.split("\n");
  const n = lines.length;
  const fenceEnd: number[] = new Array(n).fill(-1); // for a line in a fence: the index of its closing line
  for (let i = 0; i < n; i++) {
    if (!FENCE.test(lines[i]!)) continue;
    let j = i + 1;
    while (j < n && !FENCE.test(lines[j]!)) j++;
    for (let k = i; k <= Math.min(j, n - 1); k++) fenceEnd[k] = Math.min(j, n - 1);
    i = j;
  }
  const blank = (i: number) => !lines[i]!.trim() && fenceEnd[i]! < 0;
  const top = (i: number) => fenceEnd[i]! < 0 && ITEM.exec(lines[i]!)?.[1] === "";
  const endOf = (i: number): number => {
    if (fenceEnd[i]! >= 0) return fenceEnd[i]!;
    if (HEAD.test(lines[i]!) || blank(i)) return i;
    let a = i;
    while (a > 0 && !blank(a - 1) && !HEAD.test(lines[a - 1]!) && !top(a)) a--;
    let b = i;
    for (;;) {
      while (b + 1 < n && !blank(b + 1) && !HEAD.test(lines[b + 1]!) && !(top(a) && top(b + 1))) b = fenceEnd[b + 1]! >= 0 ? fenceEnd[b + 1]! : b + 1;
      // A list item's body can go on after a blank line, indented (a second paragraph, a fenced command).
      let k = b + 1;
      while (k < n && blank(k)) k++;
      if (!top(a) || k >= n || k === b + 1 || !/^\s/.test(lines[k]!)) return b;
      b = fenceEnd[k]! >= 0 ? fenceEnd[k]! : k;
    }
  };
  const cuts = [...new Set(at.filter((l) => l >= 1).map((l) => (l > n ? n - 1 : endOf(l - 1))))].sort((x, y) => x - y);
  const out: { from: number; text: string }[] = [];
  let s = 0;
  for (const c of cuts) {
    out.push({ from: s + 1, text: lines.slice(s, c + 1).join("\n") });
    s = c + 1;
  }
  if (s < n) out.push({ from: s + 1, text: lines.slice(s).join("\n") });
  return out;
}
