// Runtime state lives in <sessions>/.state/ (design/state.md "Three kinds, three places"), gitignored as one
// folder: <session>/turn.json from agent-turn, .dashboard.json.
// Files written before the move are still read from their old place until the next write.
import { existsSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { type Workspace } from "./paths.js";

export const STATE_DIR = ".state";

/** `<sessions>/.state/<session>` for a known session (the name is checked by sessionDir). */
export function stateDir(ws: Workspace, name: unknown): string {
  const rel = relative(realpathSync(ws.sessions), ws.sessionDir(name));
  return join(ws.sessions, STATE_DIR, rel);
}

/** The session's turn.json: `.state/` when it is there, else the old `<session>/turn.json`. */
export function turnPath(ws: Workspace, name: unknown): string {
  const p = join(stateDir(ws, name), "turn.json");
  const old = join(ws.sessionDir(name), "turn.json");
  return existsSync(p) || !existsSync(old) ? p : old;
}
