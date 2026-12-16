import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import {
  Activity, BookText, Copy, CornerDownLeft, FileText, FolderOpen, HelpCircle, Layers, LayoutList, ListChecks, Monitor, Moon, PenTool,
  Search, Settings, ShieldCheck, Sun, type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Step } from "@shared/plan";
import { enc, get, sessionPath, targetPath, type HitKind, type SearchHit } from "@/lib/api";
import { helpFor } from "@/lib/help";
import { useWorkflow } from "@/lib/queries";
import { startPhrase } from "@/lib/stage";
import { useTheme, type ThemePref } from "@/lib/theme";
import { copyText } from "./Toast";
import { Modal } from "./ui";

type Group = "Go to" | "Do" | "Sessions" | "Tasks" | "Requirements" | "Design" | "Journal" | "Files";
interface Item { id: string; group: Group; icon: LucideIcon; label: string; sub?: string; session?: string; mono?: boolean; to?: string; run?: () => void }

const GROUP_OF: Record<HitKind, Group> = { session: "Sessions", step: "Tasks", requirement: "Requirements", design: "Design", journal: "Journal", file: "Files" };
const ICON_OF: Record<HitKind, LucideIcon> = { session: LayoutList, step: ListChecks, requirement: FileText, design: PenTool, journal: BookText, file: FolderOpen };

/** Debounces a value by `ms`. */
function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/** Marks every query word in `text`. */
function Marked({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i} className="rounded-sm bg-accent/20 px-px text-inherit">{p}</mark> : p))}</>;
}

/**
 * Ctrl/Cmd+K: jump to a page, or search every session's steps, requirements, design entries,
 * journal lines and markdown files. Up/down and Enter pick; results are grouped by kind.
 */
export function Palette({ session, onClose }: { session?: string; onClose: () => void }) {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { setPref } = useTheme();
  const wf = useWorkflow(session ?? "");
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const dq = useDebounced(q.trim(), 120);
  const search = useQuery({
    queryKey: ["search", dq, session],
    queryFn: () => get<{ hits: SearchHit[] }>(`/api/search?q=${enc(dq)}${session ? `&s=${enc(session)}` : ""}`),
    enabled: dq.length > 0,
    placeholderData: (prev) => prev,
    staleTime: 2000,
  });

  const words = useMemo(() => q.toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const items = useMemo<Item[]>(() => {
    const go: Item[] = [];
    if (session) {
      const pages: [string, string, LucideIcon][] = [
        ["Now", "now", ListChecks], ["Turns", "turn", Activity], ["Cards", "cards", Layers], ["Requirements", "requirements", FileText], ["Plan", "plan", ListChecks], ["Design", "design", PenTool], ["Implementation", "implementation", FileText],
        ["Journal", "journal", BookText], ["Files", "file", FolderOpen], ["Rules", "overview", FileText], ["Checks", "alignment", ShieldCheck],
      ];
      for (const [label, sub, icon] of pages) go.push({ id: `go-${sub}`, group: "Go to", icon, label, sub: session, to: sessionPath(session, sub) });
    }
    go.push({ id: "go-sessions", group: "Go to", icon: LayoutList, label: "All sessions", to: "/" });
    go.push({ id: "go-align", group: "Go to", icon: ShieldCheck, label: "Checks: all sessions", to: "/alignment" });
    go.push({ id: "go-settings", group: "Go to", icon: Settings, label: "Settings", to: "/settings" });
    const helpId = helpFor(pathname);
    go.push({ id: "go-help", group: "Go to", icon: HelpCircle, label: helpId ? "Help for this page" : "Help", to: helpId ? `/help?s=${helpId}` : "/help" });
    // Actions: the step to work on (in focus, else the next one) as the words that start session-design, and the theme.
    const step = wf.data?.focus ?? wf.data?.next;
    if (session && step) {
      const phrase = startPhrase(step as Step);
      go.push({ id: "do-start", group: "Do", icon: Copy, label: "Copy the start phrase", sub: phrase, run: () => void copyText(phrase, "Copied: paste it into Claude Code") });
    }
    const themes: [ThemePref, LucideIcon][] = [["light", Sun], ["dark", Moon], ["system", Monitor]];
    for (const [t, icon] of themes) go.push({ id: `do-theme-${t}`, group: "Do", icon, label: `Theme: ${t}`, run: () => setPref(t) });
    const goHits = words.length ? go.filter((i) => words.every((w) => `${i.label} ${i.sub ?? ""}`.toLowerCase().includes(w))) : go;
    if (!words.length) return goHits;
    const hits = (dq ? search.data?.hits ?? [] : []).map<Item>((h, n) => ({
      id: `h${n}-${h.session}-${h.title}-${h.target.line ?? ""}`,
      group: GROUP_OF[h.kind],
      icon: ICON_OF[h.kind],
      label: h.title,
      sub: h.sub,
      session: h.session,
      mono: h.kind === "file" || h.kind === "session",
      to: targetPath(h.session, h.target),
    }));
    return [...goHits.slice(0, 4), ...hits];
  }, [session, words, dq, search.data, wf.data, pathname, setPref]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const pick = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    if (i.run) i.run();
    else if (i.to) nav(i.to);
  };
  const loading = dq.length > 0 && search.isFetching;

  return (
    <Modal onClose={onClose} wide bare>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className={clsx("h-4 w-4 shrink-0", loading ? "animate-pulse text-accent" : "text-muted")} />
        <input
          autoFocus
          className="h-12 w-full bg-transparent text-section text-ink outline-none placeholder:text-muted/70"
          placeholder="Go to, do, or search tasks, requirements, design, journal and files…"
          value={q}
          aria-label="Search"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setAt((x) => Math.min(items.length - 1, x + 1)));
            if (e.key === "ArrowUp") (e.preventDefault(), setAt((x) => Math.max(0, x - 1)));
            if (e.key === "Enter") pick(items[at]);
            if (e.key === "Escape") onClose();
          }}
        />
        <kbd className="kbd shrink-0">esc</kbd>
      </div>
      <div ref={list} className="max-h-[56vh] overflow-auto p-2" role="listbox">
        {items.map((i, n) => {
          const head = n === 0 || items[n - 1].group !== i.group;
          const Icon = i.icon;
          return (
            <div key={i.id}>
              {head && <div className="px-2.5 pb-1 pt-2.5 text-label font-semibold uppercase tracking-wide text-muted">{i.group}</div>}
              <button
                data-i={n}
                role="option"
                aria-selected={n === at}
                onMouseMove={() => setAt(n)}
                onClick={() => pick(i)}
                className={clsx("flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left", n === at ? "bg-accent/12" : "")}
              >
                <Icon className={clsx("mt-0.5 h-4 w-4 shrink-0", n === at ? "text-accent" : "text-muted")} />
                <span className="min-w-0 flex-1">
                  <span className={clsx("block truncate text-body", i.mono && "font-mono text-body")}><Marked text={i.label} words={words} /></span>
                  {i.sub && i.group !== "Go to" && i.group !== "Do" && <span className="mt-0.5 block truncate text-small text-muted"><Marked text={i.sub} words={words} /></span>}
                </span>
                {i.session && i.session !== session && i.group !== "Sessions" && (
                  <span className="mt-0.5 max-w-[30%] shrink-0 truncate rounded-md bg-raised px-1.5 py-px font-mono text-label text-muted">{i.session}</span>
                )}
                {(i.group === "Go to" || i.group === "Do") && i.sub && <span className="mt-0.5 shrink-0 font-mono text-label text-muted">{i.sub}</span>}
                {n === at && <CornerDownLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />}
              </button>
            </div>
          );
        })}
        {words.length > 0 && !items.length && !loading && (
          <div className="px-3 py-10 text-center text-body text-muted">Nothing matches “{q.trim()}”.</div>
        )}
      </div>
      <div className="flex items-center gap-4 border-t border-line bg-raised/40 px-4 py-2 text-small text-muted">
        <span className="flex items-center gap-1"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> move</span>
        <span className="flex items-center gap-1"><kbd className="kbd">↵</kbd> open</span>
        <span className="ml-auto">Searches every session</span>
      </div>
    </Modal>
  );
}
