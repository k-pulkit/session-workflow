import { anchorText } from "@shared/slug";
import clsx from "clsx";
import { AlertTriangle, BookOpen, Bot, ChevronDown, ChevronRight, CornerDownRight, ExternalLink, FolderTree, Puzzle, User, Wrench } from "lucide-react";
import type { Components } from "react-markdown";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { stageFromStatus, type DesignEntry, type SpecItem } from "@shared/design";
import { allSteps, type Mode, type Step } from "@shared/plan";
import { useQuery } from "@tanstack/react-query";
import { enc, filePath, get, sessionPath, type Config, type DesignTopic, vscodeHref } from "@/lib/api";
import type { StepCommits } from "@shared/batches";
import { copyText } from "@/components/Toast";
import { useDesignTopics, usePlan } from "@/lib/queries";
import { splitTitle, stepId } from "@/lib/selectedStep";
import { stepName, stepNo } from "@/lib/stage";
import { Inline, Markdown } from "@/components/Markdown";
import { CardBar, InlineDoc, useCards, useCardView } from "@/components/Cards";
import { DocComments } from "@/components/Comments";
import { Stepper, TypePill } from "@/components/Pills";
import { useSession } from "@/components/SessionLayout";
import { Split } from "@/components/Split";
import { Badge, Chip, ErrorNote } from "@/components/ui";

const LABEL_ICON: Record<string, typeof FolderTree> = { "File plan": FolderTree, Files: FolderTree, Hole: Puzzle, Owner: User, Tests: Wrench };

export function SpecRow({ it }: { it: SpecItem }) {
  const Icon = it.label ? LABEL_ICON[it.label] : undefined;
  return (
    <li className="flex gap-3 py-3 first:pt-0 last:pb-0">
      <span className="mt-px grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/10 text-small font-semibold text-accent">{it.n}</span>
      <div className="min-w-0 flex-1">
        {it.label && (
          <div className="mb-1 flex items-center gap-1.5 text-small font-semibold uppercase tracking-wide text-muted">
            {Icon && <Icon className="h-3.5 w-3.5" />} {it.label}
          </div>
        )}
        {it.question !== undefined ? (
          <>
            <div className="text-section font-medium leading-snug"><Inline>{it.question}</Inline></div>
            <div className="mt-1.5 flex gap-2 rounded-md border border-good/20 bg-good/[0.07] px-3 py-2 text-body leading-snug">
              <CornerDownRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" />
              <span className="min-w-0 flex-1"><Inline>{it.answer ?? ""}</Inline></span>
            </div>
          </>
        ) : (
          <div className="text-body leading-relaxed"><Inline>{it.answer ?? it.text}</Inline></div>
        )}
        {it.byAgent && <div className="mt-1.5"><Badge tone="accent"><Bot className="h-3 w-3" /> answered by the agent</Badge></div>}
      </div>
    </li>
  );
}

export function Folded({ title, children, open: start = false, icon }: { title: string; children: React.ReactNode; open?: boolean; icon?: React.ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="border-t border-line">
      <button className="flex w-full items-center gap-2 px-5 py-2.5 text-left text-body font-semibold text-muted hover:text-ink" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        {icon}
        {title}
      </button>
      {open && <div className="px-5 pb-4">{children}</div>}
    </div>
  );
}

export function BuildNotes({ notes }: { notes: string[] }) {
  return (
    <ul className="space-y-1.5">
      {notes.map((n, i) => (
        <li key={i} className="flex gap-2 text-body leading-snug">
          <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-muted/50" />
          <span className="min-w-0"><Inline>{n}</Inline></span>
        </li>
      ))}
    </ul>
  );
}

/** SPEC, BUILD notes and other sections of one entry. */
function EntryBody({ e, foldSpec, openSections }: { e: DesignEntry; foldSpec?: boolean; openSections?: boolean }) {
  const spec = (
    <>
      {e.spec.length > 0 && <ol>{e.spec.map((it) => <SpecRow key={it.line} it={it} />)}</ol>}
      {e.specExtra && <Markdown className="read-sm mt-3">{e.specExtra}</Markdown>}
    </>
  );
  const hasSpec = e.spec.length > 0 || !!e.specExtra;
  return (
    <>
      {(e.meta.length > 0 || e.intro) && (
        <div className="border-t border-line px-5 py-3">
          {e.meta.length > 0 && (
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-body">
              {e.meta.map((m, i) => <div key={i} className="contents"><dt className="text-muted">{m.key}</dt><dd className="min-w-0"><Inline>{m.value}</Inline></dd></div>)}
            </dl>
          )}
          {e.intro && <Markdown className="read-sm mt-2">{e.intro}</Markdown>}
        </div>
      )}
      {hasSpec && (foldSpec ? (
        <Folded title={`SPEC · ${e.spec.length} item${e.spec.length === 1 ? "" : "s"}`}>{spec}</Folded>
      ) : (
        <div className="border-t border-line px-5 py-4">
          <div className="mb-3 text-small font-semibold uppercase tracking-wide text-muted">SPEC</div>
          {spec}
        </div>
      ))}
      {e.buildNotes.length > 0 && (
        <Folded title={`BUILD notes · ${e.buildNotes.length}`} open={!foldSpec} icon={<Wrench className="h-3.5 w-3.5" />}>
          <BuildNotes notes={e.buildNotes} />
        </Folded>
      )}
      {e.sections.map((s) => (
        <Folded key={s.line} title={s.name} open={openSections || (!foldSpec && /review/i.test(s.name))}>
          {s.body ? <Markdown className="read-sm">{s.body}</Markdown> : <span className="text-body text-muted">Empty section.</span>}
        </Folded>
      ))}
    </>
  );
}

function EntryHead({ e, big, h1 }: { e: DesignEntry; big?: boolean; h1?: boolean }) {
  const Title = h1 ? "h1" : "div";
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        {e.step && <span className="font-mono text-small font-semibold text-muted">{stepName({ phase: e.phase, step: e.step })}</span>}
        {e.type && <TypePill type={e.type} />}
        {e.repo && <Chip mono title="Repo">{e.repo}</Chip>}
        {e.shape === "old" && <Badge tone="warn" title="Written by an older workflow: no Status line or no SPEC section">old shape</Badge>}
      </div>
      <Title className={clsx("mt-1 font-semibold leading-snug tracking-tight", big ? "text-section" : "text-section")}>
        <Inline>{e.title || e.heading || "Untitled design notes"}</Inline>
      </Title>
    </div>
  );
}

/** Implementation.md: the step in focus, with its Status as a stepper. */
/** `hero`: the Now page's card; its title is the page heading and the strip above already shows the stage. */
export function CurrentCard({ e, mode, session, file, hero }: { e: DesignEntry; mode: Mode; session: string; file: string; hero?: boolean }) {
  const { stage, detail } = stageFromStatus(e.status, "focus", e.type);
  return (
    <article className="border-l-2 border-accent/60">
      <div className="flex items-start gap-3 px-5 pb-4 pt-4">
        <EntryHead e={e} big h1={hero} />
        <Link to={`${filePath(session, file)}`} className="shrink-0 text-body text-accent hover:underline">Open {file}</Link>
      </div>
      {e.shape === "old" && !e.status ? (
        <div className="flex items-start gap-2.5 border-t border-line bg-warn/[0.06] px-5 py-3 text-body">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          <div className="min-w-0 flex-1">
            Written by an older workflow: no Status line{e.spec.length ? "" : " and no SPEC section"}, so the stage is unknown. The sections are shown as written.
            <Link to={sessionPath(session, "alignment")} className="ml-1 text-accent hover:underline">Checks has the fix</Link>.
          </div>
        </div>
      ) : (
        <div className="border-t border-line bg-raised/30 px-5 py-4">
          {!hero && <Stepper stage={stage} type={e.type} mode={mode} />}
          <div className={clsx("text-body text-muted", !hero && "mt-3")}>
            Status: <span className="text-ink">{e.status ?? "no Status line"}</span>
            {!e.status && detail === "" && " (the stage shown is a guess)"}
          </div>
        </div>
      )}
      <EntryBody e={e} openSections={e.shape === "old"} />
    </article>
  );
}

/** The step's commits as a cognitune range (`first^..last`), to paste into its Changes view; fetched once per phase, when a card opens. */
export function CognituneRange({ e }: { e: DesignEntry }) {
  const session = useSession();
  const q = useQuery({
    queryKey: ["plan", session, "phase-commits", String(e.phase)],
    queryFn: () => get<{ steps: StepCommits[] }>(`/api/phase-commits?s=${enc(session)}&phase=${enc(String(e.phase))}`),
    enabled: !!session && e.phase !== undefined && e.phase !== null && !!e.step,
    staleTime: 60_000,
  });
  const c = q.data?.steps.find((s) => s.step === e.step)?.commits ?? [];
  if (!c.length) return null;
  const range = `${c[0].hash.slice(0, 7)}^..${c[c.length - 1].hash.slice(0, 7)}`;
  return (
    <div className="flex items-center gap-2 border-t border-line px-5 py-2 text-small text-muted" data-cognitune title="Paste into cognitune's Changes view to walk, quiz or make cards on this step">
      <span>cognitune:</span>
      <code className="font-mono text-ink">{range}</code>
      <button className="text-accent hover:underline" onClick={() => void copyText(range, "Copied: paste it into cognitune's Changes view")}>copy</button>
    </div>
  );
}

export function TimelineItem({ e, last, jump }: { e: DesignEntry; last: boolean; jump: boolean }) {
  const [open, setOpen] = useState(jump);
  // A later jump to this entry (search hit, deep link) opens it too, not only the first render.
  useEffect(() => {
    if (jump) setOpen(true);
  }, [jump]);
  return (
    <li id={`design-${e.line}`} className={clsx("relative flex gap-4", jump && "flash rounded-lg")}>
      <div className="flex w-24 shrink-0 flex-col items-end pt-3.5 text-right">
        <span className="font-mono text-small tabular-nums text-muted">{e.date ?? "undated"}</span>
      </div>
      <div className="relative flex flex-col items-center">
        <span className="mt-4 h-2.5 w-2.5 rounded-full border-2 border-good bg-bg" />
        {!last && <span className="w-px flex-1 bg-line" />}
      </div>
      <div className="mb-3 min-w-0 flex-1 border-b border-line">
        <button className="row-hover flex w-full items-start gap-3 px-5 py-3 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <EntryHead e={e} />
          <span className="mt-1 flex shrink-0 items-center gap-2 text-small text-muted">
            {e.spec.length > 0 && <span>{e.spec.length} SPEC</span>}
            {e.buildNotes.length > 0 && <span>{e.buildNotes.length} notes</span>}
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </span>
        </button>
        {open && <><CognituneRange e={e} /><EntryBody e={e} foldSpec={false} /></>}
      </div>
    </li>
  );
}

/** Resolves a link in a topic (relative to its folder) to a session-relative path and anchor; null for external links. */
export function resolveTopicLink(from: string, href: string): { path: string; anchor?: string } | null {
  if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith("/")) return null;
  const [p, anchor] = href.split("#");
  if (!p) return { path: from, anchor };
  const parts = from.split("/").slice(0, -1);
  for (const x of p.split("/")) {
    if (!x || x === ".") continue;
    if (x === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(x);
  }
  return { path: parts.join("/"), anchor };
}

export const topicUrl = (session: string, path: string, anchor?: string) => `${sessionPath(session, "design")}?topic=${encodeURIComponent(path)}${anchor ? `#${anchor}` : ""}`;

/** The feature design: design/ topics (owned by session-plan) as a list and the rendered topic. */
function useTopics(session: string) {
  const q = useDesignTopics(session);
  const [sp] = useSearchParams();
  const { hash } = useLocation();
  const topics = q.data?.topics ?? [];
  const want = sp.get("topic");
  const cur: DesignTopic | undefined = topics.find((t) => t.path === want) ?? topics[0];
  const anchor = hash ? anchorText(hash.slice(1)) : "";
  return { q, topics, cur, anchor };
}

/** A topic title without the " — <session>" every file ends in. */
export function shortTitle(title: string, session: string): string {
  const cut = [" — ", " – ", " - "].map((d) => `${d}${session}`.toLowerCase()).find((x) => title.toLowerCase().endsWith(x));
  return cut ? title.slice(0, -cut.length) : title;
}

/** The topic's own text, line for line: no `## Contents` (the side pane lists the headings) and a short `#` title. */
export function topicText(text: string, session: string): string {
  const out: string[] = [];
  let skip = false;
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^#{1,2}\s/.test(line)) skip = /^##\s+Contents\s*$/i.test(line);
    // Blank, not dropped: cards name lines in the file, so every line keeps its number.
    if (skip) { out.push(""); continue; }
    out.push(!fence && /^#\s/.test(line) ? shortTitle(line.trimEnd(), session) : line);
  }
  return out.join("\n");
}

/** The design/ topics and the open topic's headings, for the page's side pane. */
function TopicNav({ session }: { session: string }) {
  const { q, topics, cur, anchor } = useTopics(session);
  return (
    <nav className="h-full overflow-y-auto bg-side py-2" aria-label="Design topics">
      <div className="px-4 pb-1 pt-1 text-label font-semibold uppercase tracking-wide text-muted">Feature design</div>
      {!q.data && !q.error && <div className="space-y-2 px-4 pt-2">{[1, 2, 3].map((i) => <div key={i} className="shimmer h-5 rounded bg-raised" />)}</div>}
      {q.data && !topics.length && <div className="px-4 py-2 text-body text-muted">No design/ folder yet.</div>}
      {topics.map((t) => {
        const on = t === cur;
        return (
          <div key={t.path} className="px-2">
            <Link
              to={topicUrl(session, t.path)}
              aria-current={on ? "page" : undefined}
              className={clsx("flex items-center gap-2 rounded-md px-2 py-1.5 text-body", on ? "bg-accent/12 font-medium text-ink" : "text-muted hover:bg-raised hover:text-ink")}
            >
              <BookOpen className={clsx("h-3.5 w-3.5 shrink-0", on ? "text-accent" : "text-muted/70")} />
              <span className="min-w-0 flex-1 truncate" title={t.title}>{shortTitle(t.title, session)}</span>
            </Link>
            {on && t.headings.some((h) => h.depth === 2 && h.text !== "Contents") && (
              <ul className="pb-1.5">
                {t.headings.filter((h) => (h.depth === 2 || h.depth === 3) && h.text !== "Contents").map((h) => (
                  <li key={h.line}>
                    <Link to={topicUrl(session, t.path, h.slug)} className={clsx("block truncate py-0.5 pr-2 text-small hover:text-accent", h.depth === 3 ? "pl-12" : "pl-8", anchor === h.slug ? "text-accent" : "text-muted")}>{h.text}</Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/** The plan steps that link to this topic, the open ones shown, the finished ones folded; each opens on Now. */
export function UsedBy({ session, path }: { session: string; path: string }) {
  const plan = usePlan(session).data;
  const steps = plan ? [...allSteps(plan.plan), ...allSteps(plan.done)].filter((s) => s.designLink?.path === path && s.marker !== "dropped") : [];
  if (!steps.length) return null;
  const chip = (s: Step) => (
    <Link key={stepId(s)} to={`${sessionPath(session, "now")}?step=${encodeURIComponent(stepId(s))}`} title={splitTitle(s.title).head} data-used-by={stepId(s)}
      className="inline-flex h-6 max-w-[17rem] items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 text-small text-ink hover:border-accent/50">
      <span aria-hidden className={clsx("h-1.5 w-1.5 shrink-0 rounded-full", s.marker === "done" ? "bg-good" : s.marker === "focus" ? "bg-accent" : "bg-line-strong")} />
      <span className="shrink-0 tabular-nums text-muted">{stepNo(s)}</span><span className="truncate">{splitTitle(s.title).head}</span>
    </Link>
  );
  const open = steps.filter((s) => s.marker !== "done");
  const done = steps.filter((s) => s.marker === "done");
  const few = steps.length <= 4;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5 text-small text-muted" data-used-by-list>
      <span className="mr-1">Used by</span>
      {(few ? steps : open).map(chip)}
      {!few && done.length > 0 && (
        <details className="[&[open]]:basis-full"><summary className="cursor-pointer select-none hover:text-ink">{done.length} finished step{done.length === 1 ? "" : "s"}</summary><div className="mt-1.5 flex flex-wrap gap-1.5">{done.map(chip)}</div></details>
      )}
    </div>
  );
}

function DesignTopics({ session }: { session: string }) {
  const { q, topics, cur, anchor } = useTopics(session);
  const [sp] = useSearchParams();
  const nav = useNavigate();
  useEffect(() => {
    if (!cur || !anchor) return;
    const t = setTimeout(() => {
      const el = document.getElementById(anchor);
      if (!el) return;
      el.scrollIntoView({ block: "start" });
      el.classList.remove("flash");
      void el.offsetWidth;
      el.classList.add("flash");
    }, 80);
    return () => clearTimeout(t);
  }, [cur, anchor]);
  const components = useMemo<Components>(() => ({
    a: ({ href, children: c }) => {
      const to = cur && href ? resolveTopicLink(cur.path, href) : null;
      if (!to) return <a href={href} target="_blank" rel="noreferrer">{c}</a>;
      const url = to.path.startsWith("design/") && to.path.endsWith(".md") ? topicUrl(session, to.path, to.anchor) : filePath(session, to.path);
      return <a href={url} onClick={(e) => { e.preventDefault(); nav(url); }}>{c}</a>;
    },
  }), [cur, session, nav]);
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity }).data;
  const vs = cfg && cur ? vscodeHref(cfg.vscode, `${cfg.root}/.claude/sessions/${session}/${cur.path}`) : null;
  const all = useCards(session).data ?? [];
  const cards = useMemo(() => all.filter((c) => c.in === "session" && c.file === cur?.path), [all, cur]);
  const view = useCardView(cards, sp.get("card"));
  if (q.error) return <ErrorNote error={(q.error as Error).message} />;
  if (!q.data) return <div className="shimmer h-24 rounded-lg bg-raised" />;
  if (!topics.length) {
    return (
      <div className="border-y border-line px-5 py-4 text-body text-muted">
        No <span className="font-mono">design/</span> folder yet. session-plan writes the feature design here, one file per topic (how the feature works now), and each step links its section with <span className="font-mono">design:</span>.
      </div>
    );
  }
  if (!cur) return null;
  return (
    <article className="min-w-0">
      <div className="sticky top-0 z-10 mb-3 flex items-center gap-3 border-b border-line bg-bg/95 py-1.5 backdrop-blur">
        <span className="min-w-0 flex-1 truncate font-mono text-small text-muted">{cur.path}</span>
        <CardBar view={view} />
        <Link to={filePath(session, cur.path)} className="shrink-0 text-small text-muted hover:text-ink">Raw</Link>
        {vs && <a className="flex shrink-0 items-center gap-1 text-small text-accent hover:underline" href={vs}>VS Code <ExternalLink className="h-3 w-3" /></a>}
      </div>
      <UsedBy session={session} path={cur.path} />
      <article data-doc className="doc-sheet"><InlineDoc key={cur.path} session={session} text={topicText(cur.text, session)} cards={cards} all={all} view={view} anchors components={components} /></article>
      <DocComments key={`c:${cur.path}`} session={session} p={cur.path} />
    </article>
  );
}

/** The feature design: design/ topics in a side pane and the open topic. The step in focus and finished steps live on Now. */
export function DesignPage() {
  const session = useSession();
  // The topic list sits in a resizable, foldable side pane, like the Files list (cognitune's Split).
  return (
    <Split
      id="design"
      collapsible
      initial={240}
      min={180}
      max={420}
      left={<TopicNav session={session} />}
      right={<div className="h-full min-w-0 overflow-auto"><div className="mx-auto w-full max-w-[var(--page-width)] px-6 pb-16 pt-3 lg:px-8" id="design-topics">
        <DesignTopics session={session} />
      </div></div>}
    />
  );
}
