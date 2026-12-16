import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { isOwned } from "@shared/rules";
import { enc, get, post, sessionPath } from "@/lib/api";
import type { FileExtrasProps } from "@/pages/File";
import type { NavExtras } from "./SessionLayout";
import { useSession } from "./SessionLayout";
import { Button, ErrorNote } from "./ui";

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** "Are you sure" banner for a soft delete: the file moves to archive/<date>/deleted/. */
function ConfirmDelete({ p, onClose }: { p: string; onClose: () => void }) {
  const session = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [err, setErr] = useState("");
  const go = async () => {
    try {
      await post("/api/trash", { s: session, p });
      onClose();
      await qc.invalidateQueries({ queryKey: ["session", session] });
      if (sp.get("p") === p) nav(sessionPath(session));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-start justify-center bg-black/30 pt-16" onClick={onClose} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="card w-[min(520px,calc(100vw-32px))] border-bad/60 p-4 shadow-lg" onClick={(e) => e.stopPropagation()}>
        <div className="font-mono text-body font-semibold">Delete {p}?</div>
        <p className="mt-1 text-body text-muted">
          It moves to <code>archive/{today()}/deleted/</code> and is listed in MANIFEST.md, so you can move it back.
        </p>
        {err && <div className="mt-2"><ErrorNote error={err} /></div>}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="danger" autoFocus onClick={go}>Delete</Button>
        </div>
      </div>
    </div>
  );
}

function DeleteButton({ p }: { p: string }) {
  const [ask, setAsk] = useState(false);
  return (
    <>
      <button
        className="absolute right-3 top-1/2 hidden h-5 w-5 -translate-y-1/2 place-items-center rounded text-bad hover:bg-bad/15 group-hover:grid group-has-[:focus-visible]:grid"
        title="Delete (moves to archive/)"
        aria-label={`delete ${p}`}
        onClick={(e) => { e.preventDefault(); setAsk(true); }}
      >
        <X className="h-3.5 w-3.5" />
      </button>
      {ask && <ConfirmDelete p={p} onClose={() => setAsk(false)} />}
    </>
  );
}

/** Two clicks: the first arms the button, the second moves the files. */
function ArchiveDrafts({ count }: { count: number }) {
  const session = useSession();
  const qc = useQueryClient();
  const [state, setState] = useState<"idle" | "armed" | string>("idle");
  const click = async () => {
    if (state === "idle") return setState("armed");
    if (state !== "armed") return;
    try {
      const r = await post<{ moved: string[]; skipped: string[] }>("/api/archive-drafts", { s: session });
      setState(`moved ${r.moved.length}${r.skipped.length ? `, kept ${r.skipped.length} in review` : ""}`);
      setTimeout(() => { setState("idle"); void qc.invalidateQueries({ queryKey: ["session", session] }); }, 1200);
    } catch (e) {
      setState(`failed: ${(e as Error).message}`);
    }
  };
  return (
    <button className={state === "armed" ? "block px-3 py-0.5 text-small font-semibold text-bad" : "block px-3 py-0.5 text-small text-warn hover:underline"} onClick={click}>
      {state === "idle" ? `archive ${count - 10} oldest` : state === "armed" ? "click again: move to archive/" : state}
    </button>
  );
}

/** Sidebar write controls: soft delete on drafts and unowned top-level files, archive old drafts. */
export const navExtras: NavExtras = {
  rowExtra: (section, p) => ((section === "Drafts" || section === "Other") && !isOwned(p) ? <DeleteButton p={p} /> : null),
  sectionExtra: (section, count) => (section === "Drafts" && count > 10 ? <ArchiveDrafts count={count} /> : null),
};

interface MarkerRow { line: number; text: string; answered: boolean }

function MarkerBox({ m, x }: { m: MarkerRow; x: FileExtrasProps }) {
  const [v, setV] = useState("");
  const [err, setErr] = useState("");
  const save = async () => {
    if (!v.trim()) return;
    try {
      await post("/api/marker", { s: x.session, p: x.p, line: m.line, orig: m.text, answer: v });
      setV("");
      setErr("");
      x.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  // The last block that starts at or before the marker line holds it (same rule as the Python page).
  const jump = () => {
    let hit: Element | null = null;
    for (const el of document.querySelectorAll("[data-doc] [data-ls]")) if (Number(el.getAttribute("data-ls")) <= m.line) hit = el;
    hit?.scrollIntoView({ block: "center" });
  };
  return (
    <li className="py-2">
      <button className="block w-full truncate text-left font-mono text-small text-muted hover:text-ink" title={`line ${m.line}: jump`} onClick={jump}>
        {m.line}: {m.text.trim()}
      </button>
      <div className="mt-1 flex gap-2">
        <input className="input font-mono" value={v} placeholder="A: your answer (ok accepts the agent's pick)" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        <Button variant="primary" onClick={save} disabled={!v.trim()}>Answer</Button>
      </div>
      {err && <div className="mt-1"><ErrorNote error={err} /></div>}
    </li>
  );
}

/** Answer boxes for the open [DECIDE]/[YOU] markers of a draft. */
export function MarkerPanel(x: FileExtrasProps) {
  const enabled = x.p.startsWith("drafts/") && x.p.endsWith(".draft.md");
  const q = useQuery({
    queryKey: ["markers", x.session, x.p, x.file.mtime],
    queryFn: () => get<{ markers: MarkerRow[] }>(`/api/markers?s=${enc(x.session)}&p=${enc(x.p)}`),
    enabled,
  });
  if (!enabled || !q.data) return null;
  const open = q.data.markers.filter((m) => !m.answered);
  return (
    <section className="card mb-5 p-3">
      <div className="label">Markers: {open.length} open of {q.data.markers.length}</div>
      <p className="text-body text-muted">Answers are written into the draft as "A:" lines. When done, tell Claude "reviewed".</p>
      {open.length > 0 && <ul className="divide-y divide-line">{open.map((m) => <MarkerBox key={`${m.line}:${m.text}`} m={m} x={x} />)}</ul>}
    </section>
  );
}
