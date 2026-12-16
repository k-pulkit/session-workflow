import { MessageSquarePlus, Send, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { canComment } from "@shared/rules";
import { enc, get, post, type FileRes } from "@/lib/api";
import type { FileExtrasProps } from "@/pages/File";
import { Button, ErrorNote } from "./ui";

// ---- pending comments: kept per session in sessionStorage so they survive page changes ----

export interface Pending { p: string; line: number; quote: string; comment: string }

const listeners = new Set<() => void>();
const KEY = (s: string) => `session-ui.pending.${s}`;
const cache = new Map<string, Pending[]>();

function load(s: string): Pending[] {
  if (!cache.has(s)) {
    let v: Pending[] = [];
    try {
      v = JSON.parse(sessionStorage.getItem(KEY(s)) ?? "[]");
    } catch {
      /* private window or bad JSON: start empty */
    }
    cache.set(s, Array.isArray(v) ? v : []);
  }
  return cache.get(s)!;
}

function save(s: string, v: Pending[]) {
  cache.set(s, v);
  try {
    sessionStorage.setItem(KEY(s), JSON.stringify(v));
  } catch {
    /* kept in memory only */
  }
  listeners.forEach((f) => f());
}

export function usePending(s: string): Pending[] {
  return useSyncExternalStore(
    (f) => { listeners.add(f); return () => listeners.delete(f); },
    () => load(s),
  );
}

/**
 * A new comment shifts the lines below it in the same file; earlier pending items there move down
 * so the hand-off file still points at the right lines.
 */
function addPending(s: string, item: Pending, inserted: number) {
  const moved = load(s).map((x) => (x.p === item.p && x.line >= item.line ? { ...x, line: x.line + inserted } : x));
  save(s, [...moved, item]);
}

// ---- selection -> comment box ----

interface Draft { line: number; quote: string; mtime: number; x: number; y: number }

/** The block a selection belongs to: the innermost element with a source line range around its end. */
function blockOf(node: Node | null): HTMLElement | null {
  let el: Node | null = node;
  while (el && !(el instanceof HTMLElement && el.dataset.le)) el = el.parentNode;
  const hit = el as HTMLElement | null;
  return hit && hit.closest("[data-doc]") ? hit : null;
}

/**
 * Select rendered text, write a comment: it is saved as a `[COMMENT: ...]` line after the source
 * block the selection ends in (react-markdown's position data gives that block's last line; in the
 * card view a file renders in parts, and each part's `data-from` (its first line) shifts it to a file line).
 */
export function Commenter(x: FileExtrasProps) {
  const [pick, setPick] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const allowed = canComment(x.p);
  const mtime = useRef(x.file.mtime);
  mtime.current = x.file.mtime;

  useEffect(() => {
    if (!allowed) return;
    const onUp = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-comment-ui]")) return;
      const sel = window.getSelection();
      const quote = sel?.toString().trim() ?? "";
      if (!sel || !quote || !sel.rangeCount) {
        if (!open) setPick(null);
        return;
      }
      const block = blockOf(sel.getRangeAt(0).endContainer);
      if (!block) return;
      const r = sel.getRangeAt(0).getBoundingClientRect();
      // mtime is taken now: if the file reloads before saving, the server refuses instead of misplacing.
      // A part's data-from is its first file line (1-based) and data-le counts from 1 inside the part.
      const from = Number(block.closest<HTMLElement>("[data-from]")?.dataset.from ?? 1);
      setPick({ line: from - 1 + Number(block.dataset.le), quote, mtime: mtime.current, x: r.right, y: r.bottom });
      setOpen(false);
      setErr("");
    };
    document.addEventListener("mouseup", onUp);
    return () => document.removeEventListener("mouseup", onUp);
  }, [allowed, open]);

  if (!allowed || !pick) return null;
  const close = () => { setPick(null); setOpen(false); setText(""); setErr(""); };
  const submit = async () => {
    if (!text.trim()) return;
    try {
      const r = await post<{ line: number; inserted: number }>("/api/comment", { s: x.session, p: x.p, line: pick.line, mtime: pick.mtime, comment: text });
      addPending(x.session, { p: x.p, line: r.line, quote: pick.quote, comment: text.trim() }, r.inserted);
      close();
      window.getSelection()?.removeAllRanges();
      x.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const left = Math.min(pick.x, window.innerWidth - 380);
  const top = Math.min(pick.y + 6, window.innerHeight - (open ? 230 : 40));
  return (
    <div data-comment-ui className="fixed z-40" style={{ left, top }}>
      {!open ? (
        <Button variant="primary" size="sm" icon={<MessageSquarePlus className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>Comment</Button>
      ) : (
        <div className="card w-[360px] p-3 shadow-lg">
          <div className="flex items-center">
            <div className="label">Comment after line {pick.line}</div>
            <button className="ml-auto text-muted hover:text-ink" onClick={close} aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
          <blockquote className="mb-2 line-clamp-3 border-l-2 border-accent/50 pl-2 text-body text-muted">{pick.quote}</blockquote>
          <textarea
            autoFocus
            className="input h-20 resize-y font-sans"
            placeholder="What should change?"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit(); if (e.key === "Escape") close(); }}
          />
          {err && <div className="mt-2"><ErrorNote error={err} /></div>}
          <div className="mt-2 flex items-center justify-end gap-2">
            <span className="mr-auto text-small text-muted">Saved as a [COMMENT: ...] line</span>
            <Button variant="ghost" onClick={close}>Cancel</Button>
            <Button variant="primary" onClick={submit} disabled={!text.trim()}>Save</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** New comments in this session, and the button that hands them to the agent. */
export function PendingTray({ session }: { session: string }) {
  const items = usePending(session);
  const [sent, setSent] = useState("");
  const [err, setErr] = useState("");
  if (!items.length && !sent) return null;
  const send = async () => {
    try {
      await post("/api/pending-review", { s: session, items });
      save(session, []);
      setErr("");
      setSent('Sent. Say "reviewed" in Claude Code.');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div data-comment-ui className="card fixed bottom-8 right-6 z-30 w-[340px] p-3 shadow-lg">
      {sent && !items.length ? (
        <div className="flex items-center gap-2 text-body text-good">
          {sent}
          <button className="ml-auto text-muted hover:text-ink" onClick={() => setSent("")} aria-label="Dismiss"><X className="h-4 w-4" /></button>
        </div>
      ) : (
        <>
          <div className="label">{items.length} new comment{items.length > 1 ? "s" : ""}</div>
          <ul className="max-h-40 overflow-auto text-body">
            {items.map((c, i) => (
              <li key={i} className="truncate py-0.5" title={`${c.p}:${c.line} "${c.quote}"`}>
                <span className="font-mono text-muted">{c.p.split("/").pop()}:{c.line}</span> {c.comment}
              </li>
            ))}
          </ul>
          {err && <div className="mt-2"><ErrorNote error={err} /></div>}
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => save(session, [])} title="Forget this list (the [COMMENT: ...] lines stay in the files)">Clear</Button>
            <Button variant="primary" size="sm" icon={<Send className="h-3.5 w-3.5" />} onClick={send}>Send to agent</Button>
          </div>
        </>
      )}
    </div>
  );
}

/** Toolbar hint on files that take comments. */
export function CommentHint(x: FileExtrasProps) {
  return canComment(x.p) ? <span className="text-small text-muted">Select text to comment</span> : null;
}

/**
 * Comments for a doc page that is not the file page: reads the file's mtime from the same query the
 * page uses (fetching it if the page did not), and reloads the session's queries after a comment is
 * saved (the Design tab reads its topics from another query).
 */
export function DocComments({ session, p }: { session: string; p: string }) {
  const qc = useQueryClient();
  const key = ["file", session, p];
  const q = useQuery({ queryKey: key, queryFn: () => get<FileRes>(`/api/file?s=${enc(session)}&p=${enc(p)}`), retry: false, enabled: canComment(p) });
  if (!q.data) return null;
  return <Commenter session={session} p={p} file={q.data} reload={() => void qc.invalidateQueries()} />;
}
