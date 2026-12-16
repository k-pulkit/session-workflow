import clsx from "clsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, BookText, Check, ChevronDown, ChevronRight, ChevronsUpDown, FileText, FolderOpen, Layers, LayoutDashboard, ListChecks, PanelRight, PenTool, Search, ShieldCheck } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Outlet, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { enc, filePath, get, sessionPath, type Config, type SessionRow, type SessionSummary } from "@/lib/api";
import { keyReader } from "@/lib/keys";
import { useMtimeWatch } from "@/lib/watch";
import { PendingTray } from "./Comments";
import { useAlignment, usePlan, useDesignTopics } from "@/lib/queries";
import { ModePill } from "./Pills";
import { Split } from "./Split";
import { SessionPane } from "./SessionPane";
import { useCards, useCardsSeen } from "./Cards";
import { isNewCard } from "@/lib/cards";
import { useWide } from "@/lib/wide";
import { ErrorNote, Progress } from "./ui";

/** The workflow files, listed first, in the order you use them. */
const WORK = ["Plan.md", "Session.md", "Requirements.md", "Implementation.md", "Design.md", "Journal.md", "reference.md", "PlanDone.md", "ImplementationDone.md", "DesignDone.md"];

export function useSession() {
  const { session = "" } = useParams();
  return session;
}

export function useSummary(session: string) {
  return useQuery({ queryKey: ["session", session], queryFn: () => get<SessionSummary>(`/api/session?s=${enc(session)}`), enabled: !!session });
}

function NavRow({ to, active, children, dim, title, extra }: { to: string; active?: boolean; children: ReactNode; dim?: boolean; title?: string; extra?: ReactNode }) {
  return (
    <div className="group relative px-2">
      <Link
        to={to}
        title={title}
        aria-current={active ? "page" : undefined}
        className={clsx(
          "flex items-center gap-2 truncate rounded-md py-1 pl-2 pr-7 font-mono text-body transition-colors",
          active ? "nav-on" : "hover:bg-raised",
          !active && (dim ? "text-muted" : "text-ink"),
        )}
      >
        <FileText className={clsx("h-3.5 w-3.5 shrink-0", active ? "text-accent" : "text-muted/70")} />
        <span className="truncate">{children}</span>
      </Link>
      {extra}
    </div>
  );
}

export interface NavExtras {
  /** Extra controls on a row (e.g. the soft-delete button), keyed by section. */
  rowExtra?: (section: string, path: string) => ReactNode;
  /** Extra content at the end of a section (e.g. "archive N oldest"). */
  sectionExtra?: (section: string, count: number) => ReactNode;
}

function Section({ name, items, bright, current, session, extras, filter }: {
  name: string; items: { p: string; label: string }[]; bright?: boolean; current: string | null; session: string; extras?: NavExtras; filter: string;
}) {
  const [open, setOpen] = useState(true);
  const [more, setMore] = useState(false);
  const shown = filter ? items.filter((x) => x.p.toLowerCase().includes(filter)) : items;
  if (!shown.length) return null;
  const max = filter ? 999 : 6;
  const showAll = more || shown.findIndex((x) => x.p === current) >= max;
  return (
    <div className="mt-4">
      <button onClick={() => setOpen((o) => !o)} className={clsx("flex w-full items-center gap-1 px-4 py-1 text-label font-semibold uppercase tracking-wide", bright ? "text-ink/80" : "text-muted")}>
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        {name}
        <span className="ml-auto rounded-full bg-raised px-1.5 text-label font-normal tabular-nums">{shown.length}</span>
      </button>
      {open && (
        <>
          {shown.slice(0, showAll ? shown.length : max).map((x) => (
            <NavRow key={x.p} to={filePath(session, x.p)} active={x.p === current} dim={!bright} title={x.p} extra={extras?.rowExtra?.(name, x.p)}>
              {x.label}
            </NavRow>
          ))}
          {shown.length > max && (
            <button className="px-4 py-0.5 text-small text-accent hover:underline" onClick={() => setMore((m) => !m)}>
              {showAll ? "show less" : `+${shown.length - max} more`}
            </button>
          )}
          <div className="px-2">{extras?.sectionExtra?.(name, items.length)}</div>
        </>
      )}
    </div>
  );
}

/** The session's files, grouped like the Python dashboard's sidebar, with a filter box. */
export function SessionSidebar({ extras }: { extras?: NavExtras }) {
  const session = useSession();
  const [sp] = useSearchParams();
  const current = sp.get("p");
  const sum = useSummary(session);
  const topics = useDesignTopics(session);
  const [filter, setFilter] = useState("");
  const f = sum.data?.files;
  const strip = (pre: string, arr: { path: string }[]) => arr.map((e) => ({ p: e.path, label: e.path.slice(pre.length) }));
  const work = f ? WORK.filter((n) => f.core.includes(n)).map((n) => ({ p: n, label: n })) : [];
  const rest = f ? f.core.filter((n) => !WORK.includes(n)).sort((a, b) => (f.core_mtime[b] ?? 0) - (f.core_mtime[a] ?? 0)).map((n) => ({ p: n, label: n })) : [];
  const q = filter.trim().toLowerCase();
  return (
    <aside className="flex h-full w-full flex-col overflow-y-auto bg-side pb-6" aria-label="Session files">
      <div className="sticky top-0 z-10 bg-side px-3 pb-1 pt-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input className="input pl-8" placeholder="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter files" />
        </div>
      </div>
      {sum.error && <div className="px-3"><ErrorNote error={(sum.error as Error).message} /></div>}
      {!f && <div className="space-y-2 px-4 pt-4">{[1, 2, 3, 4, 5].map((i) => <div key={i} className="shimmer h-5 rounded bg-raised" />)}</div>}
      {f && (
        <>
          <Section name="Workflow" bright items={work} current={current} session={session} extras={extras} filter={q} />
          <Section name="Design" bright items={strip("design/", (topics.data?.topics ?? []).map((t) => ({ path: t.path })))} current={current} session={session} extras={extras} filter={q} />
          <Section name="Learnings" bright items={strip("learnings/", f.learnings)} current={current} session={session} extras={extras} filter={q} />
          <Section name="Other" items={rest} current={current} session={session} extras={extras} filter={q} />
          <Section name="Drafts" items={strip("drafts/", f.drafts)} current={current} session={session} extras={extras} filter={q} />
          <Section name="Lenses" items={strip("lenses/", f.lenses)} current={current} session={session} extras={extras} filter={q} />
        </>
      )}
    </aside>
  );
}

// Kiro-style doc tabs (design/cards.md § View): each session file read whole with its cards in place, each with its g-key.
// Requirements shows only when the session has a Requirements.md; Checks carries its issue count.
/**
 * What is happening first (Now, Turns, Cards), then the documents in the order they are written, then the history, then
 * the tools at the right edge. Turns, Checks and Rules keep the older routes (turn, alignment, overview).
 * `key` is the letter in lib/keys.ts, one that is in the label.
 */
export const TABS = [
  { sub: "now", label: "Now", icon: LayoutDashboard, key: "n", group: "home" },
  { sub: "turn", label: "Turns", icon: Activity, key: "t", group: "home" },
  { sub: "cards", label: "Cards", icon: Layers, key: "c", group: "home" },
  { sub: "requirements", label: "Requirements", icon: ShieldCheck, key: "r", group: "docs" },
  { sub: "plan", label: "Plan", icon: ListChecks, key: "p", group: "docs" },
  { sub: "design", label: "Design", icon: PenTool, key: "d", group: "docs" },
  { sub: "implementation", label: "Implementation", icon: FileText, key: "i", group: "docs" },
  { sub: "journal", label: "Journal", icon: BookText, key: "j", group: "history" },
  { sub: "file", label: "Files", icon: FolderOpen, key: "f", group: "tools" },
  { sub: "overview", label: "Rules", icon: Check, key: "u", group: "tools" },
  { sub: "alignment", label: "Checks", icon: AlertTriangle, key: "k", group: "tools" },
] as const;

const TAB_OF: Record<string, string> = { "": "now", tasks: "now", review: "now" };

/** Which tab a path is on; old page names map to the tab that holds them now. */
export function tabOf(pathname: string, session: string): string {
  const rest = pathname.slice(sessionPath(session).length).replace(/^\//, "");
  const first = rest.split("/")[0] ?? "";
  return TAB_OF[first] ?? first;
}

/** Opens pages, their parts and the side pane from the keyboard (lib/keys.ts); ignored while typing. */
function useTabKeys(session: string) {
  const nav = useNavigate();
  const loc = useLocation();
  const here = useRef(loc);
  here.current = loc;
  const hasReq = !!useSummary(session).data?.files.core.includes("Requirements.md");
  const [alt, setAlt] = useState(false);
  useEffect(() => {
    const read = keyReader();
    const on = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAlt(e.type === "keydown");
      if (e.type === "keydown" && (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]")) return;
      const to = read(e, Date.now());
      if (!to) return;
      // Capture phase plus stop: the page's own keys never see a letter that was ours.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (to === "wait" || (to.sub === "requirements" && !hasReq)) return;
      if (to.pane) return void window.dispatchEvent(new Event("sui:pane"));
      // A part of Now is a tab of the step on the screen: keep which step that is.
      const at = here.current;
      const step = to.sub === "now" && tabOf(at.pathname, session) === "now" ? new URLSearchParams(at.search).get("step") : null;
      const q = [step && `step=${enc(step)}`, to.search].filter(Boolean).join("&");
      nav(`${sessionPath(session, to.sub)}${q ? `?${q}` : ""}${to.hash ? `#${to.hash}` : ""}`);
    };
    const off = () => setAlt(false); // Alt+Tab leaves without a keyup
    window.addEventListener("keydown", on, { capture: true });
    window.addEventListener("keyup", on, { capture: true });
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", on, { capture: true });
      window.removeEventListener("keyup", on, { capture: true });
      window.removeEventListener("blur", off);
    };
  }, [nav, session, hasReq]);
  return alt;
}

/** A tab's name; while Alt is held its shortcut letter is underlined, as in a desktop menu. */
function KeyLabel({ label, k, on }: { label: string; k: string; on: boolean }) {
  const i = label.toLowerCase().indexOf(k);
  if (!on || i < 0) return <>{label}</>;
  return <span>{label.slice(0, i)}<u className="font-semibold text-accent underline-offset-4" data-key-hint>{label[i]}</u>{label.slice(i + 1)}</span>;
}

/** Session name with a dropdown of every session and its progress. */
function SessionSwitcher({ session, where }: { session: string; where?: string }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => get<SessionRow[]>("/api/sessions"), staleTime: 10_000 });
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", click);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", click); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div ref={box} className="relative min-w-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className="-ml-2 flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left hover:bg-raised"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={where ? `Switch session (${where})` : "Switch session"}
      >
        <span className="max-w-[16rem] truncate text-section font-semibold tracking-tight">{session}</span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted" />
      </button>
      {open && (
        <div className="card absolute left-0 top-full z-50 mt-1 bg-panel max-h-[60vh] w-[360px] overflow-auto py-1 shadow-xl" role="listbox">
          <div className="px-3 pb-1 pt-1.5 text-label font-semibold uppercase tracking-wide text-muted">Sessions</div>
          {sessions.data?.map((r) => (
            <button
              key={r.name}
              role="option"
              aria-selected={r.name === session}
              onClick={() => { setOpen(false); nav(sessionPath(r.name)); }}
              className={clsx("flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-raised", r.name === session && "bg-accent/8")}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium">{r.name}</span>
                <Progress className="mt-1.5 !h-1" done={r.plan.done} total={r.plan.total} />
              </span>
              <span className="shrink-0 text-small tabular-nums text-muted">{r.plan.done}/{r.plan.total}</span>
              {r.name === session && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TabLink({ to, active, label, k, hint, count }: { to: string; active: boolean; label: string; k: string; hint: boolean; count?: { n: number; warn: boolean } }) {
  return (
    <Link to={to} aria-current={active ? "page" : undefined} className="tab" title={`Alt+${k.toUpperCase()}`} aria-keyshortcuts={`Alt+${k.toUpperCase()}`}>
      <KeyLabel label={label} k={k} on={hint} />
      {count && (
        <span data-drift-badge title={`${count.n} ${count.n === 1 ? "issue" : "issues"} in the session files`}
          className={clsx("rounded-full px-1.5 text-label font-semibold tabular-nums", count.warn ? "bg-warn/15 text-warn" : "bg-raised text-muted")}>{count.n}</span>
      )}
    </Link>
  );
}

/**
 * Wraps the tab bar: when the tabs run past the right edge (a 420 px window cuts off after "Tasks"),
 * a fade with a chevron shows there is more to scroll to. The fade goes once the end is in view.
 */
function TabScroll({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const nav = box.current?.querySelector("nav");
    if (!nav) return;
    const check = () => setMore(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2);
    check();
    nav.addEventListener("scroll", check, { passive: true });
    // The nav narrows when the Split pane is dragged, with no window resize.
    // Guarded: jsdom in the tests has no ResizeObserver.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    ro?.observe(nav);
    return () => { nav.removeEventListener("scroll", check); ro?.disconnect(); };
  }, []);
  return (
    <div ref={box} className="relative">
      {children}
      {more && (
        <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 flex w-12 items-center justify-end bg-gradient-to-l from-side to-transparent pr-1 text-muted">
          <ChevronRight className="h-4 w-4" />
        </div>
      )}
    </div>
  );
}

const PANE_KEY = "sui:session-pane";

/** The side pane's button: closed by default; the count says how many cards came since they were last looked at. */
function PaneButton({ session, open, onToggle }: { session: string; open: boolean; onToggle: () => void }) {
  const cards = useCards(session).data;
  const { seen } = useCardsSeen(session, cards);
  const fresh = (cards ?? []).filter((c) => isNewCard(c, seen)).length;
  return (
    <button onClick={onToggle} aria-pressed={open} data-pane-toggle title={`${open ? "Close" : "Open"} the side pane: the step, this turn, its cards and files (key ] or Alt+S)`}
      className={clsx("flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-body transition", open ? "border-accent/40 bg-sel text-accent" : "border-line bg-panel text-muted hover:text-ink")}>
      <PanelRight className="h-4 w-4" /> Turn and cards
      {!open && fresh > 0 && <span className="new-badge">{fresh}</span>}
    </button>
  );
}

/** Two rows: the session with its mode, search and progress; then the pages: documents, history, and the tools at the right. */
function SessionHeader({ session, pane }: { session: string; pane: ReactNode }) {
  const loc = useLocation();
  const tab = tabOf(loc.pathname, session);
  const plan = usePlan(session);
  const sum = useSummary(session);
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity });
  const align = useAlignment(session);
  const drift = align.data?.sessions[0] ? align.data.sessions[0].counts.error + align.data.sessions[0].counts.warn : 0;
  const errors = align.data?.sessions[0]?.counts.error ?? 0;
  const p = sum.data?.plan;
  const hasReq = !!sum.data?.files.core.includes("Requirements.md");
  const alt = useTabKeys(session);
  const where = cfg.data?.repo ? `${cfg.data.repo}${cfg.data.branch ? `@${cfg.data.branch}` : ""}` : undefined;
  return (
    <header className="relative z-30 shrink-0 border-b border-line bg-side px-4 pt-2.5 lg:px-8" data-session-header>
      <div className="flex items-center gap-3">
        <SessionSwitcher session={session} where={where} />
        {plan.data && <ModePill mode={plan.data.plan.mode} raw={plan.data.plan.modeRaw} />}
        <span className="flex-1" />
        {pane}
        <button
          onClick={() => window.dispatchEvent(new Event("sui:palette"))}
          className="flex h-8 shrink-0 items-center gap-2 rounded-md border border-line bg-panel px-2.5 text-body text-muted transition hover:text-ink md:w-52"
          title="Search every session (Ctrl/Cmd+K)"
          aria-label="Search"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden flex-1 text-left md:inline">Search</span>
          <kbd className="kbd hidden md:inline-flex">Ctrl K</kbd>
        </button>
        {p && (
          <div className="hidden shrink-0 items-center gap-2.5 text-small text-muted sm:flex" title={`${p.done} of ${p.total} steps done (Plan.md and PlanDone.md)`}>
            <span className="tabular-nums"><b className="font-semibold text-ink">{p.done}</b> of {p.total} steps</span>
            <Progress className="!h-1.5 w-20" done={p.done} total={p.total} />
          </div>
        )}
      </div>
      <TabScroll>
        <nav className="mt-1.5 flex items-center gap-5 overflow-x-auto" aria-label="Session pages">
          {TABS.filter((t) => t.sub !== "requirements" || hasReq).map((t, i, shown) => (
            <Fragment key={t.sub}>
              {i > 0 && t.group !== shown[i - 1]!.group && (t.group === "tools"
                ? <span className="min-w-2 flex-1" aria-hidden data-tab-space />
                : <span className="h-4 w-px shrink-0 bg-line-strong" aria-hidden data-tab-divider />)}
              <TabLink to={sessionPath(session, t.sub)} active={tab === t.sub} label={t.label} k={t.key} hint={alt}
                count={t.sub === "alignment" && drift > 0 ? { n: drift, warn: errors > 0 } : undefined} />
            </Fragment>
          ))}
        </nav>
      </TabScroll>
    </header>
  );
}

/** Frame for every page of one session: the header and tabs, the page, and live refresh when files change. */
export function SessionLayout({ extras }: { extras?: NavExtras }) {
  const session = useSession();
  const qc = useQueryClient();
  const loc = useLocation();
  const onFiles = tabOf(loc.pathname, session) === "file";
  useMtimeWatch(session, ["Plan.md", "Implementation.md", "Design.md", "Journal.md", "PlanDone.md", "Requirements.md", "ImplementationDone.md", "DesignDone.md", "Session.md"], () => {
    for (const k of ["session", "plan", "coverage", "design", "design-topics", "session-md", "requirements", "alignment", "workflow"]) void qc.invalidateQueries({ queryKey: [k, session] });
    void qc.invalidateQueries({ queryKey: ["sessions"] });
    void qc.invalidateQueries({ queryKey: ["alignment", "all"] });
  });
  // The Session pane opens beside the page from the header's button, and stays as the user left it.
  // Under ~900 px the turn is its own page (/turn).
  const wide = useWide();
  const [paneOpen, setPaneOpen] = useState(() => { try { return localStorage.getItem(PANE_KEY) === "open"; } catch { return false; } });
  const togglePane = useCallback(() => setPaneOpen((o) => {
    try { localStorage.setItem(PANE_KEY, o ? "closed" : "open"); } catch { /* private window */ }
    return !o;
  }), []);
  // The Turns page tells the pane's story at full width, so it offers no pane.
  const canPane = wide && tabOf(loc.pathname, session) !== "turn";
  const nav = useNavigate();
  // Alt+S opens and closes the pane; where there is none, the Turns page says the same.
  useEffect(() => {
    const on = () => (canPane ? togglePane() : nav(sessionPath(session, "turn")));
    window.addEventListener("sui:pane", on);
    return () => window.removeEventListener("sui:pane", on);
  }, [canPane, togglePane, nav, session]);
  useEffect(() => {
    if (!canPane) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== "]" || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]")) return;
      togglePane();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [canPane, togglePane]);
  const page = (
        <div className="flex h-full min-h-0">
          {onFiles ? (
            // Files: the file list in a resizable, foldable side pane (cognitune's Split).
            <Split
              id="files"
              collapsible
              initial={256}
              min={180}
              max={480}
              left={<SessionSidebar extras={extras} />}
              right={<div className="h-full min-w-0 overflow-auto" id="page-scroll"><Outlet /></div>}
              className="flex-1"
            />
          ) : (
            <div className="min-w-0 flex-1 overflow-auto" id="page-scroll">
              <Outlet />
            </div>
          )}
        </div>
  );
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <SessionHeader session={session} pane={canPane && <PaneButton session={session} open={paneOpen} onToggle={togglePane} />} />
        <div className="min-h-0 flex-1">
          <Split id="session-pane" side="right" hidden={!canPane || !paneOpen} initial={320} min={260} max={560} left={page} right={<SessionPane session={session} />} />
        </div>
      </div>
      <PendingTray session={session} />
    </div>
  );
}
