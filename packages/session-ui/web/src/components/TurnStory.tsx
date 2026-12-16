import clsx from "clsx";
import { Activity, CheckSquare, CircleDot, Copy, Square } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { testsPassed } from "@shared/checklist";
import { allSteps, phaseProgress } from "@shared/plan";
import { enc, get, sessionPath, type Config, type SessionSummary, vscodeHref } from "@/lib/api";
import { cardsHref, docHref, trailOrder, type Card } from "@/lib/cards";
import { usePlan, useWorkflow } from "@/lib/queries";
import { splitTitle, stepId } from "@/lib/selectedStep";
import { nextOptions, stageOf, yourMove } from "@/lib/stage";
import { KindPill, useCards } from "./Cards";
import { Inline } from "./Markdown";
import { kindOf, same, useStepNotes } from "./PaneCards";
import { fileRows, useShownStep } from "./SessionPane";
import { copyText } from "./Toast";
import { ago, RulesBlock, STATE_LABEL, STATE_TONE, turnState, useNow, useTurn, type Turn } from "./TurnPane";
import { Badge, Empty, Progress } from "./ui";

/** What the agent needs from the user now: one line, and whether it is the user's move at all. */
export function needs(t: Turn, o: { type: string; mode: string; openPairItems?: number; specWritten?: boolean }): { text: string; yours: boolean } {
  const st = turnState(t);
  // It never said it stopped, and has been silent for an hour: the chat knows, this page does not.
  if (st === "working" && Date.now() - Date.parse(t.at) > 3_600_000) return { text: `Look at the chat: its last report is ${ago(t.at, Date.now())}`, yours: true };
  if (st === "working") return { text: "Nothing: it is working", yours: false };
  if (st === "interrupted") return { text: "Tell it how to go on: the turn was interrupted", yours: true };
  const move = yourMove({ stage: t.stage ?? "", required: t.rules?.required_now, ...o });
  if (!/^(Wait|Nothing)/.test(move)) return { text: move.replace(/\.$/, ""), yours: true };
  // It stopped, whatever the mode says: its own options are the question.
  return t.wrap?.next.length ? { text: "Choose what it does next", yours: true } : { text: "Nothing: it is finished", yours: false };
}

function Question({ n, title, aside, warm, children, ...rest }: { n: number; title: string; aside?: ReactNode; warm?: boolean; children: ReactNode } & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <section className={clsx("card px-5 py-4", warm && "!border-warn/40 !bg-warn/[0.08]")} {...rest}>
      <h2 className="flex items-center gap-2 text-body font-semibold text-muted">
        <span aria-hidden className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent text-label font-bold text-accent-ink">{n}</span>{title}
        {aside && <span className="ml-auto font-normal">{aside}</span>}
      </h2>
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** The Turns page as three questions, top to bottom; the task list, the rules and the other chats at the side. */
export function TurnStory({ session, wide }: { session: string; wide: boolean }) {
  const turn = useTurn(session, false);
  const planRes = usePlan(session).data;
  const wf = useWorkflow(session).data;
  const shown = useShownStep(session);
  const sum = useQuery({ queryKey: ["session", session], queryFn: () => get<SessionSummary>(`/api/session?s=${enc(session)}`), enabled: !!session }).data;
  const now = useNow();
  const latest = turn.data;
  // The conversation picked at the side; null shows the latest turn of any conversation.
  const [picked, setPicked] = useState<string | null>(null);
  // A picked chat that left the file (the cap of 5): back to the latest.
  useEffect(() => { if (picked && !latest?.turns?.[picked]) setPicked(null); }, [latest, picked]);
  const t = (picked && latest?.turns?.[picked]) || latest;
  const others = Object.values(latest?.turns ?? {}).filter((o) => o && o.conversation !== t?.conversation).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  const st = turnState(t);
  const plan = planRes?.plan;
  const f = plan?.focus;
  const fileStep = f?.step ? stepId(f) : null;
  const { stage } = stageOf(f);
  // A leftover turn: nothing in focus, yet the turn names a step past SPEC (the step closed since).
  const stale = !!t && !fileStep && !!t.step && t.stage !== "SPEC";
  const drift = !!t && !!fileStep && (!same(t.step ?? "", fileStep) || (t.stage ?? null) !== stage);
  const newest = Math.max(0, ...Object.values(sum?.files.core_mtime ?? {}));
  const behind = !!t && newest > 0 && Date.parse(t.at) / 1000 < newest;
  const id = t?.step ?? shown.id;
  const step = planRes && id ? [...allSteps(planRes.plan), ...allSteps(planRes.done)].find((s) => same(stepId(s), id)) : undefined;
  const phase = step && [...planRes!.plan.phases, ...planRes!.done.phases].find((p) => p.steps.includes(step));
  const items = t?.plan ?? [];
  const at = items.findIndex((i) => i.state === "now");
  const done = items.filter((i) => i.state === "done").length;
  const ours = !!fileStep && same(fileStep, id);
  const need = t && needs(t, { type: step?.type ?? "build", mode: plan?.mode ?? "pair", openPairItems: ours ? wf?.state?.open_pair_items : 0, specWritten: ours ? wf?.state?.spec_written : undefined });
  const say = t && st !== "working" ? nextOptions(t.wrap?.next ?? [], t.wrap ? [] : t.rules?.valid_next_events ?? []) : [];
  const prog = phase && phaseProgress(phase);
  return (
    <div className={clsx(stale && "opacity-80")} data-turn-page>
      {turn.error && <p className="mb-3 text-bad">{(turn.error as Error).message}</p>}
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-body text-muted" data-turn-context>
        {id && <Link to={`${sessionPath(session, "now")}?step=${enc(id)}`} className="min-w-0 truncate font-semibold text-ink hover:text-accent"><span className="font-mono">{id}</span> {step && splitTitle(step.title).head}</Link>}
        {t?.stage && <span>{t.stage[0]}{t.stage.slice(1).toLowerCase()}</span>}
        {phase && prog && <span>phase {phase.number}: {prog.done} of {prog.total} steps</span>}
        {t && <span title={t.at}>{ago(t.at, now)}</span>}
        {st !== "none" && <Badge tone={STATE_TONE[st]}>{STATE_LABEL[st]}</Badge>}
        {drift && <Badge tone="warn" title={`The agent says ${t.step ?? "?"} ${t.stage ?? "?"}; the files say ${fileStep} ${stage ?? "?"}`}>drift: files say {fileStep} {stage ?? "?"}</Badge>}
        {stale && <Badge tone="muted" title="No step is in focus in Plan.md: this turn is from a step that has closed">old turn</Badge>}
        {behind && !stale && <Badge tone="muted" title="turn.json is older than the last session file change">may be behind</Badge>}
      </div>
      <div className={clsx("grid items-start gap-4", wide && "grid-cols-[minmax(0,1fr)_clamp(240px,24%,380px)]")}>
        <div className="flex min-w-0 flex-col gap-4">
          {!t && !turn.error && (
            <div className="card"><Empty compact icon={<Activity />} title="No turn reported yet">
              <span data-turn-howto>The agent reports here as it works: <code className="font-mono">update_plan</code> for its task list and stage, <code className="font-mono">wrap_up</code> before it waits on you. Without the agent-turn mod it runs <code className="font-mono">agent_turn.py plan</code> and <code className="font-mono">wrap</code> instead.</span>
            </Empty></div>
          )}
          {t && need && (
            <Question n={1} title="What does it need from me?" warm={need.yours} data-turn-needs={need.yours ? "you" : "nothing"}>
              <p className="text-section font-semibold leading-snug">{need.text}</p>
              {say.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {say.map((n, i) => <button key={n} className="copy-chip" data-primary={i === 0 || undefined} title="Copy, then paste it into the agent" onClick={() => void copyText(n, "Copied: paste it into the agent")}><Copy className="h-3 w-3" />{n}</button>)}
                </div>
              )}
            </Question>
          )}
          {t && (
            <Question n={2} title={st === "working" ? "What is it doing?" : "What did it do?"} data-turn-did>
              {st === "working" && at >= 0 && <p className="text-[15px]"><b className="font-semibold">Task {at + 1} of {items.length}:</b> {items[at]!.text}</p>}
              {t.wrap && <p className="max-w-[75ch] text-[15px] leading-relaxed"><Inline>{t.wrap.recap}</Inline></p>}
              {t.wrap?.tests && <p className={clsx("mt-1 text-body", testsPassed(t.wrap.tests) ? "text-good" : "text-warn")}>{testsPassed(t.wrap.tests) ? "✓" : "!"} tests: {t.wrap.tests}</p>}
              {!t.wrap && at < 0 && <p className="text-body text-muted">{items.length ? `${done} of ${items.length} tasks done, no summary.` : "No task list and no summary reported."}</p>}
            </Question>
          )}
          {id && <Changed session={session} step={id} live={ours} n={t ? 3 : 1} />}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {items.length > 0 && (
            <section className="card px-4 py-3.5">
              <h2 className="flex items-center text-body font-semibold">Tasks <span className="ml-auto font-normal tabular-nums text-muted">{done} of {items.length}</span></h2>
              <Progress done={done} total={items.length} className="mt-2 !h-1.5" />
              <ul className="mt-2.5 space-y-1.5" aria-label="Turn plan">
                {items.map((it, i) => (
                  <li key={i} className={clsx("flex items-start gap-2 text-body leading-snug", it.state === "done" && "text-muted", it.state === "now" && "font-medium")}>
                    {it.state === "done" ? <CheckSquare className="h-4 w-4 shrink-0 text-good" /> : it.state === "now" ? <CircleDot className="h-4 w-4 shrink-0 text-accent" /> : <Square className="h-4 w-4 shrink-0 text-muted" />}
                    <span>{it.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {t?.rules && <section className="card px-4 py-3"><RulesBlock key={t.at} rules={t.rules} /></section>}
          {others.length > 0 && (
            <section className="card px-4 py-3.5" data-other-turns>
              <h2 className="text-body font-semibold">Other chats</h2>
              <ul className="-mx-2 mt-1">
                {others.map((o) => (
                  <li key={o.conversation}>
                    <button className="block w-full rounded-md px-2 py-1.5 text-left text-small hover:bg-raised" title={`Show conversation ${o.conversation}`} onClick={() => setPicked(o.conversation === latest?.conversation ? null : o.conversation)}>
                      <span className="flex gap-2"><span className="font-mono">{o.step ?? "?"} {o.stage ?? "?"}</span><span className="ml-auto shrink-0 text-muted">{ago(o.at, now)}</span></span>
                      <span className="block truncate text-muted">{(o.conversation ?? "").slice(0, 8)} · {o.wrap?.recap ?? o.plan?.find((i) => i.state === "now")?.text ?? "no summary"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const MAX_CARDS = 4;
const MAX_FILES = 8;

/** The step's files, each beside the cards that explain it, then the session documents that got cards. */
function Changed({ session, step, live, n }: { session: string; step: string; live: boolean; n: number }) {
  const g = useStepNotes(session, step);
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity }).data;
  const all = useCards(session).data;
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [step]);
  if (!all) return null;
  const cards = trailOrder(all.filter((c) => same(c.step, step)));
  const files = g ? fileRows(g, live) : []; // the cards still show when the notes cannot be read
  const root = cfg && g?.repoRoot ? `${g.repoRoot.replace(/\/$/, "")}/` : null;
  const docs = [...new Set(cards.filter((c) => c.in === "session").map((c) => c.file))];
  const of = (file: string, inSession: boolean) => cards.filter((c) => c.file === file && (c.in === "session") === inSession);
  const add = files.reduce((s, r) => s + r.add, 0);
  const del = files.reduce((s, r) => s + r.del, 0);
  const rows = [
    ...files.map((r) => ({ key: r.file, file: r.file, why: r.why, cards: of(r.file, false), href: root && !r.gone ? vscodeHref(cfg!.vscode, root + r.file) : undefined, to: undefined as string | undefined,
      size: r.add + r.del ? <><span className="text-good">+{r.add}</span> <span className="text-bad">−{r.del}</span></> : r.fresh && !r.gone ? <span className="text-good">new</span> : null })),
    ...docs.map((d) => ({ key: `doc:${d}`, file: d, why: undefined, cards: of(d, true), href: undefined, to: docHref(session, d), size: <span>document</span> })),
  ];
  const shown = more ? rows : rows.slice(0, MAX_FILES);
  return (
    <Question n={n} title="What changed, and why?" data-turn-changed aside={files.length > 0 && <>{files.length} {files.length === 1 ? "file" : "files"}{add + del > 0 && <span className="font-mono"> <span className="text-good">+{add}</span> <span className="text-bad">−{del}</span></span>}</>}>
      {g?.brief && <p className="max-w-[75ch] text-body leading-relaxed"><Inline>{g.brief}</Inline></p>}
      {g !== undefined && !rows.length && <p className="text-body text-muted">No file changed and no card left on this step yet.</p>}
      <ul className="mt-2 divide-y divide-line/70">
        {shown.map((r) => (
          <li key={r.key} className="grid gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]" data-changed-file={r.file}>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 text-small">
                {r.href ? <a href={r.href} className="min-w-0 truncate font-mono text-control text-ink hover:text-accent hover:underline" title={`Open ${r.file} in VS Code`}>{base(r.file)}</a>
                  : r.to ? <Link to={r.to} className="min-w-0 truncate font-mono text-control text-ink hover:text-accent hover:underline" title={`Read ${r.file}`}>{base(r.file)}</Link>
                  : <span className="min-w-0 truncate font-mono text-control text-muted" title={r.file}>{base(r.file)}</span>}
                <span className="shrink-0 font-mono text-label text-muted">{r.size}</span>
              </div>
              {r.why && <div className="text-small text-muted">{r.why}</div>}
            </div>
            <div className="min-w-0 space-y-0.5">
              {r.cards.slice(0, MAX_CARDS).map((c) => <CardLine key={c.id} session={session} card={c} />)}
              {r.cards.length > MAX_CARDS && <Link to={cardsHref(session, r.cards[MAX_CARDS]!)} className="text-small text-accent hover:underline">{r.cards.length - MAX_CARDS} more</Link>}
            </div>
          </li>
        ))}
      </ul>
      {rows.length > MAX_FILES && <button className="mt-1 block text-body text-accent hover:underline" onClick={() => setMore((m) => !m)}>{more ? "Show fewer" : `Show ${rows.length - MAX_FILES} more`}</button>}
      {cards.length > 0 && <Link to={cardsHref(session, cards[0]!)} className="mt-2 inline-block text-body text-accent hover:underline" data-read-cards>{cards.length === 1 ? "Read this card" : `Read these ${cards.length} cards`} →</Link>}
    </Question>
  );
}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

function CardLine({ session, card: c }: { session: string; card: Card }) {
  return (
    <Link to={cardsHref(session, c)} className="-mx-1.5 flex items-start gap-2 rounded-md px-1.5 py-0.5 text-body hover:bg-raised" title={c.text}>
      <KindPill kind={kindOf(c)} /><span className="min-w-0 text-ink">{c.title || c.anchor}</span>
    </Link>
  );
}
