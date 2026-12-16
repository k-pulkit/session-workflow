import { useQueries, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import type { DesignEntry } from "@shared/design";
import type { Step } from "@shared/plan";
import { anchorText, headings } from "@shared/slug";
import { enc, get, type FileRes } from "@/lib/api";
import { cardKey, docHref, type Card } from "@/lib/cards";
import { stepDesignLinks } from "@/lib/designSlice";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { CardBar, InlineDoc, StepCards, useCards, useCardView, type CardViewState } from "./Cards";
import { StepFiles, useStepFiles } from "./StepCode";
import { TrailView } from "./Trail";

/** One tab of the step's documents: a session file (with the part that is about this step) or a code file. */
export interface DocTab { file: string; code: boolean; from?: number; anchor?: string }

/**
 * The lines of `text` that are about one place: from the heading at or above `line` (or the heading whose
 * slug is `anchor`) to the next heading of the same depth or above. The whole file when neither finds one.
 */
export function sliceText(text: string, at: { line?: number; anchor?: string }): { from: number; text: string } {
  const lines = text.split("\n");
  const heads = headings(text).map((x) => ({ i: x.line - 1, depth: x.depth, slug: x.slug }));
  let h = at.anchor ? heads.find((x) => x.slug === anchorText(at.anchor!).toLowerCase()) : undefined;
  if (!h && at.line) h = [...heads].reverse().find((x) => x.i < at.line!);
  if (!h) return { from: 1, text };
  const end = heads.find((x) => x.i > h!.i && x.depth <= h!.depth);
  return { from: h.i + 1, text: lines.slice(h.i, end ? end.i : lines.length).join("\n") };
}

/** The step's tabs: its Implementation entry, its design sections, its plan line, any other file its cards sit on, then the cards. */
export function docTabs(step: Step, planFile: string, entry: { file: string; line: number } | undefined, cards: Card[]): DocTab[] {
  const tabs: DocTab[] = [];
  if (entry) tabs.push({ file: entry.file, code: false, from: entry.line });
  for (const l of stepDesignLinks(step)) if (!tabs.some((t) => t.file === l.path)) tabs.push({ file: l.path, code: false, anchor: l.anchor });
  tabs.push({ file: planFile, code: false, from: step.line });
  for (const c of cards) if (c.in === "session" && !tabs.some((t) => !t.code && t.file === c.file)) tabs.push({ file: c.file, code: false, from: c.line });
  // The step's cards share one tab: one tab per code file would be a wall of tabs.
  if (cards.length) tabs.push({ file: "Code", code: true });
  return tabs;
}

/** A tab's name: "Implementation", "Plan", "Design: extract"; the file itself is in the tooltip. */
export const tabLabel = (file: string) => {
  const name = file.slice(file.lastIndexOf("/") + 1).replace(/\.md$/, "");
  return file.startsWith("design/") ? `Design: ${name}` : name.replace(/Done$/, "");
};

/** An Implementation part without its "## Phase 2 / Step 1 [build] — title" line, which Now's step card already shows. */
export function withoutStepHeading(part: { from: number; text: string }): { from: number; text: string } {
  const cut = /^##\s+(?:\d{4}-\d{2}-\d{2}\s*[—–-]\s*)?Phase\s+\d+\s*\/\s*Step\s[^\n]*\n+/.exec(part.text);
  return cut ? { from: part.from + cut[0].split("\n").length - 1, text: part.text.slice(cut[0].length) } : part;
}

/** A session file's part for this step, read with its cards in place. */
function SessionDoc({ session, tab, cards, all, view }: { session: string; tab: DocTab; cards: Card[]; all: Card[]; view: CardViewState }) {
  const q = useQuery({ queryKey: ["file", session, tab.file], queryFn: () => get<FileRes>(`/api/file?s=${enc(session)}&p=${enc(tab.file)}`) });
  if (q.error) return <p className="text-small text-muted">No file {tab.file} in this session.</p>;
  if (!q.data) return <p className="text-small text-muted">Loading {tab.file}…</p>;
  const part = sliceText(q.data.text, { line: tab.from, anchor: tab.anchor });
  const last = part.from + part.text.split("\n").length - 1;
  const mine = cards.filter((c) => c.line >= part.from && c.line <= last);
  const body = withoutStepHeading(part);
  return <InlineDoc session={session} text={body.text} offset={body.from - 1} cards={mine} all={all} view={view} now />;
}

const FILES_TAB = "files";

/** Now's document card: the step's part of each doc as tabs with its cards in place, then its changed files and its cards. */
export function StepDoc({ session, step, planFile, entry, live, card }: { session: string; step: Step; planFile: string; entry?: DesignEntry & { file: string }; live: boolean; card?: string | null }) {
  const [sp, setSp] = useSearchParams();
  const all = useCards(session).data ?? [];
  const id = `P${step.phase}/S${step.step}`.toUpperCase();
  const mine = all.filter((c) => c.step.toUpperCase() === id);
  const tabs = docTabs(step, planFile, entry && { file: entry.file, line: entry.line }, mine);
  const focus = sp.get("card");
  const focusCard = focus ? mine.find((c) => cardKey(c) === focus) : undefined;
  // The Alt shortcuts name a tab by what it is ("cards", "design"), not by its file.
  const short = { cards: tabs.find((t) => t.code), implementation: entry ? tabs[0] : undefined, design: tabs.find((t) => t.file.startsWith("design/")), plan: tabs.find((t) => t.file === planFile) }[sp.get("tab") ?? ""];
  const keyOf = (t: DocTab) => `${t.code ? "code:" : ""}${t.file}`;
  const want = (short ? keyOf(short) : sp.get("tab")) ?? (focusCard ? (focusCard.in === "session" ? focusCard.file : "code:Code") : null);
  // Each doc tab shows only the step's part of its file, so it counts and steps through only the cards in that part.
  const texts = useQueries({ queries: tabs.map((t) => ({ queryKey: ["file", session, t.file], queryFn: () => get<FileRes>(`/api/file?s=${enc(session)}&p=${enc(t.file)}`), enabled: !t.code })) });
  const range = (t: DocTab) => {
    const text = texts[tabs.indexOf(t)]?.data?.text;
    if (!text) return [0, Infinity];
    const part = sliceText(text, { line: t.from, anchor: t.anchor });
    return [part.from, part.from + part.text.split("\n").length - 1];
  };
  const onTab = (c: Card, t: DocTab) => {
    if (t.code) return true;
    const [lo, hi] = range(t);
    return c.in === "session" && c.file === t.file && c.line >= lo! && c.line <= hi!;
  };
  const count = (t: DocTab) => mine.filter((c) => onTab(c, t)).length;
  const files = useStepFiles(session, step.phase !== null && step.step ? id : null, live);
  const onFiles = want === FILES_TAB && files.count > 0;
  const tab = tabs.find((t) => keyOf(t) === want) ?? (entry ? tabs[0] : undefined) ?? tabs.find((t) => count(t) > 0) ?? tabs[0]!;
  const set = (k: string, v: string | null) => setSp((o) => { const n = new URLSearchParams(o); if (v === null) n.delete(k); else n.set(k, v); if (k === "tab") n.delete("card"); return n; }, { replace: true });
  const ready = texts.map((x) => !!x.data).join();
  const cards = useMemo(() => mine.filter((c) => onTab(c, tab)), [all, keyOf(tab), ready]); // eslint-disable-line react-hooks/exhaustive-deps
  // The trail walks its own cards with ← →; the doc tabs' card view must not step them too.
  const view = useCardView(tab.code ? [] : cards, focus);
  const codeCards = mine.some((c) => c.in !== "session");
  return (
    <section className="card min-w-0" data-step-doc>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-t-[inherit] border-b border-line bg-panel px-6 pt-1.5" role="group" aria-label="The step's documents">
        {tabs.filter((t) => !t.code).map((t) => (
          <button key={keyOf(t)} onClick={() => set("tab", keyOf(t))} aria-pressed={!onFiles && t === tab} data-doc-tab={keyOf(t)} title={t.file} className="tab">{tabLabel(t.file)}{count(t) > 0 && <span className="tab-n">{count(t)}</span>}</button>
        ))}
        {files.count > 0 && <button onClick={() => set("tab", FILES_TAB)} aria-pressed={onFiles} data-doc-tab={FILES_TAB} className="tab">Changed files<span className="tab-n">{files.count}</span></button>}
        {tabs.filter((t) => t.code).map((t) => (
          <button key={keyOf(t)} onClick={() => set("tab", keyOf(t))} aria-pressed={!onFiles && t === tab} data-doc-tab={keyOf(t)} title="The step's cards, in the order the agent meant them to be read" className="tab">Cards<span className="tab-n">{mine.length}</span></button>
        ))}
        {!tab.code && !onFiles && (
          <span className="ml-auto flex items-center gap-2 pb-1">
            <CardBar view={view} />
            <Link to={docHref(session, tab.file)} className="shrink-0 text-control text-accent hover:underline">Whole file</Link>
          </span>
        )}
      </div>
      <div className="px-6 pb-8 pt-5" data-doc-panel={onFiles ? FILES_TAB : keyOf(tab)}>
        {onFiles
          ? <StepFiles data={files} step={id} focus={card} />
          : tab.code
            ? <div className="space-y-5"><StepCards session={session} step={id} focus={focus} />{codeCards && <TrailView session={session} step={id} />}</div>
            : <SessionDoc key={keyOf(tab)} session={session} tab={tab} cards={cards} all={all} view={view} />}
      </div>
    </section>
  );
}
