import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { CARD_KINDS, GUIDE_FLAGS, GUIDE_WEIGHTS, kindOfWeight, relocate, type GuideNote, type StepNotes } from "../shared/guide.js";
import { BadRequest, isInside, realish, type Workspace } from "./paths.js";

// "PLAN" holds the cards left while no step was in focus (agent_turn.py PLAN_NOTES).
const STEP = /^(P(\w{1,6})\/S(\w{1,6})|PLAN)$/;

function git(repo: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", "-C", repo, "--no-pager", ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  } catch {
    return undefined;
  }
}

const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** A note from the file, or undefined when it is not one; unknown weights and flags are mended as agent_turn.py does. */
function noteOf(v: unknown): GuideNote | undefined {
  if (!v || typeof v !== "object") return undefined;
  const n = v as Record<string, unknown>;
  if (typeof n.id !== "string" || typeof n.file !== "string" || !Number.isInteger(n.line) || typeof n.text !== "string") return undefined;
  return {
    id: n.id, file: n.file, line: n.line as number, side: n.side === "old" ? "old" : "new",
    anchor: typeof n.anchor === "string" ? n.anchor : "", title: typeof n.title === "string" ? n.title : "",
    weight: GUIDE_WEIGHTS.includes(n.weight as never) ? (n.weight as GuideNote["weight"]) : "core",
    flags: strs(n.flags).filter((f) => GUIDE_FLAGS.includes(f as never)).slice(0, 2) as GuideNote["flags"],
    text: n.text,
    links: (Array.isArray(n.links) ? n.links : []).flatMap((l) => (l && typeof l === "object" && typeof (l as { to?: unknown }).to === "string" ? [{ to: (l as { to: string }).to, label: String((l as { label?: unknown }).label ?? "") }] : [])),
    at: typeof n.at === "string" ? n.at : undefined,
    kind: CARD_KINDS.includes(n.kind as never) ? (n.kind as GuideNote["kind"]) : kindOfWeight(n.weight as string),
    ...(n.in === "session" ? { in: "session" as const } : {}),
    ...(typeof n.who === "string" && n.who ? { who: n.who } : {}),
  };
}

/** `<session>/notes/P5-S1.json` for step "P5/S1", read and checked; undefined when there is none. */
export function readStepNotes(dir: string, step: string): StepNotes | undefined {
  // agent_turn.py writes the id upper-cased (P5-S2B.json); Plan.md's parser gives "2b".
  step = step.toUpperCase();
  if (!STEP.test(step)) throw new BadRequest("bad step");
  const p = join(dir, "notes", `${step.replace("/", "-")}.json`);
  if (!existsSync(p)) return undefined;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== "object") return undefined;
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).flatMap((n) => noteOf(n) ?? []);
  return {
    step, notes, commits: strs(raw.commits), route: strs(raw.route), brief: typeof raw.brief === "string" ? raw.brief : "",
    order: (Array.isArray(raw.order) ? raw.order : []).flatMap((o) => (o && typeof o === "object" && typeof (o as { file?: unknown }).file === "string" ? [{ file: (o as { file: string }).file, why: String((o as { why?: unknown }).why ?? "") }] : [])),
    repo: typeof raw.repo === "string" ? raw.repo : "",
    ...(Array.isArray(raw.committed) ? { committed: strs(raw.committed) } : {}),
    ...(typeof raw.waived === "string" ? { waived: raw.waived } : {}),
    ...(raw.checks && typeof raw.checks === "object" ? { checks: Object.fromEntries(Object.entries(raw.checks).filter(([k, v]) => BATCH.test(k) && typeof v === "string")) } : {}),
  };
}

/** A card on a session markdown file, placed on the file as it is now (session files are not in the step's commits). */
export function placeSessionCard(dir: string, n: GuideNote, taken = new Set<string>(), step?: string): GuideNote {
  // Implementation.md holds one step at a time: a card from an earlier step sits in that step's
  // ImplementationDone.md entry, never on the new step's headings of the same name ("### SPEC").
  if (n.file === "Implementation.md" && step && stepOfDoc(dir, "Implementation.md") !== step.toUpperCase()) {
    return placeInDone(dir, n, step, taken);
  }
  const here = placeOn(dir, n, taken);
  // A finished phase moves from Plan.md to PlanDone.md unchanged: its cards follow it there.
  if (here.stale && n.file === "Plan.md") {
    const moved = placeOn(dir, { ...n, file: "PlanDone.md" }, taken);
    if (!moved.stale) return moved;
  }
  return here;
}

const STEP_HEAD = /^##\s.*?Phase\s+(\w+)\s*\/\s*Step\s+(\w+)/;

function linesOf(dir: string, file: string): string[] | undefined {
  try {
    const t = readFileSync(join(dir, file), "utf8").split("\n");
    if (t[t.length - 1] === "") t.pop();
    return t.map((l) => l.replace(/\r$/, ""));
  } catch {
    return undefined;
  }
}

/** "P24/S1" for the first `## Phase 24 / Step 1` heading of a session file, or undefined. */
function stepOfDoc(dir: string, file: string): string | undefined {
  for (const l of linesOf(dir, file) ?? []) {
    const m = STEP_HEAD.exec(l);
    if (m) return `P${m[1]}/S${m[2]}`.toUpperCase();
  }
  return undefined;
}

/** The card on its step's last entry in ImplementationDone.md, searched only inside that entry. */
function placeInDone(dir: string, n: GuideNote, step: string, taken: Set<string>): GuideNote {
  const file = "ImplementationDone.md";
  const lines = linesOf(dir, file) ?? [];
  let start = -1;
  lines.forEach((l, i) => { const m = STEP_HEAD.exec(l); if (m && `P${m[1]}/S${m[2]}`.toUpperCase() === step.toUpperCase()) start = i; });
  if (start < 0) return { ...n, stale: true };
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^##\s/.test(lines[i]!)) { end = i; break; }
  const range = Array.from({ length: end - start }, (_, i) => start + i + 1);
  const moved = { ...n, file, line: -1 };  // -1: the stored line is Implementation.md's, never a hit here
  const at = relocate(moved, range, (_f, _s, line) => lines[line - 1], taken);
  return at === undefined ? { ...n, stale: true } : { ...moved, line: at, stale: false };
}

function placeOn(dir: string, n: GuideNote, taken: Set<string>): GuideNote {
  const p = resolve(dir, n.file);
  let lines: string[] | undefined;
  try {
    lines = isInside(realish(dir), realish(p)) && existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8").split("\n") : undefined;
  } catch {
    lines = undefined;
  }
  if (lines && lines[lines.length - 1] === "") lines.pop();
  // Plan files: check-off turns "- [ ]" into "- [x]" (or [~], [-]) at the start of the anchor, so
  // compare with the marker read as "[ ]" on both sides, or every step card goes stale when its step closes.
  const blind = n.file === "Plan.md" || n.file === "PlanDone.md";
  const probe = blind ? { ...n, anchor: unmark(n.anchor) } : n;
  const text = (line: number) => lines![line - 1]?.replace(/\r$/, "");
  const at = lines ? relocate(probe, lines.map((_, i) => i + 1), (_f, _s, line) => (blind ? grown(unmark(text(line)), probe.anchor) : text(line)), taken) : undefined;
  return { ...n, line: at ?? n.line, stale: at === undefined };
}

/** A short step line that grew an outcome at check-off still starts with its anchor: read it as the anchor. */
function grown(line: string | undefined, anchor: string): string | undefined {
  return line !== undefined && anchor.length > 0 && line.trimStart().startsWith(anchor) ? anchor : line;
}

/** "- [x] Step 2 ..." → "- [ ] Step 2 ...": a step line read without its marker. */
function unmark<T extends string | undefined>(line: T): T {
  return (line === undefined ? line : line.replace(/^(\s*-\s)\[[x~\- ]\]/i, "$1[ ]")) as T;
}

/** A review batch id: "staged", or `<hash>:<part>` (shared/batches.ts). */
const BATCH = /^(staged|[0-9a-f]{7,40}:\d{1,3})$/;

/** The repo the notes' files are in: `repo` under the workspace root, else the repo holding the session. */
export function notesRepo(ws: Workspace, dir: string, sn: StepNotes): string | undefined {
  if (sn.repo) {
    const p = resolve(ws.root, sn.repo);
    return p === ws.root || isInside(ws.root, p) ? p : undefined; // "." = the workspace is the repo
  }
  return git(dir, ["rev-parse", "--show-toplevel"])?.trim() || undefined;
}

export interface PlacedNotes extends StepNotes {
  /** The commit the lines were placed against; "" = the working tree (the step is not committed yet). */
  placedAt: string;
  /** The repo the note paths are relative to, absolute; for links into the code. */
  repoRoot?: string;
  /** The step's changed files (its commits, or the working tree before one), for the files column on Now. */
  changed: { path: string; add: number; del: number; gone?: boolean }[];
  /** Files changed in the working tree now. */
  dirty: PlacedNotes["changed"];
}

/** Per-file line counts of the step's commits, or of the working tree against HEAD before the first commit. */
function changedFiles(repo: string | undefined, commits: string[]): PlacedNotes["changed"] {
  if (!repo) return [];
  const out = new Map<string, { path: string; add: number; del: number }>();
  const addRows = (text: string | undefined) => {
    for (const row of (text ?? "").split("\n")) {
      const [a, d, path] = row.split("\t");
      if (!path || path.includes(".claude/")) continue;
      const f = out.get(path) ?? { path, add: 0, del: 0 };
      out.set(path, { path, add: f.add + (Number(a) || 0), del: f.del + (Number(d) || 0) });
    }
  };
  if (commits.length) for (const c of commits) addRows(git(repo, ["show", "--numstat", "--format=", "--no-renames", c]));
  else {
    addRows(git(repo, ["diff", "HEAD", "--numstat", "--no-renames"]));
    for (const u of (git(repo, ["ls-files", "--others", "--exclude-standard"]) ?? "").split("\n")) if (u && !u.includes(".claude/") && !out.has(u)) out.set(u, { path: u, add: 0, del: 0 });
  }
  return [...out.values()].map((f) => (existsSync(resolve(repo, f.path)) ? f : { ...f, gone: true }));
}

/**
 * A step's notes with each line placed on the code: a committed note on the file at the step's last commit,
 * a note not committed yet on the working tree. A note whose anchor is nowhere is stale.
 */
export function placedNotes(ws: Workspace, session: string, step: string): PlacedNotes {
  const dir = ws.sessionDir(session);
  const sn = readStepNotes(dir, step);
  if (!sn) {
    // No notes yet (the agent has not called note): still list the working tree, so the step in focus
    // shows its changed files on Now from the first edit. The client shows `dirty` only for that step.
    const repo = notesRepo(ws, dir, { repo: "" } as StepNotes);
    const dirty = changedFiles(repo, []);
    return { step, commits: [], brief: "", order: [], notes: [], route: [], repo: "", placedAt: "", repoRoot: repo, changed: dirty, dirty };
  }
  const repo = notesRepo(ws, dir, sn);
  const valid = sn.commits.filter((c) => /^[0-9a-f]{7,40}$/.test(c) && repo && git(repo, ["rev-parse", "--verify", "--quiet", `${c}^{commit}`]));
  const last = valid.at(-1);
  const files = new Map<string, string[] | undefined>();
  const linesOf = (file: string, rev: string | undefined) => {
    const key = `${rev ?? ""}:${file}`;
    if (!files.has(key)) {
      let text: string | undefined;
      if (repo && rev) text = git(repo, ["show", `${rev}:${file}`]);
      else if (repo) {
        // Real paths, so a symlink in the repo cannot point the read outside it; a folder or a gone file is stale.
        const p = resolve(repo, file);
        try {
          text = existsSync(p) && isInside(realish(repo), realish(p)) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;
        } catch {
          text = undefined;
        }
      }
      // Lines as agent_turn.py counts them: split on \n, no empty item after a final newline.
      const lines = text?.split("\n");
      if (lines && lines[lines.length - 1] === "") lines.pop();
      files.set(key, lines);
    }
    return files.get(key);
  };
  const sealed = new Set(sn.committed ?? sn.notes.map((n) => n.id));
  // No taken set: agent_turn.py lets two notes share a line, so the second must not go stale here.
  const taken = new Set<string>();
  const notes = sn.notes.map((n) => {
    if (n.in === "session") return placeSessionCard(dir, n, taken, sn.step);
    const rev = sealed.has(n.id) ? last : undefined;
    const lines = linesOf(n.file, rev);
    const at = lines ? relocate(n, lines.map((_, i) => i + 1), (_f, _s, line) => lines[line - 1], taken) : undefined;
    const placed = { ...n, line: at ?? n.line, stale: at === undefined };
    if (!rev) return placed;
    // The card shows the code as committed; an editor opens the file as it is today, where the line may have moved.
    const tree = linesOf(n.file, undefined);
    if (!tree) return { ...placed, gone: true };
    const now = relocate(placed, tree.map((_, i) => i + 1), (_f, _s, line) => tree[line - 1], taken);
    return { ...placed, now: now ?? null };
  });
  return { ...sn, notes, placedAt: last ?? "", repoRoot: repo, changed: changedFiles(repo, valid), dirty: changedFiles(repo, []) };
}

/** A card with the step whose notes file holds it ("P15/S1"). */
export type SessionCard = GuideNote & { step: string };

/**
 * Every card of the session, across the steps' notes files (design/cards.md): session-file cards placed on
 * the file as it is now, code cards at their stored line (the step's Files column places those on the commit).
 */
export function sessionCards(ws: Workspace, session: string): SessionCard[] {
  const dir = ws.sessionDir(session);
  let names: string[] = [];
  try {
    names = readdirSync(join(dir, "notes")).filter((n) => /^(P\w{1,6}-S\w{1,6}|PLAN)\.json$/.test(n));
  } catch {
    return [];
  }
  const out: SessionCard[] = [];
  for (const name of names.sort()) {
    const step = name.slice(0, -5).replace("-", "/");
    const sn = readStepNotes(dir, step);
    for (const n of sn?.notes ?? []) out.push({ ...(n.in === "session" ? placeSessionCard(dir, n, undefined, sn!.step) : n), step: sn!.step });
  }
  return out;
}

/** The most a peek reads: a file past this is not one to read in the dashboard. */
const PEEK_MAX = 1_000_000;

/**
 * One file of a step's repo for the read-only peek on Now: the working tree (`tree`), or the file at the
 * step's last commit (`commit`), where its committed cards were placed. Same repo and inside checks as the
 * notes' own reads; a missing, outside, binary or oversized file is a BadRequest.
 */
export function sourceText(ws: Workspace, session: string, step: string, file: string, at: "tree" | "commit"): string {
  const dir = ws.sessionDir(session);
  // readStepNotes refuses a step id that is not one (no path in it).
  const sn = readStepNotes(dir, step) ?? ({ repo: "", commits: [] } as unknown as StepNotes);
  const repo = notesRepo(ws, dir, sn);
  if (!repo) throw new BadRequest("no repo for this step");
  const p = resolve(repo, file);
  if (!isInside(repo, p)) throw new BadRequest("outside the repo");
  let text: string | undefined;
  if (at === "commit") {
    // The same commit placedNotes used: one that is still in the repo.
    const last = sn.commits.filter((c) => /^[0-9a-f]{7,40}$/.test(c) && git(repo, ["rev-parse", "--verify", "--quiet", `${c}^{commit}`])).at(-1);
    text = last ? git(repo, ["show", `${last}:${file}`]) : undefined;
  } else {
    try {
      text = existsSync(p) && isInside(realish(repo), realish(p)) && statSync(p).isFile() && statSync(p).size <= PEEK_MAX ? readFileSync(p, "utf8") : undefined;
    } catch {
      text = undefined;
    }
  }
  if (text === undefined) throw new BadRequest("file not found");
  if (text.length > PEEK_MAX || text.includes("\u0000")) throw new BadRequest("not a text file to peek at");
  return text;
}
