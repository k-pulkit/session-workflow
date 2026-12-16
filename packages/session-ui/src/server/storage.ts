// Settings > Storage and prune() (design/state.md "Caps and clearing"), after cognitune's storage.ts: every state
// file has a place in <sessions>/.state/, clearing archives first, and only prune() removes, and only from
// .state/archive/ (after state.archiveDays) or a crash's *.tmp. Session records are never listed or touched.
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { BadRequest, isInside, type Workspace } from "./paths.js";
import { planStats } from "./session.js";
import { readSettings } from "./settings.js";
import { STATE_DIR } from "./state.js";

export interface StorageItem {
  /** Path under .state/, "/" separated; the id the routes take. */
  path: string;
  kind: "turn" | "read" | "dashboard" | "other";
  /** The session it belongs to, "" for workspace-wide files. */
  session: string;
  size: number;
  mtime: number;
  archived: boolean;
}

const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const stateRoot = (ws: Workspace) => join(ws.sessions, STATE_DIR);
const archiveRoot = (ws: Workspace) => join(stateRoot(ws), "archive");

/** Every file under .state/ (no symlinks followed), as paths relative to it. */
function files(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(dir, n);
      let st;
      try {
        st = lstatSync(p);
      } catch {
        continue; // renamed away meanwhile (agent_turn.py's temp file)
      }
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) out.push(relative(root, p).split(sep).join("/"));
    }
  };
  walk(root);
  return out.sort();
}

function itemOf(ws: Workspace, rel: string): StorageItem {
  const st = statSync(join(stateRoot(ws), rel));
  const archived = rel.startsWith("archive/");
  // archive/<date>[.n]/<the original path>
  const own = archived ? rel.split("/").slice(2).join("/") : rel;
  const base = own.split("/").pop() ?? "";
  const kind = base === "turn.json" ? "turn" : base === "read.json" ? "read" : base === ".dashboard.json" ? "dashboard" : "other";
  const session = own.includes("/") ? own.slice(0, own.lastIndexOf("/")) : "";
  return { path: rel, kind, session, size: st.size, mtime: st.mtimeMs, archived };
}

export function storageList(ws: Workspace): { root: string; total: number; items: StorageItem[] } {
  const items = files(stateRoot(ws)).flatMap((r) => {
    try {
      return [itemOf(ws, r)];
    } catch {
      return []; // gone between the listing and the stat
    }
  });
  return { root: stateRoot(ws), total: items.reduce((n, i) => n + i.size, 0), items };
}

/** True when `dir` (or its nearest existing parent) is really inside `root`: a symlinked folder cannot lead out. */
function reallyInside(root: string, dir: string): boolean {
  let d = dir;
  while (!existsSync(d)) d = dirname(d);
  try {
    const r = realpathSync(root);
    const real = realpathSync(d);
    return real === r || isInside(r, real);
  } catch {
    return false;
  }
}

/** A path from the browser, checked to stay inside .state/ (or inside archive/ when `archived`). */
function checked(ws: Workspace, rel: unknown, archived: boolean): string {
  if (typeof rel !== "string" || !rel || rel.includes("\0") || rel.split("/").some((s) => s === ".." || s === "")) throw new BadRequest("bad storage path");
  const root = archived ? archiveRoot(ws) : stateRoot(ws);
  const p = join(stateRoot(ws), rel);
  if (!isInside(root, p) || (!archived && isInside(archiveRoot(ws), p)) || !reallyInside(root, dirname(p)) || !existsSync(p) || !lstatSync(p).isFile()) throw new BadRequest(`no such state file: ${rel}`);
  return p;
}

/** Moves without ever replacing a file: link (fails when `to` exists), then unlink. Same filesystem: all in .state/. */
function move(ws: Workspace, from: string, to: string) {
  if (!reallyInside(stateRoot(ws), dirname(to))) throw new BadRequest("target outside .state/");
  mkdirSync(dirname(to), { recursive: true });
  try {
    linkSync(from, to);
  } catch (e) {
    throw new BadRequest((e as NodeJS.ErrnoException).code === "EEXIST" ? `${relative(stateRoot(ws), to)} exists` : String(e));
  }
  unlinkSync(from);
}

/** A file a live writer still owns: a temp file mid-write, or the address file of a running dashboard. */
function inUse(p: string): boolean {
  if (p.endsWith(".tmp")) return true;
  if (!p.endsWith(".dashboard.json")) return false;
  try {
    return pidAlive(JSON.parse(readFileSync(p, "utf8")).pid);
  } catch {
    // Half-written (writeFileSync truncates first): alive unless it is old.
    try {
      return Date.now() - statSync(p).mtimeMs < 60_000;
    } catch {
      return false;
    }
  }
}

/** Moves state files to archive/<today>/<path>; an existing archive copy of the same day is kept (-2, -3). */
export function archiveItems(ws: Workspace, paths: unknown): number {
  if (!Array.isArray(paths) || paths.length > 1000) throw new BadRequest("paths must be a list");
  const ps = paths.map((r) => {
    const p = checked(ws, r, false);
    if (inUse(p)) throw new BadRequest(`${r as string} is in use`);
    return [r as string, p] as const;
  });
  for (const [rel, p] of ps) {
    // A clash on the same day goes to <date>.2, <date>.3: the file keeps its own name.
    let to = join(archiveRoot(ws), today(), rel);
    for (let i = 2; existsSync(to); i++) to = join(archiveRoot(ws), `${today()}.${i}`, rel);
    move(ws, p, to);
  }
  return ps.length;
}

/** Moves archived files back; refused when the original place is taken (a newer file was written since). */
export function restoreItems(ws: Workspace, paths: unknown): number {
  if (!Array.isArray(paths) || paths.length > 1000) throw new BadRequest("paths must be a list");
  const ps = paths.map((r) => {
    const p = checked(ws, r, true);
    const own = (r as string).split("/").slice(2).join("/");
    const to = join(stateRoot(ws), own);
    if (!own || existsSync(to)) throw new BadRequest(`cannot restore ${r as string}: ${own || "?"} exists`);
    return [p, to] as const;
  });
  // Two archived copies of one file cannot both go back.
  if (new Set(ps.map(([, to]) => to)).size !== ps.length) throw new BadRequest("two of these restore to the same place");
  for (const [p, to] of ps) move(ws, p, to);
  return ps.length;
}

function pidAlive(pid: unknown): boolean {
  if (!Number.isInteger(pid) || (pid as number) <= 0) return false;
  try {
    process.kill(pid as number, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface PruneResult {
  archived: string[];
  removed: string[];
}

/**
 * The cleanup rules. Archives: a dashboard file whose process is gone, the state of a session folder that no
 * longer exists, read ticks of a session with no open step untouched for state.archiveDays. Removes: archive
 * entries older than state.archiveDays (0 keeps them), *.tmp older than an hour.
 */
export function prune(ws: Workspace, now = Date.now()): PruneResult {
  const res: PruneResult = { archived: [], removed: [] };
  const root = stateRoot(ws);
  if (!existsSync(root)) return res;
  const days = readSettings()["state.archiveDays"];
  const toArchive: string[] = [];
  for (const rel of files(root)) {
    const p = join(root, rel);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (rel.endsWith(".tmp")) {
      if (now - st.mtimeMs > 3_600_000) {
        rmSync(p);
        res.removed.push(rel);
      }
      continue;
    }
    if (rel.startsWith("archive/")) {
      const folder = rel.split("/")[1] ?? "";
      const day = /^\d{4}-\d\d-\d\d(\.\d+)?$/.test(folder) ? Date.parse(folder.slice(0, 10)) : NaN; // our folders only
      // Counted from the end of the archive day (UTC), so nothing goes early.
      if (days > 0 && Number.isFinite(day) && now - (day + DAY) > days * DAY) {
        rmSync(p);
        res.removed.push(rel);
      }
      continue;
    }
    const it = itemOf(ws, rel);
    if (it.kind === "dashboard") {
      if (!inUse(p)) toArchive.push(rel);
      continue;
    }
    if (!it.session) continue;
    const dir = join(ws.sessions, it.session);
    if (!existsSync(dir)) {
      // The session folder is gone (archived or renamed); not a session being created right now.
      if (now - st.mtimeMs > 3_600_000) toArchive.push(rel);
      continue;
    }
    if (it.kind === "read" && days > 0 && now - st.mtimeMs > days * DAY) {
      try {
        const s = planStats(dir);
        if (s.total > 0 && s.done === s.total) toArchive.push(rel);
      } catch {
        /* an unreadable plan: keep the ticks */
      }
    }
  }
  // One at a time: a file that changed meanwhile is skipped, not a reason to stop the rest.
  for (const rel of toArchive) {
    try {
      archiveItems(ws, [rel]);
      res.archived.push(rel);
    } catch {
      /* in use or gone */
    }
  }
  // Empty folders left behind under archive/ and .state/<session>/.
  const sweep = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      try {
        const st = lstatSync(p);
        if (!st.isDirectory()) continue;
        sweep(p);
        // Only an empty folder, and not one just made (agent_turn.py makes the folder, then its temp file).
        if (!readdirSync(p).length && now - st.mtimeMs > 60_000) rmdirSync(p);
      } catch {
        /* filled or removed meanwhile */
      }
    }
  };
  try {
    sweep(root);
  } catch {
    /* a folder that vanished meanwhile */
  }
  return res;
}

