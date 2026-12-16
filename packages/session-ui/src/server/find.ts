import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { isInside, realish, type Workspace } from "./paths.js";

/** Where a path written in a session file is: in the session folder (`path` from it), or in a repo (`abs`). */
export type Found = { in: "session"; path: string } | { in: "repo"; abs: string } | null;

const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

/** The repos the session names (`**Repos:**` in Plan.md, `Repo:` lines in the step designs), then the workspace itself. */
function reposOf(ws: Workspace, dir: string): string[] {
  const read = (n: string) => { try { return readFileSync(join(dir, n), "utf8"); } catch { return ""; } };
  const names = [
    ...[read("Implementation.md"), read("ImplementationDone.md")].flatMap((t) => [...t.matchAll(/^Repo:\s*`?([^\s`(]+)/gm)].map((m) => m[1]!)),
    ...[read("Plan.md"), read("PlanDone.md")].flatMap((t) => [...t.matchAll(/^\s*\*\*Repos?:\*\*(.*)$/gm)].flatMap((m) => m[1]!.split(/[\s,`()]+/).filter((x) => /^[\w.@-]+(\/[\w.@-]+)*\/?$/.test(x)))),
  ];
  const dirs = [...new Set(names)].map((n) => resolve(ws.root, n)).filter((p) => p === ws.root || isInside(ws.root, p));
  return [...new Set([...dirs, ws.root])];
}

/** Finds each path, reading nothing outside the session folder and the workspace. */
export function findPaths(ws: Workspace, session: string, paths: string[]): Record<string, Found> {
  const dir = ws.sessionDir(session);
  const repos = reposOf(ws, dir);
  const one = (p: string): Found => {
    if (!p || isAbsolute(p) || p.includes("\0")) return null;
    for (const rel of [p, `design/${p}`]) {
      const at = resolve(dir, rel);
      if (isInside(realish(dir), realish(at)) && isFile(at)) return { in: "session", path: rel };
    }
    for (const r of repos) {
      const at = resolve(r, p);
      if (isInside(realish(ws.root), realish(at)) && isFile(at)) return { in: "repo", abs: at };
    }
    return null;
  };
  return Object.fromEntries(paths.map((p) => [p, one(p)]));
}
