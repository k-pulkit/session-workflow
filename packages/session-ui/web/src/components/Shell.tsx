// Rail (NavItem with `badge`), status bar layout and ZoomControl copied from cognitune 0.7.3,
// web/src/components/Shell.tsx. Dropped there: the model-health part, the jobs and Activity parts,
// the shortcut sheet and Ctrl+H (cognitune-only data). session-ui keeps its own rail items,
// search button and palette.
import { phaseProgress } from "@shared/plan";
import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { Activity, ChevronsLeft, FileDiff, FlaskConical, GitBranch, ChevronsRight, HelpCircle, ListChecks, Monitor, Moon, Search, Settings, Sun } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch } from "react-router-dom";
import { enc, get, sessionPath, type Config, type SessionRow } from "@/lib/api";
import { usePlan } from "@/lib/queries";
import { stepId } from "@/lib/selectedStep";
import { focusSession } from "@/lib/focus";
import { useWide } from "@/lib/wide";
import { useTheme, type ThemePref } from "@/lib/theme";
import { useZoom } from "@/lib/zoom";
import { Palette } from "./Palette";
import { TABS, tabOf } from "./SessionLayout";
import { STATE_LABEL, turnState, useTurn } from "./TurnPane";
import { ProgressCard } from "./SessionPane";

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="7" fill="rgb(var(--accent))" />
      <path d="M9 11h14M9 16h10M9 21h12" stroke="white" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

const railCls = (active: boolean) =>
  clsx(
    "relative grid h-12 w-12 shrink-0 place-items-center transition-colors",
    active ? "text-ink before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent" : "text-muted hover:text-ink",
  );

/** Activity-bar button: icon only, name in the tooltip, 2px bar on the left when active, an optional count badge. */
export function NavItem({ to, icon, label, end, badge }: { to: string; icon: ReactNode; label: string; end?: boolean; badge?: number }) {
  return (
    <NavLink to={to} end={end} title={label} aria-label={label} className={({ isActive }) => railCls(isActive)}>
      {icon}
      {!!badge && (
        <span data-badge className="absolute bottom-2 right-1.5 min-w-[16px] rounded-full bg-accent px-1 text-center text-label font-semibold leading-4 text-accent-ink">{badge > 99 ? "99+" : badge}</span>
      )}
    </NavLink>
  );
}

const NEXT: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };

/** App frame: a 48 px rail on the left, the page on the right, a status bar below; Ctrl/Cmd+K opens search. */
/**
 * Reloads the page when the server starts serving a newer build, so an open tab never keeps running old code
 * after a rebuild (the user saw a "stuck" pane that was only an old bundle). "" (dev, not built) never reloads.
 */
export function useReloadOnNewBuild(ms = 10_000) {
  const first = useRef<string | null>(null);
  const id = useQuery({ queryKey: ["build"], queryFn: () => get<{ id: string }>("/api/build"), refetchInterval: ms, retry: false }).data?.id;
  useEffect(() => {
    if (!id) return;
    if (first.current === null) first.current = id;
    else if (id !== first.current) window.location.reload();
  }, [id]);
}

export function Shell() {
  useReloadOnNewBuild();
  const m = useMatch("/s/:session/*");
  const session = m?.params.session;
  const { pref, setPref } = useTheme();
  const [palette, setPalette] = useState(false);
  const [docked, setDocked] = useState(() => localStorage.getItem("sui:rail") === "docked");
  const dock = (on: boolean) => { setDocked(on); localStorage.setItem("sui:rail", on ? "docked" : "folded"); };
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity });
  const rows = useQuery({ queryKey: ["sessions"], queryFn: () => get<SessionRow[]>("/api/sessions"), staleTime: 10_000 });
  const shown = session ?? focusSession(rows.data, cfg.data?.session ?? "");
  const turn = useTurn(shown);
  // The Turn pane is its own page only below 900 px; wide windows already show it beside the page.
  const wide = useWide();
  const ThemeIcon =pref === "dark" ? Moon : pref === "light" ? Sun : Monitor;
  const icon = "h-6 w-6";
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
        return;
      }
      const typing = (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]");
      if (!typing && e.key === "/" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setPalette(true);
      }
    };
    const open = () => setPalette(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("sui:palette", open);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("sui:palette", open);
    };
  }, []);
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        {docked ? (
          <DockedRail shown={shown} rows={rows.data ?? []} waits={turnState(turn.data) === "waiting"} onSearch={() => setPalette(true)} onFold={() => dock(false)} />
        ) : (
        <aside className="flex w-12 shrink-0 flex-col items-stretch overflow-y-auto bg-rail" aria-label="App">
          <NavLink to="/" className="grid h-12 place-items-center" title="session-ui: sessions" aria-label="session-ui: sessions">
            <Logo className="h-6 w-6" />
          </NavLink>
          {/* A session page has its own search box in the header. */}
          {!session && <button className={railCls(palette)} onClick={() => setPalette(true)} title="Search (Ctrl/Cmd+K)" aria-label="Search">
            <Search className={icon} strokeWidth={1.5} />
          </button>}
          {/* Session and Turn follow the session shown, else the one in focus; the logo opens the list. */}
          {shown && <NavItem to={sessionPath(shown)} icon={<ListChecks className={icon} strokeWidth={1.5} />} label={`${shown}: now`} />}
          {shown && !wide && <NavItem to={sessionPath(shown, "turn")} icon={<Activity className={icon} strokeWidth={1.5} />} label={`${shown}: turn`} badge={turnState(turn.data) === "waiting" ? 1 : 0} />}
          <div className="flex-1" />
          <NavItem to="/settings" icon={<Settings className={icon} strokeWidth={1.5} />} label="Settings: theme, workflow, storage, checks" />
          <NavItem to="/help" icon={<HelpCircle className={icon} strokeWidth={1.5} />} label="Help: skills, flow, words" />
          <button className={railCls(false)} onClick={() => dock(true)} title="Show the panel: sessions and pages" aria-label="Unfold the rail">
            <ChevronsRight className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </aside>
        )}
        <main className="min-w-0 flex-1 overflow-hidden">
          <Outlet />
        </main>
      </div>
      <footer className="flex h-[22px] shrink-0 items-center gap-1 border-t border-line bg-status px-2 text-small text-muted">
        {/* Folder name only (full path in the tooltip), like cognitune's status bar. */}
        {cfg.data && <span className="truncate px-1.5" title={cfg.data.root}>{cfg.data.root.split("/").filter(Boolean).pop()}</span>}
        {session && <StatusSegments session={session} />}
        <div className="flex-1" />
        {session && <AgentWidget session={session} />}
        <ZoomControl />
        <button onClick={() => setPref(NEXT[pref])} title={`Theme: ${pref} (click to change)`} className="flex items-center gap-1 px-1.5 hover:bg-raised hover:text-ink">
          <ThemeIcon className="h-3 w-3" /> <span className="capitalize">{pref}</span>
        </button>
      </footer>
      {palette && <Palette session={session} onClose={() => setPalette(false)} />}
    </div>
  );
}

/** Status-bar zoom: minus, the level (click to reset), plus. Ctrl+= / Ctrl+- / Ctrl+0 do the same. */
function ZoomControl() {
  const { zoom, setZoom, step } = useZoom();
  const btn = "px-1 hover:bg-raised hover:text-ink";
  return (
    <span className="flex items-center" title="Zoom the whole app. Ctrl+= in, Ctrl+- out, Ctrl+0 back to 100%">
      <button className={btn} onClick={() => step(-1)} aria-label="Zoom out">−</button>
      <button className={clsx(btn, "tabular-nums", zoom !== 1 && "text-accent")} onClick={() => setZoom(1)} aria-label="Reset zoom">{Math.round(zoom * 100)}%</button>
      <button className={btn} onClick={() => step(1)} aria-label="Zoom in">+</button>
    </span>
  );
}

// The rail does not know whether the session has a Requirements.md, so it leaves that page to the header.
const PAGES = TABS.filter((t) => t.sub !== "requirements");

function RailRow({ to, children, meta, metaTone, end }: { to: string; children: ReactNode; meta?: ReactNode; metaTone?: "warn"; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => clsx("flex items-center gap-2 rounded-md px-2 py-[5px] text-body text-ink transition-colors", isActive ? "nav-on" : "hover:bg-raised")}>
      {children}
      {meta !== undefined && <span className={clsx("ml-auto shrink-0 text-label", metaTone === "warn" ? "font-medium text-warn" : "text-muted")}>{meta}</span>}
    </NavLink>
  );
}

/**
 * The unfolded rail (Grafana's docked menu): sessions with their progress, the shown session's pages
 * with a count where one helps, then settings and help. The folded rail stays the 48 px icon column.
 */
export function DockedRail({ shown, rows, waits, onSearch, onFold }: { shown?: string; rows: SessionRow[]; waits: boolean; onSearch: () => void; onFold: () => void }) {
  const loc = useLocation();
  const tab = shown ? tabOf(loc.pathname, shown) : "";
  const cur = rows.find((r) => r.name === shown);
  const label = "mb-1 mt-3 px-2 text-label font-semibold uppercase tracking-[0.06em] text-muted";
  return (
    <aside className="flex w-[220px] shrink-0 flex-col overflow-y-auto border-r border-line bg-side px-2 py-2" aria-label="App" data-rail-docked>
      <div className="flex items-center gap-2 px-1.5 pb-2">
        <NavLink to="/" title="All sessions"><Logo className="h-6 w-6" /></NavLink>
        <span className="text-body font-semibold">session-ui</span>
        <button className="ml-auto rounded p-1 text-muted hover:bg-raised hover:text-ink" onClick={onFold} title="Fold to icons" aria-label="Fold the rail"><ChevronsLeft className="h-4 w-4" /></button>
      </div>
      <button onClick={onSearch} className="flex items-center gap-2 rounded-md border border-line bg-panel px-2 py-1 text-small text-muted hover:text-ink" aria-label="Search">
        <Search className="h-3.5 w-3.5" /> Search <span className="ml-auto font-mono text-label">Ctrl K</span>
      </button>
      <div className={label}>Sessions</div>
      {rows.map((r) => (
        <RailRow key={r.name} to={sessionPath(r.name)} meta={`${r.plan.done}/${r.plan.total}`}>
          <span className={clsx("h-2 w-2 shrink-0 rounded-full", r.plan.focus ? "bg-accent" : "bg-line")} title={r.plan.focus ? "a step is in focus" : "no step in focus"} />
          <span className="min-w-0 truncate" title={r.name}>{r.name}</span>
        </RailRow>
      ))}
      {shown && (
        <>
          {PAGES.map((t, i) => {
            const open = cur ? cur.plan.total - cur.plan.done : 0;
            const meta = t.sub === "plan" && open > 0 ? `${open} open` : t.sub === "turn" && waits ? "waits" : undefined;
            const head = i === 0 || PAGES[i - 1]!.group !== t.group ? ({ home: "This session", docs: "Documents", turn: "Agent", work: "Activity" } as Record<string, string>)[t.group] : null;
            return (
              <Fragment key={t.sub}>
              {head && <div className={label}>{head}</div>}
              <NavLink data-rail-page={t.sub} to={sessionPath(shown, t.sub)} aria-current={tab === t.sub ? "page" : undefined}
                className={clsx("flex items-center gap-2 rounded-md px-2 py-[5px] text-body text-ink transition-colors", tab === t.sub ? "nav-on" : "hover:bg-raised")}>
                <t.icon className={clsx("h-4 w-4 shrink-0", tab === t.sub ? "text-accent" : "text-muted")} strokeWidth={1.75} />
                {t.label}
                {meta && <span className={clsx("ml-auto text-label", meta === "waits" ? "font-medium text-warn" : "text-muted")}>{meta}</span>}
              </NavLink>
              </Fragment>
            );
          })}
        </>
      )}
      <div className="flex-1" />
      <RailRow to="/settings"><Settings className="h-4 w-4 text-muted" strokeWidth={1.75} />Settings</RailRow>
      <RailRow to="/help"><HelpCircle className="h-4 w-4 text-muted" strokeWidth={1.75} />Help</RailRow>
    </aside>
  );
}

/**
 * The status bar's live segments (VS Code style, one fact each): branch and commits ahead, the tests from the
 * last wrap, and the step's uncommitted and unnoted files. The step and its stage are on Now, the turn in the widget.
 */
export function StatusSegments({ session }: { session: string }) {
  const git = useQuery({ queryKey: ["git"], queryFn: () => get<{ branch: string; ahead: number | null }>("/api/git"), refetchInterval: 15_000 }).data;
  const turn = useTurn(session, false).data;
  const plan = usePlan(session).data?.plan;
  const focus = plan?.focus ?? null;
  const id = focus ? stepId(focus) : null;
  const notes = useQuery({
    queryKey: ["plan", session, "notes", id],
    queryFn: () => get<{ dirty?: { path: string }[]; notes: { file: string }[] } | null>(`/api/notes?s=${enc(session)}&step=${enc(id!)}`),
    enabled: !!id,
    refetchInterval: 10_000,
  }).data;
  const dirty = notes?.dirty ?? [];
  const noted = new Set((notes?.notes ?? []).map((n) => n.file));
  // Only mode pair asks for a card on every changed file.
  const unnoted = plan?.mode === "batch" || plan?.mode === "loop" ? 0 : dirty.filter((f) => !noted.has(f.path)).length;
  const seg = "flex h-full shrink-0 items-center whitespace-nowrap gap-1.5 border-l border-line px-2 hover:bg-raised hover:text-ink";
  return (
    <div className="flex h-full min-w-0 items-center overflow-hidden" data-status-segments>
      {git?.branch && <span className={clsx(seg, "hover:bg-transparent")} title={git.ahead === null ? "no upstream" : `${git.ahead} commits not pushed`}><GitBranch className="h-3 w-3" />{git.branch}{!!git.ahead && <span>↑{git.ahead}</span>}</span>}
      {dirty.length > 0 && (
        <Link className={seg} to={`${sessionPath(session, "now")}?tab=files`} title={`${dirty.length} changed files not committed${unnoted ? `, ${unnoted} of them without a card from the agent` : ""}`} data-status-changes>
          <FileDiff className="h-3 w-3" />{dirty.length} changed{unnoted > 0 && <span className="text-warn">{unnoted === dirty.length ? "no cards yet" : `${unnoted} without cards`}</span>}
        </Link>
      )}
      {turn?.wrap?.tests && <span className={clsx(seg, "!shrink min-w-0 hover:bg-transparent")} title={`Tests: ${turn.wrap.tests}`} data-status-tests><FlaskConical className="h-3 w-3 shrink-0" /><span className="truncate">{turn.wrap.tests}</span></span>}
    </div>
  );
}

const DOT: Record<string, string> = { working: "bg-accent animate-pulse", waiting: "bg-warn", interrupted: "bg-bad", none: "bg-line" };

/**
 * The status bar's agent widget: state, turn, checklist and phase counts at a glance; hover (or focus) opens
 * the side pane's Turn tab, so the card and the pane always show the same thing.
 */
export function AgentWidget({ session }: { session: string }) {
  const turn = useTurn(session, false).data;
  const plan = usePlan(session).data?.plan;
  const [open, setOpen] = useState(false);
  const st = turnState(turn);
  const items = turn?.plan ?? [];
  const focus = plan?.focus ?? null;
  const phase = plan?.phases.find((p) => p.steps.some((s) => s === focus)) ?? plan?.phases.find((p) => p.number !== null && p.steps.some((s) => s.marker !== "done" && s.marker !== "dropped"));
  const prog = phase && phaseProgress(phase);
  const at = items.findIndex((i) => i.state === "now");
  if (!items.length && !phase) return null;
  return (
    <div className="relative h-full shrink-0 whitespace-nowrap" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}
      onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }} data-agent-widget>
      <button className={clsx("flex h-full items-center gap-2 border-l border-line px-2.5 hover:bg-raised hover:text-ink", open && "bg-raised text-ink")} aria-expanded={open} aria-label="Agent status">
        {st !== "none" && <span className={clsx("h-2 w-2 rounded-full", DOT[st])} aria-hidden />}
        {st !== "none" && <span className={clsx("first-letter:uppercase", st === "waiting" && "text-warn", st === "interrupted" && "text-bad")}>{STATE_LABEL[st]}</span>}
        {st === "working" && at >= 0 && <span className="hidden max-w-[22rem] truncate text-ink lg:inline">{items[at]!.text}</span>}
        {items.length > 0 && <span className="tabular-nums">task {at >= 0 ? at + 1 : items.filter((i) => i.state === "done").length}/{items.length}</span>}
        {phase && prog && <span className={clsx("tabular-nums", st !== "none" && "hidden border-l border-line pl-2 lg:inline")}>phase {phase.number}: {prog.done}/{prog.total} steps</span>}
      </button>
      {open && (
        <div className="absolute bottom-full right-0 z-40 mb-1 max-h-[70vh] w-[320px] overflow-y-auto rounded-lg whitespace-normal border border-line bg-panel text-body text-ink shadow-xl" data-agent-card>
          <ProgressCard session={session} />
        </div>
      )}
    </div>
  );
}
