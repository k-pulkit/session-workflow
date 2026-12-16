import { findPaths } from "./find.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { Hono, type Context } from "hono";
import { BadRequest, isFile, Workspace } from "./paths.js";
import { SearchIndex } from "./search.js";
import { workflowFor } from "./workflow.js";
import { addComment, answerMarker, archiveOldDrafts, markerLines, saveFile, trashFile, writePendingReview } from "./writes.js";
import { phaseCommits } from "./phase.js";
import { placedNotes, sessionCards, sourceText } from "./notes.js";
import { checklistFor } from "./checklist.js";
import { saveSettings, settingsView } from "./settings.js";
import { buildId } from "./web.js";
import { execFileSync } from "node:child_process";

/** Commits on HEAD not on its upstream; null with no upstream or outside git. */
export function aheadOf(dir: string): number | null {
  try {
    const n = execFileSync("git", ["-C", dir, "rev-list", "--count", "@{u}..HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).trim();
    return /^\d+$/.test(n) ? Number(n) : null;
  } catch {
    return null;
  }
}

function branchOf(dir: string): string {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).trim();
  } catch {
    return "";
  }
}
import { turnPath } from "./state.js";
import { archiveItems, prune, restoreItems, storageList } from "./storage.js";
import { alignmentFor, coverageFor, designFor, designTopics, findSessions, mtimeOf, pairedStepIn, planModels, planStats, read, requirementsFor, sessionSummary, turnFor } from "./session.js";

export interface AppOptions {
  root: string;
  /** Session the page opens by default ("" = the first one). */
  session?: string;
  /** help.md shipped with the package. */
  helpPath: string;
  /** The built web app's folder, for /api/build (the page reloads when its build id changes); null when not built. */
  web?: string | null;
  /** session-flow's SKILL.md, whose help tables are appended to help.md. */
  skillPath?: string;
  /** The --host address the server binds; requests naming it in Host are allowed too. */
  host?: string;
}

const RAW_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8",
};

export function vscodePrefix(): string {
  const distro = process.env.WSL_DISTRO_NAME;
  return distro ? `vscode://vscode-remote/wsl+${distro}` : "vscode://file";
}

/** help.md plus the live skill tables from session-flow's help mode (kept in one place there). */
export function helpText(helpPath: string, skillPath: string): string {
  const skill = read(skillPath).replace(/^---\n[\s\S]*?\n---\n/, "");
  const keep = skill
    .split(/^(?=\| Skill \| Use when \| Say \|)/m)
    .filter((sec) => sec.startsWith("| Skill | Use when | Say |") || sec.startsWith("**Called for you:**"))
    // Each kept part ends at the next heading, so the rest of the skill does not leak into Help.
    .map((sec) => sec.split(/^#{1,3} /m)[0]);
  // Its own "# Skills" group, so the Help page lists it in its index.
  return keep.length ? `${read(helpPath)}\n\n# Skills\n\n## Which skill to use\n\n${keep.join("\n")}` : read(helpPath);
}

/** Hostname as URL.hostname writes it: IPv6 in brackets, lower case. */
function hostnameOf(hostHeader: string): string | null {
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return null;
  }
}

/** Host names the server answers to: loopback names plus the configured --host. */
export function allowedHosts(host?: string): Set<string> {
  const out = new Set(["localhost", "127.0.0.1", "[::1]"]);
  if (host) out.add(hostnameOf(host.includes(":") && !host.startsWith("[") ? `[${host}]` : host) ?? host);
  return out;
}

/** Reads a required query or body field; a missing one is a 400 like the Python KeyError. */
export function need(v: Record<string, unknown>, k: string): string {
  const x = v[k];
  if (typeof x !== "string" || !x) throw new BadRequest(`missing ${k}`);
  return x;
}

/** The API, with the same paths and JSON shapes as the Python session_ui.py. */
export function createApp(opts: AppOptions): Hono {
  const ws = new Workspace(opts.root);
  const app = new Hono();
  const index = new SearchIndex(ws);
  const skillPath = opts.skillPath ?? join(homedir(), ".claude", "skills", "session-flow", "SKILL.md");

  // DNS rebinding defence: a page on another site whose name is re-pointed at 127.0.0.1 still sends
  // its own name in Host, so only loopback names and the --host value are served. A POST that names
  // an Origin must also come from this same host.
  const hosts = allowedHosts(opts.host);
  app.use("*", async (c, next) => {
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    const name = hostnameOf(host);
    if (!name || !hosts.has(name)) return c.json({ error: "unknown Host" }, 403);
    const origin = c.req.header("origin");
    if (c.req.method === "POST" && origin !== undefined) {
      let ok = false;
      try {
        ok = new URL(origin).host === host.toLowerCase();
      } catch {
        /* "null" or junk */
      }
      if (!ok) return c.json({ error: "cross-origin request refused" }, 403);
    }
    await next();
  });
  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  app.onError((e, c: Context) => {
    if (e instanceof BadRequest) return c.json({ error: e.message }, 400);
    return c.json({ error: String((e as Error).message ?? e) }, 500);
  });

  // repo@branch for the header: the workspace folder's name and its branch ("" when it is not a git repo).
  // The status bar's branch segment: the branch and how far it is ahead of its upstream.
  app.get("/api/git", (c) => c.json({ branch: branchOf(ws.root), ahead: aheadOf(ws.root) }));
  app.get("/api/config", (c) => c.json({ root: ws.root, vscode: vscodePrefix(), session: opts.session ?? "", repo: basename(ws.root), branch: branchOf(ws.root) }));
  app.get("/api/help", (c) => c.json({ text: helpText(opts.helpPath, skillPath), abs: opts.helpPath }));
  app.get("/api/sessions", (c) =>
    c.json(findSessions(ws).map((name) => ({ name, plan: planStats(join(ws.sessions, name)) }))),
  );
  app.get("/api/session", (c) => c.json(sessionSummary(ws, need(c.req.query(), "s"))));
  // New in the TypeScript port: the parsed plan, for the Overview and Plan pages.
  app.get("/api/plan", (c) => c.json(planModels(ws.sessionDir(need(c.req.query(), "s")))));
  // Requirements.md ids no step covers, and steps citing ids that do not exist (same as `session-ui check`).
  // The workflow strip: step and stage from the session files, required_now from workflow_next.py.
  app.get("/api/workflow", (c) => c.json(workflowFor(ws.sessionDir(need(c.req.query(), "s")))));
  app.get("/api/coverage", (c) => c.json(coverageFor(ws.sessionDir(need(c.req.query(), "s")))));
  // Implementation.md and ImplementationDone.md (or the old Design.md pair), parsed for the Design view.
  app.get("/api/design", (c) => c.json(designFor(ws.sessionDir(need(c.req.query(), "s")))));
  // The feature-design topics under design/ (owned by session-plan), for the Design view.
  app.get("/api/design-topics", (c) => c.json({ topics: designTopics(ws.sessionDir(need(c.req.query(), "s"))) }));
  // Requirements.md parsed, with the steps covering each criterion, for the Requirements view.
  app.get("/api/requirements", (c) => c.json(requirementsFor(ws.sessionDir(need(c.req.query(), "s")))));
  // Search across every session: steps, requirements, design entries, journal lines, file names and text.
  app.get("/api/search", (c) => {
    const q = c.req.query();
    const text = (q.q ?? "").slice(0, 200);
    const hits = index.search(text, { session: q.s });
    return c.json({ q: text, hits, skipped: index.skipped() });
  });
  // The /session-flow checks for one session (?session=name) or every session (?session=all).
  app.get("/api/alignment", (c) => {
    const name = need(c.req.query(), "session");
    const names = name === "all" ? findSessions(ws) : [name];
    return c.json({ sessions: names.map((n) => alignmentFor(n, ws.sessionDir(n))), lastPairedStep: pairedStepIn(ws) });
  });
  // Phase review: the commits named in a phase's step outcome lines, cut into batches (git, read-only).
  const phaseOf = (v: string | undefined) => {
    if (v === undefined || v === "") return undefined;
    if (!/^\d{1,4}$/.test(v)) throw new BadRequest("bad phase");
    return Number(v);
  };
  app.get("/api/phase-commits", (c) => c.json(phaseCommits(ws, need(c.req.query(), "s"), phaseOf(c.req.query().phase))));
  // A step's agent notes, placed on the code at the step's last commit (design/notes.md); with none yet,
  // an empty set that still carries the working tree's changed files.
  app.get("/api/notes", (c) => {
    const q = c.req.query();
    return c.json(placedNotes(ws, need(q, "s"), need(q, "step")));
  });
  // Every card of the session, across steps (design/cards.md); the File page and Now pick theirs.
  app.get("/api/cards", (c) => c.json(sessionCards(ws, need(c.req.query(), "s"))));
  // One file of a step's repo, for the read-only peek on Now's card trail.
  app.get("/api/source", (c) => {
    const q = c.req.query();
    return c.json({ text: sourceText(ws, need(q, "s"), need(q, "step"), need(q, "p"), q.at === "commit" ? "commit" : "tree") });
  });
  // Paths named in a session file: in the session folder, in a repo of the workspace, or nowhere.
  app.get("/api/find", (c) => c.json(findPaths(ws, need(c.req.query(), "s"), c.req.queries("p") ?? [])));
  app.get("/api/file", (c) => {
    const q = c.req.query();
    const p = ws.sessionFile(need(q, "s"), need(q, "p"));
    if (!isFile(p)) throw new BadRequest("no such file");
    return c.json({ text: read(p), mtime: mtimeOf(p), abs: p });
  });
  app.get("/api/mtime", (c) => {
    const q = c.req.query();
    // turn.json is runtime state outside the session folder; the Turn pane watches it by this name.
    const p = need(q, "p");
    return c.json({ mtime: mtimeOf(p === "turn.json" ? turnPath(ws, need(q, "s")) : ws.sessionFile(need(q, "s"), p)) });
  });
  // <session>/turn.json from `agent-turn` (the agent's plan, wrap-up and Next options), or null.
  // The step in focus's checklist (its Code items, ticked from git and the last wrap); null with none.
  app.get("/api/checklist", (c) => c.json(checklistFor(ws, need(c.req.query(), "s"))));
  app.get("/api/turn", (c) => c.json(turnFor(turnPath(ws, need(c.req.query(), "s")))));
  app.get("/raw", (c) => {
    const q = c.req.query();
    const rel = need(q, "p");
    if (!["lenses", "learnings"].includes(rel.split("/")[0])) throw new BadRequest("raw view is for lenses/ and learnings/ only");
    const p = ws.sessionFile(need(q, "s"), rel);
    if (!isFile(p)) throw new BadRequest("no such file");
    const type = RAW_TYPES[extname(p).toLowerCase()] ?? "text/plain; charset=utf-8";
    // Lens and learnings pages run sandboxed: scripts work, but with an opaque origin, not the API's.
    return c.body(readFileSync(p), 200, { "content-type": type, "content-security-policy": "sandbox allow-scripts" });
  });
  // Open [DECIDE]/[YOU] markers of a draft, for the answer boxes (same rules as the writer uses).
  app.get("/api/markers", (c) => {
    const q = c.req.query();
    const p = ws.sessionFile(need(q, "s"), need(q, "p"));
    return c.json({ markers: markerLines(read(p)).map((m) => ({ line: m.k + 1, text: m.line, answered: m.answered })) });
  });

  // Writes. A JSON content type is required: a cross-site page cannot send one without a CORS
  // preflight, which this server never answers, so other sites cannot drive these routes.
  const body = async (c: Context): Promise<Record<string, unknown>> => {
    if (!(c.req.header("content-type") ?? "").startsWith("application/json")) throw new BadRequest("send JSON (content-type: application/json)");
    try {
      const j = await c.req.json();
      if (j && typeof j === "object" && !Array.isArray(j)) return j as Record<string, unknown>;
    } catch {
      /* fall through */
    }
    throw new BadRequest("bad JSON body");
  };
  // ~/.session-workflow/settings.json (design/state.md "Settings"): one file per person, not per repo.
  app.get("/api/settings", (c) => c.json(settingsView()));
  app.put("/api/settings", async (c) => c.json(saveSettings(await c.req.json().catch(() => undefined))));
  // Settings > Storage: runtime state under <sessions>/.state/; clearing archives first (design/state.md).
  app.get("/api/storage", (c) => c.json(storageList(ws)));
  app.post("/api/storage/archive", async (c) => c.json({ archived: archiveItems(ws, (await body(c)).paths) }));
  app.post("/api/storage/restore", async (c) => c.json({ restored: restoreItems(ws, (await body(c)).paths) }));
  app.post("/api/storage/clean", (c) => c.json(prune(ws)));
  app.post("/api/marker", async (c) => {
    const b = await body(c);
    const line = Number(b.line);
    if (!Number.isInteger(line)) throw new BadRequest("bad line");
    if (typeof b.orig !== "string") throw new BadRequest("missing orig");
    answerMarker(ws, need(b, "s"), need(b, "p"), line, b.orig, need(b, "answer"));
    return c.json({ ok: true });
  });
  app.post("/api/trash", async (c) => {
    const b = await body(c);
    return c.json({ moved_to: trashFile(ws, need(b, "s"), need(b, "p")) });
  });
  app.post("/api/archive-drafts", async (c) => {
    const b = await body(c);
    return c.json(archiveOldDrafts(ws, need(b, "s")));
  });
  app.post("/api/comment", async (c) => {
    const b = await body(c);
    return c.json(addComment(ws, need(b, "s"), need(b, "p"), Number(b.line), b.mtime as number, need(b, "comment")));
  });
  // The dashboard editor's save; rules in writes.ts saveFile.
  app.post("/api/save", async (c) => {
    const b = await body(c);
    return c.json(saveFile(ws, need(b, "s"), need(b, "p"), b.text, b.mtime));
  });
  app.post("/api/pending-review", async (c) => {
    const b = await body(c);
    return c.json(writePendingReview(ws, need(b, "s"), b.items));
  });
  // The page polls this and reloads itself after a rebuild (Shell.tsx useReloadOnNewBuild).
  app.get("/api/build", (c) => c.json({ id: buildId(opts.web ?? null) }));
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));
  return app;
}
