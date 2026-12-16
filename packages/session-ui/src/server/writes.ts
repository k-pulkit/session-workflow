import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { canComment, canEdit, isOwned, OWNED } from "../shared/rules.js";
import { BadRequest, isFile, isInside, realish, type Workspace } from "./paths.js";
import { mtimeOf, read } from "./session.js";

/**
 * The only writes the UI makes: `A:` answers in drafts, archive-only moves, `[COMMENT: ...]`
 * comments (owned docs included, journaled), the pending-review hand-off file, and the editor's save (saveFile), which alone may
 * rewrite an owned file and then journals it. Ported from session_ui.py with the same rules:
 * nothing is ever erased, owned files are never written, every path stays inside the session.
 */

const MARKER = /\[(DECIDE|YOU)\]/;
const ANY_MARKER = /\[(DECIDE|YOU|ASSUME|VERIFY)\]/;

const pad = (n: number) => String(n).padStart(2, "0");
/** Local date and time, like Python's date.today() / datetime.now(). */
export function today(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function stamp(d = new Date()): string {
  return `${today(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const toPosix = (p: string) => p.split(sep).join("/");

function isSymlink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** A session file the UI may change: it must exist, sit inside the session and not be a symlink. */
function existingFile(ws: Workspace, s: string, rel: string): string {
  const p = ws.sessionFile(s, rel);
  if (!isFile(p)) throw new BadRequest("no such file");
  if (lstatSync(join(ws.sessionDir(s), rel)).isSymbolicLink()) throw new BadRequest("symlinks cannot be changed from the UI");
  return p;
}

/**
 * Writes `text` to a temp file next to `p`, then renames it over `p`, so a reader never sees a
 * half-written file and a hard link to the old file is not written through.
 */
export function writeAtomic(p: string, text: string): void {
  const tmp = join(dirname(p), `.${basename(p)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  let mode: number | undefined;
  try {
    mode = statSync(p).mode & 0o777;
  } catch {
    /* new file */
  }
  try {
    writeFileSync(tmp, text, { encoding: "utf8", flag: "wx" });
    if (mode !== undefined) chmodSync(tmp, mode);
    renameSync(tmp, p);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      /* temp file was never made */
    }
    throw e;
  }
}

/** Appends `text` to `p` (made if missing), atomically. */
function appendAtomic(p: string, text: string): void {
  writeAtomic(p, read(p) + text);
}

/** Refuses a path (or folder) under the session dir whose real path, symlinks followed, leaves it. */
function stayInside(d: string, p: string): string {
  if (!isInside(d, realish(p))) throw new BadRequest(`${toPosix(relative(d, p))} points outside the session`);
  return p;
}

/** Line ending of `text`: CRLF if it has any, else LF. Returned as the suffix for "\n"-split lines. */
const crOf = (text: string) => (text.includes("\r\n") ? "\r" : "");

/** Refuses an owned file by the path as asked and by its real path in session `d` (a symlinked drafts/ into design/). */
function refuseOwned(rel: string, p: string, d: string) {
  for (const name of [basename(rel), basename(p)]) {
    if (OWNED.has(name)) throw new BadRequest(`${name} belongs to a workflow skill and cannot be changed from the UI`);
  }
  for (const r of [rel, toPosix(relative(d, p))]) {
    if (isOwned(r)) throw new BadRequest(`${r} belongs to a workflow skill and cannot be changed from the UI`);
  }
}

/** Free destination in `dir` for `name`: name.md, name-1.md, name-2.md ... */
function freeName(dir: string, name: string): string {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let dest = join(dir, name);
  for (let i = 1; existsSync(dest); i++) dest = join(dir, `${stem}-${i}${ext}`);
  return dest;
}

/** Count of [DECIDE]/[YOU] markers with no non-empty `A:` answer (lines before the first ## are legend). */
export function openMarkers(text: string): number {
  return markerLines(text).filter((m) => !m.answered).length;
}

/** Every real marker line (0-based) and whether it already has an answer. */
export function markerLines(text: string): { k: number; line: string; answered: boolean }[] {
  const lines = text.split("\n");
  let first = lines.findIndex((l) => l.startsWith("## "));
  if (first < 0) first = lines.length;
  const out: { k: number; line: string; answered: boolean }[] = [];
  for (let k = first + 1; k < lines.length; k++) {
    if (!MARKER.test(lines[k].replace(/`[^`]*`/g, ""))) continue;
    let answered = false;
    for (let j = k + 1; j < lines.length; j++) {
      const s = lines[j].trim();
      if (s.startsWith("#") || ANY_MARKER.test(lines[j])) break;
      if (s.startsWith("A:")) {
        answered = !!s.slice(2).trim();
        break;
      }
      if (!s && !(j + 1 < lines.length && /^[ \t]/.test(lines[j + 1]))) break;
    }
    out.push({ k, line: lines[k], answered });
  }
  return out;
}

/**
 * Inserts an `A:` line after the block of a [DECIDE]/[YOU] marker in a draft. The marker line
 * must still equal `orig`, so a draft edited since the page loaded is never written at the wrong place.
 */
export function answerMarker(ws: Workspace, s: string, rel: string, lineNo: number, orig: string, answer: string): void {
  if (!(rel.startsWith("drafts/") && rel.endsWith(".draft.md"))) throw new BadRequest("markers can only be answered in drafts/*.draft.md");
  const p = existingFile(ws, s, rel);
  const src = read(p);
  const cr = crOf(src);
  const lines = src.split("\n");
  const k = lineNo - 1;
  if (!Number.isInteger(k) || k < 0 || k >= lines.length || lines[k] !== orig || !MARKER.test(orig)) {
    throw new BadRequest("the draft changed since it was loaded; reload and try again");
  }
  const text = String(answer ?? "").split(/\s+/).filter(Boolean).join(" ");
  if (!text) throw new BadRequest("empty answer");
  // The marker's block runs to the next blank line, heading or marker. An empty "A:" placeholder in it
  // (or right after a blank line, as list items with sub-bullets often have) is filled in place.
  let j = k + 1;
  let empty: number | null = null;
  while (j < lines.length && !lines[j].trimStart().startsWith("#") && !ANY_MARKER.test(lines[j])) {
    const t = lines[j].trim();
    if (t.startsWith("A:")) {
      if (t.slice(2).trim()) throw new BadRequest("this marker already has an answer; edit the draft to change it");
      empty = j;
      break;
    }
    if (!t && (j + 1 >= lines.length || !/^[ \t]/.test(lines[j + 1]))) break;
    j++;
  }
  if (empty !== null) {
    lines[empty] = `${/^\s*/.exec(lines[empty])![0]}A: ${text}${lines[empty].endsWith("\r") ? "\r" : ""}`;
  } else {
    let indent = /^\s*/.exec(orig)![0];
    if (/^\s*([-*+]|\d+\.)\s/.test(orig)) indent += "  ";
    lines.splice(j, 0, `${indent}A: ${text}${cr}`);
  }
  writeAtomic(p, lines.join("\n"));
}

/**
 * Soft delete: moves a draft or an unowned top-level file to archive/<date>/deleted/. Owned files
 * are refused. Nothing is erased; the move is listed in archive/<date>/MANIFEST.md.
 */
export function trashFile(ws: Workspace, s: string, rel: string): string {
  const d = ws.sessionDir(s);
  const p = existingFile(ws, s, rel);
  const parts = toPosix(relative(d, p)).split("/");
  if (!((parts[0] === "drafts" && parts.length === 2) || parts.length === 1)) {
    throw new BadRequest("only drafts and top-level session files can be deleted here");
  }
  refuseOwned(rel, p, d);
  const day = today();
  const destDir = stayInside(d, join(d, "archive", day, "deleted", ...parts.slice(0, -1)));
  const manifest = stayInside(d, join(d, "archive", day, "MANIFEST.md"));
  mkdirSync(destDir, { recursive: true });
  const dest = freeName(destDir, basename(p));
  renameSync(p, dest);
  const destRel = toPosix(relative(d, dest));
  appendAtomic(manifest, `- ${stamp()} deleted in session-ui: ${parts.join("/")} -> ${destRel}\n`);
  return destRel;
}

/**
 * Moves drafts beyond the `keep` newest into archive/<date>/drafts/, never ones still in review
 * (open markers). Each move is listed in archive/<date>/MANIFEST.md.
 */
export function archiveOldDrafts(ws: Workspace, s: string, keep = 10): { moved: string[]; skipped: string[] } {
  const d = ws.sessionDir(s);
  const dir = stayInside(d, join(d, "drafts"));
  const day = today();
  const destDir = stayInside(d, join(d, "archive", day, "drafts"));
  const manifest = stayInside(d, join(d, "archive", day, "MANIFEST.md"));
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".md") && !n.startsWith("."));
  } catch {
    return { moved: [], skipped: [] };
  }
  const drafts = names
    .map((n) => join(dir, n))
    .filter((f) => lstatSync(f).isFile())
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  const moved: string[] = [];
  const skipped: string[] = [];
  for (const f of drafts.slice(keep)) {
    const name = basename(f);
    if (openMarkers(read(f))) {
      skipped.push(`drafts/${name} (open markers)`);
      continue;
    }
    mkdirSync(destDir, { recursive: true });
    const dest = freeName(destDir, name);
    renameSync(f, dest);
    moved.push(`drafts/${name} -> ${toPosix(relative(d, dest))}`);
  }
  if (moved.length) {
    const body = `\n## ${stamp()} — archive old drafts (session-ui button; kept the ${keep} newest)\n${moved.map((x) => `- ${x}\n`).join("")}`;
    appendAtomic(manifest, body);
  }
  return { moved, skipped };
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])(\s+)/;

/**
 * Inserts `[COMMENT: comment]` after source line `endLine` (1-based, the end of the rendered block
 * the selection came from), shaped so it renders next to that block:
 * - after a list item line or an indented continuation: indented to the item's text, no blank line,
 *   so it stays inside the item (and above any nested list);
 * - inside a blockquote: the same `>` prefix;
 * - anything else (paragraph, heading, table, code fence): as its own paragraph, blank lines around.
 * Returns the 1-based line of the comment and how many lines were inserted.
 */
export function insertComment(text: string, endLine: number, comment: string): { text: string; line: number; inserted: number } {
  const cr = crOf(text);
  const lines = text.split("\n");
  if (!Number.isInteger(endLine) || endLine < 1 || endLine > lines.length) throw new BadRequest("bad line");
  const L = lines[endLine - 1];
  const mark = `[COMMENT: ${comment}]`;
  const li = LIST_ITEM.exec(L);
  const quote = /^\s*(?:>\s?)+/.exec(L);
  let add: string[];
  let at = 0;
  if (li) add = [" ".repeat(li[1].replace(/\t/g, "    ").length + li[2].length + li[3].length) + mark];
  else if (quote) add = [quote[0] + mark];
  else if (L.trim() && /^\s+/.test(L) && !/^\s*(```|~~~|\|)/.test(L)) add = [/^\s+/.exec(L)![0] + mark];
  else {
    // A fence or table indented inside a list item: keep the comment at the block's indent so the item goes on.
    const lead = L.trim() ? /^\s*/.exec(L)![0] : "";
    add = L.trim() ? ["", lead + mark] : [mark];
    at = add.length - 1;
    const next = lines[endLine];
    if (next !== undefined && next.trim()) add.push("");
  }
  lines.splice(endLine, 0, ...add.map((x) => x + cr));
  return { text: lines.join("\n"), line: endLine + 1 + at, inserted: add.length };
}

/** One-line comment text: whitespace collapsed, brackets swapped for parentheses so the marker stays one bracket pair. */
export function cleanComment(c: string): string {
  const t = String(c ?? "").split(/\s+/).filter(Boolean).join(" ").replace(/\[/g, "(").replace(/\]/g, ")");
  if (!t) throw new BadRequest("empty comment");
  if (t.length > 2000) throw new BadRequest("comment too long (2000 characters at most)");
  return t;
}

/**
 * Writes a `[COMMENT: ...]` comment into a session file the dashboard may comment on (canComment,
 * by the path as asked and by its real path), when the file has not changed since the page loaded
 * it. A comment in a skill-owned file also gets a journal line, so the agent knows to look.
 */
export function addComment(ws: Workspace, s: string, rel: string, endLine: number, mtime: number, comment: string) {
  if (!canComment(rel)) throw new BadRequest("comments cannot go in this file (the journal, Done archives, lenses and archive/ stay as written)");
  const p = existingFile(ws, s, rel);
  const d = ws.sessionDir(s);
  const real = toPosix(relative(realish(d), realish(p)));
  if (!canComment(real)) throw new BadRequest("comments cannot go in this file (the journal, Done archives, lenses and archive/ stay as written)");
  if (typeof mtime !== "number" || Math.abs(mtimeOf(p) - mtime) > 1e-6) throw new BadRequest("the file changed since it was loaded; reload and try again");
  const out = insertComment(read(p), endLine, cleanComment(comment));
  writeAtomic(p, out.text);
  const journaled = journalUserNote(d, rel, real, "commented on");
  return { line: out.line, inserted: out.inserted, mtime: mtimeOf(p), journaled };
}

/** Appends `note: (user) <verb> <rel> in the dashboard.` when `rel` (or its real path) is skill-owned. */
function journalUserNote(d: string, rel: string, real: string, verb: string): boolean {
  const journal = join(d, "Journal.md");
  const ok = (isOwned(rel) || isOwned(real)) && isFile(journal) && !isSymlink(journal);
  if (ok) appendAtomic(journal, `${read(journal).endsWith("\n") ? "" : "\n"}- [${stamp()}] note: (user) ${verb} ${rel} in the dashboard.\n`);
  return ok;
}

export interface PendingItem { p: string; line: number; quote: string; comment: string }

/**
 * Appends the new comments to drafts/.pending-review.md, the hand-off file the agent reads when
 * the user says "reviewed". Each item names the file, the line and the quoted selection.
 */
export function writePendingReview(ws: Workspace, s: string, items: unknown): { path: string; count: number } {
  if (!Array.isArray(items) || !items.length || items.length > 200) throw new BadRequest("send 1 to 200 comments");
  const clean = items.map((x) => {
    const it = (x ?? {}) as Record<string, unknown>;
    const p = typeof it.p === "string" ? it.p : "";
    if (!canComment(p)) throw new BadRequest(`bad path: ${p}`);
    ws.sessionFile(s, p);
    const line = Number(it.line);
    if (!Number.isInteger(line) || line < 1) throw new BadRequest("bad line");
    const one = (v: unknown, n: number) => String(v ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, n);
    return { p, line, quote: one(it.quote, 300), comment: one(it.comment, 2000) };
  });
  const rel = "drafts/.pending-review.md";
  const d = ws.sessionDir(s);
  const f = ws.sessionFile(s, rel);
  // sessionFile returns the resolved path, so the symlink check must look at the unresolved one.
  if (isSymlink(join(d, rel))) throw new BadRequest("symlinks cannot be changed from the UI");
  refuseOwned(rel, f, d);
  mkdirSync(stayInside(d, join(d, "drafts")), { recursive: true });
  const head = existsSync(f)
    ? ""
    : `# Pending review — ${s}\n\nComments added in session-ui. Each one is already a \`[COMMENT: ...]\` line (older ones \`[CHANGE: ...]\`) in its file, at the line given (at the time it was added). Apply them as a "reviewed" pass.\n`;
  const body = `\n## ${stamp()}\n\n${clean.map((c) => `- \`${c.p}\` line ${c.line}: "${c.quote.replace(/"/g, "'")}" -> ${c.comment}\n`).join("")}`;
  appendAtomic(f, head + body);
  return { path: rel, count: clean.length };
}

/** Largest text the editor may save, in UTF-16 code units (about 2 MB). */
export const MAX_SAVE = 2 * 1024 * 1024;

/**
 * The dashboard editor's save. Writes `text` over session file `rel` when `canEdit` allows it
 * (by the path as asked and by its real path), the file exists, is no symlink, and has not
 * changed since the page read it (`mtime`). A skill-owned file also gets one journal line, so
 * the agent knows to re-read it instead of trusting what it last wrote.
 */
export function saveFile(ws: Workspace, s: string, rel: string, text: unknown, mtime: unknown): { mtime: number; journaled: boolean } {
  if (!canEdit(rel)) throw new BadRequest("this file cannot be edited from the dashboard");
  if (typeof text !== "string") throw new BadRequest("missing text");
  if (text.length > MAX_SAVE) throw new BadRequest("the text is too large to save");
  const p = existingFile(ws, s, rel);
  const d = ws.sessionDir(s);
  const real = toPosix(relative(realish(d), realish(p)));
  if (!canEdit(real)) throw new BadRequest("this file cannot be edited from the dashboard");
  if (typeof mtime !== "number" || Math.abs(mtimeOf(p) - mtime) > 1e-6) throw new BadRequest("the file changed since you opened it; copy your text, reload and try again");
  writeAtomic(p, text);
  return { mtime: mtimeOf(p), journaled: journalUserNote(d, rel, real, "edited") };
}
