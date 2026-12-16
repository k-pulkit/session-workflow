import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** A request that names a path, file or session it may not use. Becomes a 400. */
export class BadRequest extends Error {}

export { OWNED } from "../shared/rules.js";

/** True when `p` is strictly below `base` (both absolute). */
export function isInside(base: string, p: string): boolean {
  const rel = relative(base, p);
  return rel !== "" && !rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel);
}

/**
 * Real path of `p`, following symlinks, with each name in its on-disk case (realpathSync.native):
 * on a case-insensitive file system `journal.md` must be judged as the Journal.md it opens. For a path that does not exist yet, the nearest existing
 * ancestor is resolved and the rest appended, so a symlinked parent still counts.
 */
export function realish(p: string): string {
  const tail: string[] = [];
  let cur = p;
  for (;;) {
    try {
      return join(realpathSync.native(cur), ...tail.reverse());
    } catch {
      const up = dirname(cur);
      if (up === cur) return p;
      tail.push(basename(cur));
      cur = up;
    }
  }
}

/**
 * The workspace when no --root is given: `start` if it holds `.claude/sessions/`, else the
 * nearest parent that does, stopping before $HOME (its `.claude/` is the global config) and
 * the filesystem root; `start` itself when none does (AGENTS.md "Resolving the session").
 */
export function findRoot(start: string, home = process.env.HOME): string {
  const has = (d: string) => {
    try {
      return statSync(join(d, ".claude", "sessions")).isDirectory();
    } catch {
      return false;
    }
  };
  const from = resolve(start);
  if (has(from)) return from;
  const stop = home ? resolve(home) : undefined;
  for (let d = dirname(from); d !== stop && dirname(d) !== d; d = dirname(d)) if (has(d)) return d;
  return from;
}

export function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function checkName(v: unknown, what: string): string {
  if (typeof v !== "string" || !v || v.includes("\0")) throw new BadRequest(`bad ${what}`);
  return v;
}

/** The workspace root (holds .claude/sessions) and the path checks every route goes through. */
export class Workspace {
  readonly root: string;
  readonly sessions: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.sessions = join(this.root, ".claude", "sessions");
  }

  hasSessions(): boolean {
    return existsSync(this.sessions) && statSync(this.sessions).isDirectory();
  }

  /** Session folder for `name`; refuses anything outside .claude/sessions or without a Plan.md. */
  sessionDir(name: unknown): string {
    const n = checkName(name, "session");
    let base: string;
    try {
      base = realpathSync(this.sessions);
    } catch {
      throw new BadRequest(`unknown session: ${n}`);
    }
    const d = realish(resolve(base, n));
    if (!isInside(base, d) || !isFile(join(d, "Plan.md"))) throw new BadRequest(`unknown session: ${n}`);
    return d;
  }

  /**
   * A file inside a session folder. Checked twice: the plain path (catches ../ and absolute
   * paths) and the real path (catches a symlink that points out of the folder).
   */
  sessionFile(name: unknown, rel: unknown): string {
    const d = this.sessionDir(name);
    const r = checkName(rel, "path");
    if (isAbsolute(r)) throw new BadRequest(`path outside session: ${r}`);
    const plain = resolve(d, r);
    if (!isInside(d, plain)) throw new BadRequest(`path outside session: ${r}`);
    const real = realish(plain);
    if (!isInside(d, real)) throw new BadRequest(`path outside session: ${r}`);
    return real;
  }
}
