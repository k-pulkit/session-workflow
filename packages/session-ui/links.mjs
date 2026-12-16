// Opens the dashboard in a browser and checks that every link lands where it says: in-app links on a page that
// shows the target, plan `design:` links on the named section, cards on the line they were written for, VS Code
// links on a file that exists (and, for a card, on its line). Needs `npm run build` and a Chromium (see shots.mjs).
// Usage: node links.mjs [--root <dir>] [--session <name>] [--max <links per kind>]      (default: the demo)
import { existsSync, readFileSync, statSync } from "node:fs";
import { makeDemo } from "./demo.mjs";
import { launch, serve } from "./browser.mjs";

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const root = opt("--root") ?? makeDemo();
const max = Number(opt("--max") ?? 400);
const { base, stop } = await serve(root);
const browser = await launch();
const bad = [];
const count = {};
const ok = (kind, good, what) => { count[kind] = (count[kind] ?? 0) + 1; if (!good) { bad.push(`${kind}: ${what}`); console.log(`BAD  ${kind}: ${what}`); } };
const json = async (p) => (await fetch(base + p)).json();
const enc = encodeURIComponent;
const cut = (s) => (s ?? "").trim().slice(0, 120);

/** An editor link's file and line; undefined when there is no such file. */
function target(href) {
  const m = /^vscode:\/\/(?:file|vscode-remote\/[^/]+)(\/.*?)(?::(\d+))?$/.exec(href);
  const path = m && decodeURIComponent(m[1]);
  if (!path || !existsSync(path) || !statSync(path).isFile()) return undefined;
  return { path, line: Number(m[2] ?? 0), text: m[2] ? readFileSync(path, "utf8").split("\n")[Number(m[2]) - 1] : undefined };
}

try {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  let errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Reads only: the check must not change the user's settings or session files.
  await page.route("**/api/**", (r) => (r.request().method() === "GET" ? r.continue() : r.abort()));
  const open = async (path) => {
    errors = [];
    await page.goto("about:blank");
    await page.goto(base + path, { waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.querySelector("main .shimmer"), null, { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(250);
  };
  const names = opt("--session") ? [opt("--session")] : (await json("/api/sessions")).map((s) => s.name);
  for (const name of names) {
    const s = `/s/${enc(name)}`;
    const inApp = new Map();
    for (const p of ["now", "plan", "plan?done=1", "design", "implementation", "implementation?done=1", "requirements", "turn", "cards", "journal", "alignment", "file", "overview"]) {
      await open(`${s}/${p}`);
      // Requirements is a page only when the file exists.
      if (errors.length) ok("page", false, `${name}/${p}: ${errors[0]}`);
      else ok("page", true);
      const found = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")));
      for (const h of found) {
        if (h.startsWith("/s/")) inApp.set(h, inApp.get(h) ?? `${name}/${p}`);
        else if (h.startsWith("vscode:")) ok("vscode file", !!target(h), `${name}/${p} → ${h}`);
      }
    }
    // Design topics link to each other too.
    for (const [href, from] of [...inApp].slice(0, max)) {
      await open(href);
      const u = new URL(base + href);
      const r = await page.evaluate(({ hash, file, line }) => {
        const main = document.querySelector("main");
        const seen = (el) => { if (!el) return false; const b = el.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; };
        return {
          missing: /Page not found|no such file/.test(main?.textContent ?? ""),
          hash: !hash || seen(document.getElementById(decodeURIComponent(hash.slice(1)))),
          line: !line || seen(document.querySelector(".flash")) || !!document.querySelector("[data-step-view]"),
          file: !file || !!document.querySelector("[data-step-view], [data-doc], iframe, pre, [data-doc-page]"),
        };
      }, { hash: u.hash, file: u.searchParams.get("p") ?? u.searchParams.get("file"), line: u.searchParams.get("line") });
      const kind = u.hash ? "design section" : u.searchParams.get("card") ? "card link" : u.searchParams.get("line") ? "line link" : "in-app link";
      ok(kind, !errors.length && !r.missing && r.hash && r.line && r.file, `${from} → ${href} ${errors[0] ?? JSON.stringify(r)}`);
    }
    // Every card: its highlighted line is the line it was written for, or it says that the line changed.
    const cards = await json(`/api/cards?s=${enc(name)}`);
    for (const c of cards.slice(0, max)) {
      const key = `${c.step.replace("/", "-")}#${c.id}`;
      if (c.in === "session") {
        const q = { "Plan.md": "plan?", "PlanDone.md": "plan?done=1&", "Implementation.md": "implementation?", "ImplementationDone.md": "implementation?done=1&", "Session.md": "overview?" }[c.file] ?? (c.file.startsWith("design/") ? `design?topic=${enc(c.file)}&` : `file?p=${enc(c.file)}&`);
        await open(`${s}/${q}card=${enc(key)}`);
        const r = await page.evaluate((k) => {
          const el = document.querySelector(`[data-card="${CSS.escape(k)}"]`);
          const b = el?.getBoundingClientRect();
          return { there: !!el, seen: !!b && b.bottom > 0 && b.top < innerHeight };
        }, key);
        ok("card in a document", r.there && r.seen, `${name} ${key} ${c.file}:${c.line} ${JSON.stringify(r)}`);
        continue;
      }
      await open(`${s}/now?step=${enc(c.step)}&card=${enc(key)}`);
      const r = await page.evaluate(() => ({
        hit: document.querySelector("[data-peek-hit] .peek-text, [data-peek-hit]")?.textContent ?? null,
        id: document.querySelector("[data-trail-card]")?.getAttribute("data-trail-card"),
        changed: (document.querySelector("[data-trail-card]")?.textContent ?? "").includes("line changed since"),
        vs: document.querySelector("[data-peek-vscode]")?.getAttribute("href") ?? null,
      }));
      ok("card on its trail", r.id === c.id, `${name} ${key}: shows ${r.id}`);
      if (r.changed || r.hit === null) { ok("card line", r.changed, `${name} ${key} ${c.file}:${c.line}: no line shown`); continue; }
      ok("card line", cut(r.hit.replace(/^\s*\d+/, "")) === c.anchor || cut(r.hit) === c.anchor, `${name} ${key} ${c.file}: shows ${JSON.stringify(cut(r.hit))}, written for ${JSON.stringify(c.anchor)}`);
      if (!r.vs) continue;
      const t = target(r.vs);
      ok("card in VS Code", !!t, `${name} ${key} → ${r.vs}`);
      // A line rewritten since the commit: the link opens the file and names no line.
      if (t?.line) ok("VS Code on the card's line", cut(t.text) === c.anchor, `${name} ${key} → ${r.vs}: ${JSON.stringify(cut(t.text))}`);
      else if (t) ok("VS Code, line rewritten since", true);
    }
  }
} finally {
  await browser.close();
  stop();
}
for (const [k, n] of Object.entries(count)) console.log(`${String(n).padStart(5)}  ${k}`);
console.log(bad.length ? `${bad.length} bad` : "every link lands");
process.exitCode = bad.length ? 1 : 0;
