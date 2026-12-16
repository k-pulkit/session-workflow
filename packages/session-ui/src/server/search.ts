import { lstatSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseDesignDoc } from "../shared/design.js";
import { allSteps, parsePlan } from "../shared/plan.js";
import { parseRequirements } from "../shared/requirements.js";
import { headings } from "../shared/slug.js";
import type { Workspace } from "./paths.js";
import { findSessions, readCore, stepFiles } from "./session.js";

export type HitKind = "session" | "step" | "requirement" | "design" | "journal" | "file";

/** Where a hit opens in the web app. */
export interface Target {
  tab: "overview" | "tasks" | "requirements" | "design" | "journal" | "file";
  /** A session file (for tab "file"), or the plan/design file a line is in. */
  file?: string;
  line?: number;
  /** An element id on the page (a requirement id). */
  hash?: string;
}

export interface SearchHit {
  kind: HitKind;
  session: string;
  title: string;
  sub?: string;
  target: Target;
  score: number;
}

interface Doc {
  kind: HitKind;
  title: string;
  sub?: string;
  /** Lower-cased text the query words are matched against. */
  hay: string;
  /** Exact ids ("r1.2", "2.3") that score highest when typed in full. */
  ids: string[];
  target: Target;
}

interface SessionIndex {
  sig: string;
  docs: Doc[];
  /** Markdown files with their lines, for full-text hits. */
  files: { path: string; lines: string[] }[];
  /** Markdown files left out of the index because they are over MAX_BYTES. */
  skipped: string[];
}

const SKIP = new Set(["archive", "node_modules", ".git"]);
/** Markdown files bigger than this are not indexed (a pasted log should not stall every search). */
export const MAX_BYTES = 1024 * 1024;
const toPosix = (p: string) => p.split(sep).join("/");
export const KIND_ORDER: HitKind[] = ["session", "step", "requirement", "design", "journal", "file"];

const hasPlan = (d: string) => {
  try {
    return lstatSync(join(d, "Plan.md")).isFile();
  } catch {
    return false;
  }
};

/**
 * Markdown files of a session, with mtimes and sizes. Left out: archive/, symlinks (Dirent types do
 * not follow them), and any subfolder that is a session of its own (it is indexed under its name).
 */
function mdFiles(dir: string): { path: string; mtime: number; size: number }[] {
  const out: { path: string; mtime: number; size: number }[] = [];
  const walk = (d: string, depth: number) => {
    let list;
    try {
      list = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      if (e.name.startsWith(".")) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && depth < 4 && !hasPlan(p)) walk(p, depth + 1);
      } else if (e.isFile() && e.name.endsWith(".md")) {
        try {
          const st = statSync(p);
          out.push({ path: toPosix(relative(dir, p)), mtime: st.mtimeMs, size: st.size });
        } catch {
          /* gone between readdir and stat */
        }
      }
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function stepNo(phase: number | null, step: string | null): string {
  return step ? (phase !== null ? `${phase}.${step}` : `S${step}`) : "";
}

/** Builds the documents for one session from its files. */
export function buildSessionIndex(name: string, dir: string, all: { path: string; size?: number }[], sig: string): SessionIndex {
  const docs: Doc[] = [{ kind: "session", title: name, hay: name.toLowerCase(), ids: [name.toLowerCase()], target: { tab: "overview" } }];
  const skipped = all.filter((f) => (f.size ?? 0) > MAX_BYTES).map((f) => f.path);
  const files = all.filter((f) => !skipped.includes(f.path));
  // Core files go through readCore too: a symlinked or oversized Journal.md is treated as absent.
  const text = (p: string) => (skipped.includes(p) ? "" : readCore(dir, p));
  for (const file of ["Plan.md", "PlanDone.md"]) {
    const model = parsePlan(text(file));
    for (const s of allSteps(model)) {
      const no = stepNo(s.phase, s.step);
      const title = `${no ? `${no} ` : ""}${s.title || s.text}`;
      docs.push({
        kind: "step", title, sub: [s.type, s.marker, file === "PlanDone.md" ? "PlanDone.md" : ""].filter(Boolean).join(" · "),
        hay: `${title} phase ${s.phase ?? ""} step ${s.step ?? ""} ${s.type ?? ""} ${s.marker} ${s.text} ${s.covers.join(" ")}`.toLowerCase(),
        ids: [no.toLowerCase()], target: { tab: "tasks", file, line: s.line },
      });
    }
  }
  const req = parseRequirements(text("Requirements.md"));
  for (const r of req.requirements) {
    docs.push({ kind: "requirement", title: `${r.id} ${r.title}`, sub: r.story, hay: `${r.id} ${r.title} ${r.story ?? ""}`.toLowerCase(), ids: [r.id.toLowerCase()], target: { tab: "requirements", hash: r.id } });
    for (const c of r.criteria) {
      docs.push({ kind: "requirement", title: `${c.id} ${c.text}`, sub: r.title, hay: `${c.id} ${c.text}`.toLowerCase(), ids: [c.id.toLowerCase()], target: { tab: "requirements", hash: c.id } });
    }
  }
  const sf = stepFiles(dir);
  for (const file of [sf.file, sf.done]) {
    for (const e of parseDesignDoc(text(file)).entries) {
      const title = e.heading || e.sections[0]?.name || "Design notes";
      docs.push({
        kind: "design", title, sub: file,
        hay: `${title} ${e.status ?? ""} ${e.spec.map((x) => x.text).join(" ")} ${e.buildNotes.join(" ")}`.toLowerCase(),
        ids: [], target: { tab: "design", file, line: e.line },
      });
    }
  }
  // Feature design (design/*.md): each section opens its topic on the Design tab. Session.md: on Overview.
  for (const f of files) {
    if (!f.path.startsWith("design/")) continue;
    const body = text(f.path);
    for (const h of headings(body)) {
      docs.push({
        kind: "design", title: h.text.trim(), sub: f.path, hay: `${h.text} ${f.path}`.toLowerCase(), ids: [],
        target: { tab: "design", file: f.path, ...(h.depth > 1 ? { hash: h.slug } : {}) },
      });
    }
  }
  for (const h of headings(text("Session.md"))) {
    if (h.depth === 1) continue;
    docs.push({ kind: "session", title: h.text.trim(), sub: "Session.md", hay: `${h.text} session.md`.toLowerCase(), ids: [], target: { tab: "overview", hash: "session-md" } });
  }
  text("Journal.md").replace(/\r/g, "").split("\n").forEach((l, i) => {
    if (!/^[-*]\s/.test(l)) return;
    const t = l.replace(/^[-*]\s+/, "");
    docs.push({ kind: "journal", title: t, hay: t.toLowerCase(), ids: [], target: { tab: "journal", line: i + 1 } });
  });
  for (const f of files) docs.push({ kind: "file", title: f.path, sub: "file", hay: f.path.toLowerCase(), ids: [f.path.toLowerCase()], target: { tab: "file", file: f.path } });
  return { sig, docs, skipped, files: files.map((f) => ({ path: f.path, lines: text(f.path).replace(/\r/g, "").split("\n") })) };
}

function snippet(line: string, word: string, max = 140): string {
  const t = line.trim();
  if (t.length <= max) return t;
  const at = Math.max(0, t.toLowerCase().indexOf(word) - 40);
  return `${at > 0 ? "…" : ""}${t.slice(at, at + max)}${at + max < t.length ? "…" : ""}`;
}

/**
 * An in-memory index over every session, rebuilt per session when any of its markdown files
 * changes (mtime) or a file appears or goes. The stat walk runs on each search; it is cheap next
 * to re-reading and re-parsing every file.
 */
export class SearchIndex {
  private cache = new Map<string, SessionIndex>();
  /** How many times a session was (re)built; for tests. */
  builds = 0;

  constructor(private ws: Workspace) {}

  private session(name: string): SessionIndex | null {
    let dir: string;
    try {
      dir = this.ws.sessionDir(name);
    } catch {
      return null;
    }
    const files = mdFiles(dir);
    const sig = files.map((f) => `${f.path}:${f.mtime}`).join("|");
    const hit = this.cache.get(name);
    if (hit && hit.sig === sig) return hit;
    this.builds++;
    const idx = buildSessionIndex(name, dir, files, sig);
    this.cache.set(name, idx);
    return idx;
  }

  /** Files left out of the index for size, across the sessions indexed so far. */
  skipped(): { session: string; path: string }[] {
    return [...this.cache.entries()].flatMap(([session, idx]) => idx.skipped.map((path) => ({ session, path })));
  }

  search(q: string, opts: { session?: string; perKind?: number; perFile?: number } = {}): SearchHit[] {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const phrase = words.join(" ");
    const perKind = opts.perKind ?? 8;
    const perFile = opts.perFile ?? 2;
    const names = findSessions(this.ws);
    for (const n of [...this.cache.keys()]) if (!names.includes(n)) this.cache.delete(n);
    const hits: SearchHit[] = [];
    for (const name of names) {
      const idx = this.session(name);
      if (!idx) continue;
      const boost = name === opts.session ? 3 : 0;
      for (const d of idx.docs) {
        if (!words.every((w) => d.hay.includes(w))) continue;
        const t = d.title.toLowerCase();
        let score = boost + 1;
        if (d.ids.includes(phrase)) score += 20;
        if (t.startsWith(phrase)) score += 8;
        if (words.every((w) => t.includes(w))) score += 4;
        hits.push({ kind: d.kind, session: name, title: d.title, sub: d.sub, target: d.target, score });
      }
      for (const f of idx.files) {
        // Real files rank above drafts and archived copies holding the same text.
        const real = /^(drafts|archive)\//.test(f.path) ? 0 : 1;
        let n = 0;
        for (let i = 0; i < f.lines.length && n < perFile; i++) {
          const l = f.lines[i].toLowerCase();
          if (!l.trim() || !words.every((w) => l.includes(w))) continue;
          n++;
          hits.push({ kind: "file", session: name, title: f.path, sub: snippet(f.lines[i], words[0]), target: { tab: "file", file: f.path, line: i + 1 }, score: boost + real });
        }
      }
    }
    const out: SearchHit[] = [];
    for (const k of KIND_ORDER) {
      out.push(...hits.filter((h) => h.kind === k).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, k === "file" ? perKind * 2 : perKind));
    }
    return out;
  }
}
