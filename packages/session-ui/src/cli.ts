import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { runCheck } from "./check.js";
import { createApp } from "./server/app.js";
import { Workspace, findRoot } from "./server/paths.js";
import { findSessions } from "./server/session.js";
import { webHandler } from "./server/web.js";
import { readSettings } from "./server/settings.js";
import { prune } from "./server/storage.js";
import { parseArgs } from "./args.js";
import { writeDashFile } from "./server/dashfile.js";

const here = dirname(fileURLToPath(import.meta.url));

/** First existing path among candidates: dist/ layout when installed, source layout under tsx. */
function pick(cands: string[]): string | null {
  return cands.find((p) => existsSync(p)) ?? null;
}

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {
    /* no browser; the URL is printed */
  }
}

if (process.argv[2] === "check") {
  const r = runCheck(process.argv.slice(3));
  (r.err ? console.error : console.log)(r.out);
  process.exit(r.code);
}

const opts = parseArgs(process.argv.slice(2), readSettings()["dashboard.port"]);
if (opts.demo) {
  // demo.mjs ships beside dist/ (and beside src/ under tsx); it writes two made-up sessions to a new temp folder.
  const demo = pick([join(here, "..", "demo.mjs"), join(here, "demo.mjs")]);
  if (!demo) {
    console.error("demo.mjs not found in this install");
    process.exit(1);
  }
  const { makeDemo } = (await import(pathToFileURL(demo).href)) as { makeDemo: () => string };
  opts.root = makeDemo();
  opts.session ||= "landing-pipeline";
}
if (!opts.root) opts.root = findRoot(process.cwd());
const ws = new Workspace(opts.root);
if (!ws.hasSessions()) {
  console.error(`no .claude/sessions under ${ws.root}`);
  process.exit(1);
}
if (opts.session) {
  const all = findSessions(ws);
  if (!all.includes(opts.session)) {
    console.error(`unknown session: ${opts.session} (have: ${all.join(", ")})`);
    process.exit(1);
  }
}

const helpPath = pick([join(here, "..", "help.md"), join(here, "..", "..", "help.md")]) ?? join(here, "..", "help.md");
const web = pick([join(here, "web"), join(here, "..", "dist", "web")].filter((d) => existsSync(join(d, "index.html"))));
const app = createApp({ root: ws.root, session: opts.session, helpPath, host: opts.host, web });
app.get("*", webHandler(web));

const server = serve({ fetch: app.fetch, port: opts.port, hostname: opts.host }, (info) => {
  const host = opts.host === "0.0.0.0" ? "localhost" : opts.host;
  const path = opts.session ? `/s/${encodeURIComponent(opts.session)}` : "/";
  const url = `http://${host}:${info.port}${path}`;
  console.log(`session-ui: ${url}  (root ${ws.root}, default session ${opts.session || "first"})`);
  // "localhost" for a loopback address: Claude Code makes a link only of https: or http://localhost.
  const linkHost = ["127.0.0.1", "::1", "localhost"].includes(host) ? "localhost" : host.includes(":") ? `[${host}]` : host;
  // Start-up cleanup (design/state.md): archive what is stale, remove only old archive entries.
  try {
    prune(ws);
  } catch {
    /* a cleanup failure never stops the dashboard */
  }
  const remove = writeDashFile(ws.sessions, `http://${linkHost}:${info.port}`);
  process.on("exit", remove);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => process.exit(0));
  if (opts.open && web) openBrowser(url);
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `port ${opts.port} is in use; try --port ${opts.port + 1}` : String(e));
  process.exit(1);
});
