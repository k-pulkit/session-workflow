import clsx from "clsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Copy } from "lucide-react";
import { testsPassed } from "@shared/checklist";
import { enc, get, sessionPath, type Config, vscodeHref } from "@/lib/api";
import { usePlan, useWorkflow } from "@/lib/queries";
import { stepId } from "@/lib/selectedStep";
import { liveStage, nextOptions } from "@/lib/stage";
import { allSteps, phaseProgress } from "@shared/plan";
import type { Phase, Step } from "@shared/plan";
import { kindOfWeight, type CardKind, type GuideNote, type StepNotes } from "@shared/guide";
import type { CheckItem } from "@shared/checklist";
import { isNewCard, trailOrder } from "@/lib/cards";
import { useCards, useCardsSeen } from "./Cards";
import { Inline } from "./Markdown";
import { CardFeed, CardReader, useStepNotes } from "./PaneCards";
import { TypePill } from "./Pills";
import type { Placed } from "./StepCode";
import { copyText } from "./Toast";
import { ago, turnState, useNow, useTurn, type TurnItem } from "./TurnPane";
import { TaskList } from "./Tasks";
import { Badge, Progress } from "./ui";

/**
 * The right pane on every session tab, in two tabs: Turn (where the step stands, what to say next, the turn,
 * the step's cards one at a time, its files and its phase) and Cards (every card, as the agent posted them).
 */
export function SessionPane({ session }: { session: string }) {
  const [tab, setTab] = useState<"turn" | "cards">(() => (localStorage.getItem("sui:pane-tab") === "cards" ? "cards" : "turn"));
  const pick = (t: "turn" | "cards") => { setTab(t); localStorage.setItem("sui:pane-tab", t); };
  const { id } = useShownStep(session);
  const cards = useCards(session).data;
  const { seen } = useCardsSeen(session, cards);
  const fresh = (cards ?? []).filter((c) => isNewCard(c, seen)).length;
  return (
    <aside className="flex h-full flex-col bg-side text-body" aria-label="Session pane" data-session-pane>
      <div className="shrink-0 px-2.5 pt-2.5">
        <div className="seg flex w-full" role="tablist">
          {(["turn", "cards"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => pick(t)} className="seg-item inline-flex flex-1 items-center justify-center gap-1.5 capitalize">
              {t}
              {t === "cards" && fresh > 0 && <span className="new-badge" data-cards-new>{fresh} new</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" key={tab}>
        {tab === "turn" ? <SessionTab session={session} /> : <CardFeed key={session} session={session} step={id} />}
      </div>
    </aside>
  );
}

/** The step the pane is about: the one in focus, else the turn's, else the step of the last card posted. */
export function useShownStep(session: string): { id: string | null; step: Step | null; focus: Step | null } {
  const plan = usePlan(session).data;
  const turn = useTurn(session, false).data;
  const cards = useCards(session).data;
  const focus = plan?.plan.focus ?? null;
  if (focus) return { id: stepId(focus), step: focus, focus };
  const id = turn?.step ?? (cards?.length ? trailOrder(cards).at(-1)!.step : null);
  const steps = plan ? [...allSteps(plan.plan), ...allSteps(plan.done)] : [];
  return { id, step: steps.find((s) => stepId(s).toUpperCase() === id?.toUpperCase()) ?? null, focus: null };
}

const MARK: Record<TurnItem["state"], string> = { done: "✓", now: "●", todo: "○" };

/** The pane's Turn tab. */
function SessionTab({ session }: { session: string }) {
  const turn = useTurn(session, false).data;
  const [turnMore, setTurnMore] = useState(false);
  const wf = useWorkflow(session).data;
  const plan = usePlan(session).data?.plan;
  const { id, step, focus } = useShownStep(session);
  const now = useNow();
  const qc = useQueryClient();
  // A file row asks the reader for its first card; the time makes a second click on the same row count.
  const [want, setWant] = useState<{ key: string; at: number } | null>(null);
  // A new turn report: the agent moved on, so the stage rules, the step's notes and its cards may have too.
  useEffect(() => {
    if (!turn?.at) return;
    void qc.invalidateQueries({ queryKey: ["workflow", session] });
    void qc.invalidateQueries({ queryKey: ["plan", session, "notes"] });
    void qc.invalidateQueries({ queryKey: ["cards", session] });
    void qc.invalidateQueries({ queryKey: ["checklist", session] });
  }, [turn?.at, session, qc]);
  const live = liveStage(turn, focus ? stepId(focus) : null, wf);
  const st = turnState(turn);
  const items = turn?.plan ?? [];
  const done = items.filter((i) => i.state === "done").length;
  const fileStep = focus ? `P${focus.phase ?? "?"}/S${focus.step ?? "?"}` : null;
  const drift = !!turn?.step && !!fileStep && turn.step.toUpperCase() !== fileStep.toUpperCase();
  const phase = plan?.phases.find((p) => p.steps.some((s) => s === (focus ?? step))) ?? plan?.phases.find((p) => p.number !== null && p.steps.some((s) => s.marker === "todo" || s.marker === "focus"));
  const says = turn?.wrap?.next ?? [];
  // A finished turn is its recap: the ticked tasks fold away, so the cards sit higher.
  const over = !!turn?.wrap?.recap && items.length > 0 && done === items.length;
  return (
    <div className="flex flex-col gap-2 p-2.5">
      {id && <StepCard session={session} id={id} step={step} inFocus={!!focus} status={focus ? wf?.focus?.status : undefined}
        stepper={focus && wf?.state ? <Stepper type={wf.state.type} stage={live.stage} outstanding={outstanding(live.rules?.required_now, live.rules?.valid_next_events)} /> : null}
        phase={phase} tasks={items.length ? { done, total: items.length } : null} />}
      <NextSection next={says} events={wf?.rules?.valid_next_events ?? []} message={wf?.rules?.message} />
      <section className="pane-card" data-pane-turn>
        <h3 className="pane-h">This turn {items.length > 0 && <span className="t-meta font-normal">{done}/{items.length}</span>}
          {st !== "none" && <Badge tone={st === "waiting" ? "warn" : st === "interrupted" ? "bad" : "accent"}>{st === "waiting" ? "waits for you" : st === "working" ? "agent working" : "interrupted"}</Badge>}
          {drift && <Badge tone="warn" title={`The agent says ${turn?.step}; Plan.md's [~] is ${fileStep}`}>drift</Badge>}
          {turn && <span className="t-meta ml-auto font-normal" title={turn.at}>{ago(turn.at, now)}</span>}
        </h3>
        {!turn && <p className="text-muted">No turn yet. The agent reports its task list with <code className="font-mono">update_plan</code>; it shows here as it works.</p>}
        {items.length > 0 && !(over && !turnMore) && (
          <ul className="space-y-1 leading-snug" aria-label="Turn plan">
            {(turnMore ? items : visibleSteps(items, items.findIndex((x) => x.state === "now"))).map((it, i) => (
              <li key={i} data-state={it.state}>
                <Link to={sessionPath(session, "turn")} className={clsx("-mx-1 flex gap-1.5 rounded px-1 hover:bg-raised", it.state === "done" && "text-good", it.state === "now" && "text-accent", it.state === "todo" && "text-muted")}>
                  <span aria-hidden className="w-3 shrink-0 text-center">{MARK[it.state]}</span>
                  <span className={clsx(it.state === "done" ? "text-ink/80" : it.state === "now" ? "text-ink" : "")}>{it.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {!over && <MoreLink more={turnMore} hidden={items.length - Math.min(items.length, FOLD)} onClick={() => setTurnMore((m) => !m)} data-turn-more />}
        {turn?.wrap?.recap && (
          // The agent's wrap-up as an info note: the recap, then the tests on their own line, green when they pass.
          <div className="recap-box" data-recap-box>
            <Clamp className="text-ink" data-pane-recap text={turn.wrap.recap} />
            {turn.wrap.tests && <div className={clsx("mt-1 text-small", testsPassed(turn.wrap.tests) ? "text-good" : "text-warn")} data-recap-tests>{testsPassed(turn.wrap.tests) ? "✓" : "!"} tests: {turn.wrap.tests}</div>}
          </div>
        )}
        {over && <button className="mt-1.5 text-small text-accent hover:underline" onClick={() => setTurnMore((m) => !m)} data-turn-more>{turnMore ? "Hide the tasks" : `Show the ${items.length} ${items.length === 1 ? "task" : "tasks"}`}</button>}
      </section>
      {id && <CardReader key={`${session} ${id}`} session={session} step={id} want={want} />}
      {id && <FilesSection session={session} step={id} live={!!focus} onCard={(key) => setWant({ key, at: Date.now() })} />}
      {phase && <PhaseSection session={session} phase={phase} focus={focus} />}
      {focus && <Checklist session={session} />}
    </div>
  );
}

/** First word of the first required item, else the next event: what the stage waits on. */
function outstanding(req?: string[], events?: string[]): string | undefined {
  const r = req?.[0];
  if (r) return r.split(/[\s:(]/)[0];
  return events?.[0];
}

const STAGES: Record<string, string[]> = { build: ["SPEC", "BUILD", "REVIEW", "CLOSE"], quick: ["BUILD", "CLOSE"], spike: ["BUILD", "CLOSE"] };

/** Four segments (two for quick and spike): done green, current filled, later grey. DEBUG is a detour inside BUILD. */
export function Stepper({ type, stage, outstanding }: { type: string; stage: string; outstanding?: string }) {
  const names = STAGES[type] ?? STAGES.build!;
  const at = names.indexOf(stage === "DEBUG" ? "BUILD" : stage);
  return (
    <div data-stepper>
      <div className="flex gap-1.5">
        {names.map((n, i) => (
          <span key={n} data-stage={n} data-at={i < at ? "done" : i === at ? "now" : "todo"}
            className={clsx("stage-seg",
              i < at ? "border-good/70 text-good" : i === at ? "border-accent text-accent" : "border-line text-muted")}>
            {n}
          </span>
        ))}
      </div>
      {outstanding && <div className="t-meta mt-1">waits on: {outstanding}</div>}
    </div>
  );
}

/** The step: what it is, its stage, and how far the turn, the phase and the plan's step are. */
function StepCard({ session, id, step, inFocus, status, stepper, phase, tasks }: {
  session: string; id: string; step: Step | null; inFocus: boolean; status?: string; stepper: ReactNode; phase?: Phase; tasks: { done: number; total: number } | null;
}) {
  const check = useChecklist(session, id);
  const prog = phase && phaseProgress(phase);
  return (
    <section className="pane-card" data-pane-step={id}>
      <h3 className="pane-h">{inFocus ? "Current step" : "Last step"} <span className="font-mono">{id}</span>
        {step && <span className="ml-auto"><TypePill type={step.type} raw={step.typeRaw} /></span>}
      </h3>
      {step && (
        <Link to={`${sessionPath(session, "now")}?step=${enc(id)}`} className="block hover:text-accent">
          <span className="t-title line-clamp-2 hover:text-accent">{step.title}</span>
          {step.repo && <span className="block truncate text-small text-muted">{step.repo}</span>}
        </Link>
      )}
      {stepper ? <div className="mt-2">{stepper}</div> : status && <div className="mt-0.5 text-small text-muted">Status <span className="text-ink">{status}</span></div>}
      <div className="mt-2.5 space-y-1.5" data-pane-progress>
        {tasks && <MiniBar label="This turn" done={tasks.done} total={tasks.total} unit="tasks" />}
        {check && check.items.length > 0 && <MiniBar label="This step" done={check.items.filter((i) => i.done).length} total={check.items.length} unit="items" />}
        {phase && prog && <MiniBar label={`Phase ${phase.number ?? ""}`} done={prog.done} total={prog.total} unit="steps" />}
      </div>
    </section>
  );
}

/** One progress line: what, a bar, "2 of 3 items". */
function MiniBar({ label, done, total, unit }: { label: string; done: number; total: number; unit: string }) {
  return (
    <div className="flex items-center gap-2 text-small" data-progress={label}>
      <span className="w-16 shrink-0 truncate text-muted">{label}</span>
      <Progress done={done} total={total} className="!h-1.5 min-w-0 flex-1" />
      <span className="shrink-0 tabular-nums text-muted"><b className="font-semibold text-ink">{done}</b> of {total} {unit}</span>
    </div>
  );
}

export type CodeRow = { file: string; why?: string; n?: number; kinds: CardKind[]; count: number; first?: string };

/** The review order first (numbered, with its why), then the other noted files by path. */
export function codeRows(g: Pick<StepNotes, "order" | "notes">): CodeRow[] {
  const by = new Map<string, GuideNote[]>();
  for (const n of g.notes) by.set(n.file, [...(by.get(n.file) ?? []), n]);
  const row = (file: string): Omit<CodeRow, "why" | "n"> => {
    const ns = by.get(file) ?? [];
    const first = [...ns].sort((a, b) => a.line - b.line)[0]?.id;
    return { file, kinds: [...new Set(ns.map((n) => n.kind ?? kindOfWeight(n.weight)))].slice(0, 3), count: ns.length, ...(first ? { first } : {}) };
  };
  const ordered = g.order.map((o, i) => ({ ...row(o.file), why: o.why || undefined, n: i + 1 }));
  const seen = new Set(g.order.map((o) => o.file));
  const rest = [...by.keys()].filter((f) => !seen.has(f)).sort().map(row);
  return [...ordered, ...rest];
}

export type FileLine = CodeRow & { add: number; del: number; gone?: boolean; fresh: boolean };

/** The step's files: the review order, the noted files, then the changed ones with no card; each once, with its line counts. */
export function fileRows(g: Placed, live: boolean): FileLine[] {
  const notes = g.notes.filter((n) => n.in !== "session");
  const dirty = live ? (g.dirty ?? (g.commits.length ? [] : g.changed ?? [])) : [];
  const by = new Map<string, { add: number; del: number; gone?: boolean }>();
  // Before the first commit `changed` is the working tree itself: count it once, and only for the step in focus.
  for (const f of [...(g.commits.length ? g.changed ?? [] : []), ...dirty]) {
    const o = by.get(f.path);
    by.set(f.path, { add: (o?.add ?? 0) + f.add, del: (o?.del ?? 0) + f.del, gone: f.gone });
  }
  const rows = codeRows({ order: g.order, notes });
  const listed = new Set(rows.map((r) => r.file));
  const rest = [...by.keys()].filter((f) => !listed.has(f)).sort().map((file): CodeRow => ({ file, kinds: [], count: 0 }));
  const uncommitted = new Set(dirty.map((f) => f.path));
  return [...rows, ...rest].map((r) => ({ ...r, add: 0, del: 0, ...by.get(r.file), fresh: uncommitted.has(r.file), gone: by.get(r.file)?.gone ?? notes.some((n) => n.file === r.file && n.gone) }));
}

/** The files the step touches: each opens in VS Code, and its card count opens its first card in the reader. */
function FilesSection({ session, step, live, onCard }: { session: string; step: string; live: boolean; onCard: (key: string) => void }) {
  const [more, setMore] = useState(false);
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity }).data;
  const g = useStepNotes(session, step);
  if (!g) return null;
  const rows = fileRows(g, live);
  const check = Object.values(g.checks ?? {}).at(-1);
  if (!rows.length && !g.brief) return null;
  const shown = more ? rows : rows.slice(0, FOLD + 2);
  const add = rows.reduce((n, r) => n + r.add, 0);
  const del = rows.reduce((n, r) => n + r.del, 0);
  const root = cfg && g.repoRoot ? `${g.repoRoot.replace(/\/$/, "")}/` : null;
  return (
    <section className="pane-card" data-pane-code>
      <h3 className="pane-h">Files <span className="t-meta font-normal">{rows.length}</span>
        {(add > 0 || del > 0) && <span className="ml-auto font-mono font-normal"><span className="text-good">+{add}</span> <span className="text-bad">−{del}</span></span>}
      </h3>
      {g.brief && <Clamp className="mb-1.5 text-small text-muted" text={g.brief} />}
      <ol className="space-y-1" data-code-rows title={rows.some((r) => r.n) ? "Numbered files: read them in this order" : undefined}>
        {shown.map((r) => {
          const name = r.file.slice(r.file.lastIndexOf("/") + 1);
          return (
            <li key={r.file} className="flex gap-2" data-code-row={r.n ?? ""} data-file={r.file}>
              <span className={clsx("mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full text-label font-bold", r.n ? "bg-raised text-ink" : "text-muted")}>{r.n ?? "·"}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  {root && !r.gone
                    ? <a className="min-w-0 truncate font-mono text-small hover:text-accent hover:underline" href={vscodeHref(cfg!.vscode, root + r.file)} title={`Open ${r.file} in VS Code`}>{name}</a>
                    : <span className="min-w-0 truncate font-mono text-small text-muted" title={r.gone ? `${r.file} is gone from the working tree` : r.file}>{name}</span>}
                  {r.fresh && <span aria-label="not committed yet" title="Not committed yet" className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />}
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-label">
                    {(r.add > 0 || r.del > 0) && <span className="font-mono"><span className="text-good">+{r.add}</span> <span className="text-bad">−{r.del}</span></span>}
                    {r.fresh && !r.gone && r.add + r.del === 0 && <span className="text-good" title="Not in git yet, so no line counts">new</span>}
                    {r.first && <button className="text-accent hover:underline" onClick={() => onCard(`${step.replace("/", "-").toUpperCase()}#${r.first}`)} title="Show its first card above" data-file-cards>{r.count} {r.count === 1 ? "card" : "cards"}</button>}
                  </span>
                </span>
                {r.why && <span className="block text-small text-muted">{r.why}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      <MoreLink more={more} hidden={rows.length - shown.length} onClick={() => setMore((m) => !m)} data-code-more />
      {check && <p className="mt-1.5 rounded border-l-[3px] border-warn bg-warn/10 px-2 py-1.5 text-small" data-pane-check><b>Check:</b> {check}</p>}
    </section>
  );
}

function NextSection({ next, events, message }: { next: string[]; events: string[]; message?: string }) {
  const options = nextOptions(next, events);
  if (!options.length && !message) return null;
  return (
    <section className="pane-card" data-pane-next>
      <h3 className="pane-h">Next</h3>
      {message && !next.length && <p className="mb-1.5 line-clamp-2 text-muted">{message}</p>}
      <div className="flex flex-wrap gap-1.5">
        {options.map((o, i) => (
          <button key={o} data-primary={i === 0 || undefined} title="Copy, then paste it into the agent" onClick={() => void copyText(o, "Copied: paste it into the agent")}
            className="copy-chip"><Copy className="h-3 w-3" />{o}</button>
        ))}
      </div>
    </section>
  );
}

const DOT: Record<Step["marker"], string> = { done: "✓", focus: "●", dropped: "–", todo: "○" };

/** Every pane list shows this many rows, then "show N more" / "show less". */
export const FOLD = 4;

/** The rows a folded list shows: FOLD rows from one before the current row, slid at the ends. */
export function visibleSteps<T>(steps: T[], focusIndex: number, n = FOLD): T[] {
  if (steps.length <= n) return steps;
  const start = Math.min(Math.max((focusIndex < 0 ? 0 : focusIndex) - 1, 0), steps.length - n);
  return steps.slice(start, start + n);
}

/** The "show N more" / "show less" link under a folded pane list. */
export function MoreLink({ more, hidden, onClick, ...rest }: { more: boolean; hidden: number; onClick: () => void } & Record<`data-${string}`, boolean>) {
  if (!more && hidden <= 0) return null;
  return <button className="mt-1 text-small text-accent hover:underline" onClick={onClick} {...rest}>{more ? "show less" : `show ${hidden} more`}</button>;
}

function PhaseSection({ session, phase, focus }: { session: string; phase: Phase; focus: Step | null }) {
  const { done, total } = phaseProgress(phase);
  const [more, setMore] = useState(false);
  const at = phase.steps.findIndex((s) => s === focus || s.marker === "focus");
  const rows = more ? phase.steps : visibleSteps(phase.steps, at);
  return (
    <section className="pane-card" data-pane-phase>
      <h3 className="pane-h">
        <span className="min-w-0 truncate">Phase {phase.number} — {phase.title}</span>
        <span className="ml-auto shrink-0 font-normal text-muted">{done}/{total}</span>
      </h3>
      <ul className="space-y-0.5">
        {rows.map((s) => (
          <li key={s.line}>
            <Link to={`${sessionPath(session, "plan")}?line=${s.line}`} data-marker={s.marker}
              className="flex gap-1.5 rounded-sm px-0.5 py-px hover:bg-raised">
              <span aria-hidden className={clsx("w-3 shrink-0 text-center", s === focus || s.marker === "focus" ? "text-accent" : s.marker === "done" ? "text-good" : "text-muted")}>{DOT[s.marker] ?? "○"}</span>
              <span className="shrink-0 font-mono text-small text-muted">S{s.step}</span>
              <span className={clsx("min-w-0 line-clamp-2", s === focus || s.marker === "focus" ? "font-semibold text-ink" : s.marker === "done" || s.marker === "dropped" ? "text-muted" : "text-ink")}>{s.title}</span>
            </Link>
            {(s === focus || s.marker === "focus") && <TaskList step={s} className="py-1 pl-[18px] text-small" />}
          </li>
        ))}
      </ul>
      <MoreLink more={more} hidden={phase.steps.length - rows.length} onClick={() => setMore((m) => !m)} data-phase-more />
    </section>
  );
}

/** Inline markdown cut to `lines` lines, with more / less once the text overflows. */
function Clamp({ text, lines = 3, className, ...rest }: { text: string; lines?: number; className?: string; "data-pane-recap"?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setOver(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  return (
    <div className={className} {...rest}>
      <div ref={ref} style={open ? undefined : { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
        <Inline>{text}</Inline>
      </div>
      {(over || open) && <button className="text-small text-accent hover:underline" onClick={() => setOpen((o) => !o)}>{open ? "less" : "more"}</button>}
    </div>
  );
}

/** The extension's step checklist: the step's Code items, ticked from git and the last passing tests. */
/** The checklist note comes without backticks: mark paths, `:line` refs and call-like names as code again. */
export function codePaths(t: string): string {
  return t.replace(/(?<![\w`])((?:[\w.-]+\/)+[\w.-]+|\(?:\d+\)|[A-Za-z_][\w.]*\([^)\s]*\))(?![\w`])/g, "`$1`");
}

type Check = { step: string; items: CheckItem[]; repoRoot?: string };
/** The checklist of Implementation.md's step; undefined when that is not the step asked for. */
function useChecklist(session: string, id?: string): Check | undefined {
  const c = useQuery({ queryKey: ["checklist", session], queryFn: () => get<Check | null>(`/api/checklist?s=${enc(session)}`), refetchInterval: 10_000 }).data;
  return c && (!id || c.step.toUpperCase() === id.toUpperCase()) ? c : undefined;
}

function Checklist({ session }: { session: string }) {
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity }).data;
  const c = useChecklist(session);
  const [more, setMore] = useState(false);
  if (!c?.items.length) return null;
  // Keep the design's order and fold past FOLD rows.
  const shown = more ? c.items : c.items.slice(0, FOLD);
  const done = c.items.filter((i) => i.done).length;
  return (
    <div className="pane-card" data-pane-checklist>
      <h3 className="pane-h">Checklist <span className="t-meta ml-auto font-normal">{done}/{c.items.length}</span></h3>
      <ul className="space-y-1 leading-snug">
        {shown.map((i, n) => (
          <li key={n} data-done={i.done} className="flex gap-1.5">
            <span aria-hidden className={clsx("w-3 shrink-0 text-center", i.done ? "text-good" : "text-muted")}>{i.done ? "✓" : "○"}</span>
            {i.kind === "file" && i.path ? (
              // The path as a code chip (opens in VS Code), then the note with its own `code` rendered.
              <span className={clsx("min-w-0 leading-snug", i.done ? "text-ink/80" : "text-ink")}>
                {cfg && c.repoRoot
                  ? <a className="rounded bg-raised px-1 font-mono text-small hover:text-accent" href={vscodeHref(cfg.vscode, `${c.repoRoot.replace(/\/$/, "")}/${i.path}`)} title={`Open ${i.path} in VS Code`} data-check-link>{i.path}</a>
                  : <code className="rounded bg-raised px-1 font-mono text-small">{i.path}</code>}
                {i.label.length > i.path.length && <span className="check-note"> <Inline>{codePaths(i.label.slice(i.path.length).trim())}</Inline></span>}
              </span>
            ) : <span className={clsx("min-w-0 truncate", i.done ? "text-ink/80" : "text-ink")} title={i.label}>{i.label}</span>}
          </li>
        ))}
      </ul>
      <MoreLink more={more} hidden={c.items.length - shown.length} onClick={() => setMore((m) => !m)} data-check-more />
    </div>
  );
}

function Bar({ label, done, total, children }: { label: string; done: number; total: number; children?: ReactNode }) {
  return (
    <div data-progress={label}>
      <div className="flex items-baseline gap-2">
        <span className="t-label">{label}</span>
        <span className="ml-auto text-small tabular-nums text-muted">{done}/{total}</span>
      </div>
      <Progress done={done} total={total} className="mt-1" />
      {children && <div className="mt-1 truncate text-small text-muted">{children}</div>}
    </div>
  );
}

/** The status bar's hover card: progress only (turn, step checklist with its stage, phase) and Next; no code. */
export function ProgressCard({ session }: { session: string }) {
  const turn = useTurn(session, false).data;
  const wf = useWorkflow(session).data;
  const plan = usePlan(session).data?.plan;
  const focus = plan?.focus ?? null;
  const id = focus ? stepId(focus) : null;
  const check = useQuery({ queryKey: ["checklist", session], queryFn: () => get<{ items: CheckItem[] } | null>(`/api/checklist?s=${enc(session)}`), refetchInterval: 10_000 }).data;
  const live = liveStage(turn, id, wf);
  const items = turn?.plan ?? [];
  const now = items.find((i) => i.state === "now");
  const phase = plan?.phases.find((p) => p.steps.some((s) => s === focus)) ?? plan?.phases.find((p) => p.number !== null && p.steps.some((s) => s.marker === "todo" || s.marker === "focus"));
  const prog = phase && phaseProgress(phase);
  const cItems = check?.items ?? [];
  const st = turnState(turn);
  return (
    <div className="flex flex-col gap-3 p-3" data-progress-card>
      <div className="flex items-center gap-2">
        <span className="t-title min-w-0 flex-1 truncate">{session}</span>
        {st !== "none" && <Badge tone={st === "waiting" ? "warn" : st === "interrupted" ? "bad" : "accent"}>{st === "waiting" ? "waits for you" : st === "working" ? "agent working" : "interrupted"}</Badge>}
      </div>
      {items.length > 0 && <Bar label="Turn" done={items.filter((i) => i.state === "done").length} total={items.length}>{now ? `● ${now.text}` : turn?.wrap?.recap}</Bar>}
      {focus && (
        <div>
          {cItems.length > 0
            ? <Bar label={`Step ${id}`} done={cItems.filter((i) => i.done).length} total={cItems.length}>{focus.title}</Bar>
            : <div className="t-label">Step {id}</div>}
          {wf?.state && <div className="mt-1.5"><Stepper type={wf.state.type} stage={live.stage} /></div>}
        </div>
      )}
      {phase && prog && <Bar label={`Phase ${phase.number ?? ""}`} done={prog.done} total={prog.total}>{phase.title}</Bar>}
      <NextSection next={turn?.wrap?.next ?? []} events={live.rules?.valid_next_events ?? []} />
    </div>
  );
}
