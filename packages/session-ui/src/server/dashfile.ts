// `.state/.dashboard.json` in the sessions folder a running session-ui serves: the agent-turn pane reads it
// to link to this dashboard, and checks `pid` so a crashed dashboard's file is ignored.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export const DASH_FILE = ".dashboard.json";

/** Writes the file (and lists it in the sessions folder's .gitignore inside a git repo); returns its remover. */
export function writeDashFile(sessionsDir: string, url: string, pid = process.pid): () => void {
  const path = join(sessionsDir, ".state", DASH_FILE);
  try {
    mkdirSync(join(sessionsDir, ".state"), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ url, pid })}\n`);
    ignoreInGit(sessionsDir);
  } catch {
    return () => undefined; // a read-only folder: the pane just shows no link
  }
  return () => {
    try {
      // Only our own file: a second dashboard on the same folder may have replaced it.
      if (JSON.parse(readFileSync(path, "utf8")).pid === pid) unlinkSync(path);
    } catch {
      /* already gone */
    }
  };
}

function ignoreInGit(sessionsDir: string) {
  const inRepo = spawnSync("git", ["-C", sessionsDir, "rev-parse", "--is-inside-work-tree"], { timeout: 5000 }).status === 0;
  if (!inRepo) return;
  const gi = join(sessionsDir, ".gitignore");
  const text = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  if (!text.split(/\s+/).includes(".state/")) writeFileSync(gi, `${text}${text && !text.endsWith("\n") ? "\n" : ""}.state/\n`);
}
