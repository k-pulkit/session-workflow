import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { checklistOf, stepStartOf, testsPassed, type CheckItem } from "../shared/checklist.js";
import type { Workspace } from "./paths.js";
import { planModels, read, turnFor } from "./session.js";
import { turnPath } from "./state.js";

function gitLines(dir: string, args: string[]): string[] {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The step in focus's checklist, ticked like the agent-turn mod's: its `### Code` items against the working
 * tree and the commits since the step started, and its tests item against the last wrap's tests.
 */
export function checklistFor(ws: Workspace, session: string): { step: string; items: CheckItem[]; repoRoot?: string } | null {
  const dir = ws.sessionDir(session);
  const f = planModels(dir).plan.focus;
  const items = f?.design?.codeItems;
  if (!f || !items?.length) return null;
  // The step's repo, as the mod finds it: the entry's `Repo:` line, else Plan.md's Repos header, from the
  // workspace root. In a multi-repo workspace the session folder is in no repo, so it cannot be the start.
  const named = f.design?.repo ?? planRepo(read(join(dir, "Plan.md")) ?? "");
  const base = named ? (isAbsolute(named) ? named : join(ws.root, named.replace(/\/+$/, ""))) : dir;
  const repo = gitLines(existsSync(base) ? base : dir, ["rev-parse", "--show-toplevel"])[0];
  const start = stepStartOf(read(join(dir, "Journal.md")) ?? "");
  const changed = repo
    ? [
        ...gitLines(repo, ["diff", "HEAD", "--name-only", "--no-renames"]),
        ...gitLines(repo, ["ls-files", "--others", "--exclude-standard"]),
        ...(start === undefined ? [] : gitLines(repo, ["log", "--no-renames", `--since=${new Date(start).toISOString()}`, "--name-only", "--format=", "HEAD"])),
      ]
    : [];
  const wrap = (turnFor(turnPath(ws, session)) as { wrap?: { tests?: string | null; at?: string } } | null)?.wrap;
  const fresh = !!wrap?.at && (start === undefined || Date.parse(wrap.at) >= start);
  // An item written from the workspace root (`<repo>/src/a.ts`) is made repo-relative, as in the mod.
  const pre = named && !isAbsolute(named) ? `${named.replace(/\/+$/, "")}/` : undefined;
  const rel = items.map((i) => (pre && i.path?.startsWith(pre) ? { ...i, path: i.path.slice(pre.length) } : i));
  return { step: `P${f.phase ?? "?"}/S${f.step ?? "?"}`, items: checklistOf(rel, changed, fresh && testsPassed(wrap?.tests)), ...(repo ? { repoRoot: repo } : {}) };
}

/** Plan.md's `**Repos:**` / `**Repo:**` header: its first repo path (copied from the mod's planRepo). */
export function planRepo(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex((l) => /^\s*\*\*Repos?:\*\*/i.test(l));
  if (i < 0) return undefined;
  const first = (l: string | undefined) => {
    const rest = (l ?? "").replace(/^\s*(?:[-*+]\s+)?(?:\*\*Repos?:\*\*)?\s*/i, "");
    return /^`([^`]+)`/.exec(rest)?.[1] ?? /^([\w.@-]+\/[\w./@-]+)/.exec(rest)?.[1];
  };
  return first(lines[i]) ?? (/^\s*[-*+]\s/.test(lines[i + 1] ?? "") ? first(lines[i + 1]) : undefined);
}
