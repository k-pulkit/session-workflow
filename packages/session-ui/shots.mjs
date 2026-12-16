// Screenshots of the dashboard against the synthetic demo workspace (demo.mjs), light and dark.
// Needs `npm run build` first and a Chromium (browser.mjs). Usage: node shots.mjs [outDir] [--only name,name]
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { demoTurn, makeDemo } from "./demo.mjs";
import { launch, serve } from "./browser.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const out = resolve(args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--only") ?? join(here, "docs"));
mkdirSync(out, { recursive: true });

const root = makeDemo();
const { base, stop } = await serve(root);
const S = "/s/landing-pipeline";
const openPane = (tab) => async (p) => {
  await p.locator("[data-pane-toggle]").click();
  await p.locator("[data-session-pane] [role=tab]").nth(tab === "cards" ? 1 : 0).click();
  await p.waitForTimeout(600);
};
const closePane = (p) => p.locator("[data-pane-toggle]").click();
const SHOTS = [
  { name: "now", path: `${S}/now` },
  { name: "working", path: `${S}/now`, before: () => demoTurn(root, false), height: 420 },
  { name: "plan", path: `${S}/plan` },
  { name: "design", path: `${S}/design?topic=design/extract.md` },
  { name: "implementation", path: `${S}/implementation` },
  { name: "requirements", path: `${S}/requirements` },
  { name: "cards", path: `${S}/now?step=P2/S2&card=P2-S2%23n5`, after: (p) => p.evaluate(() => document.querySelector("[data-step-doc]")?.scrollIntoView({ block: "start" })) },
  { name: "pane", path: `${S}/implementation`, after: openPane("turn"), done: closePane },
  { name: "pane-cards", path: `${S}/implementation`, after: openPane("cards"), done: closePane },
  { name: "turn", path: `${S}/turn` },
  { name: "cards-page", path: `${S}/cards?card=P2-S2%23n5` },
  { name: "journal", path: `${S}/journal` },
  { name: "alignment", path: "/alignment" },
  { name: "palette", path: `${S}/plan`, after: async (p) => { await p.keyboard.press("Control+k"); await p.keyboard.type("guard"); await p.waitForTimeout(600); } },
  // Not saved by default (pass --only): pages to eyeball while polishing.
  { name: "sessions", path: "/", extra: true },
  { name: "file", path: `${S}/file`, extra: true },
  { name: "help", path: "/help", extra: true },
  { name: "narrow", path: `${S}/now`, extra: true, width: 700 },
  { name: "session", path: `${S}/overview`, extra: true },
];

const browser = await launch();
try {
  for (const theme of ["light", "dark"]) {
    // More pixels than the page, so the text stays sharp in a README.
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1.5, colorScheme: theme });
    await ctx.addInitScript(() => sessionStorage.setItem("session-ui.home", "1")); // "/" stays the list
    // The theme is a saved setting: answer with this one, and write none.
    await ctx.route("**/api/settings", async (r) => {
      if (r.request().method() !== "GET") return r.abort();
      const q = await r.fetch();
      await r.fulfill({ response: q, body: (await q.text()).replace(/"ui.theme":\s*"\w+"/, `"ui.theme":"${theme}"`) });
    });
    await ctx.addInitScript((t) => localStorage.setItem("session-ui.theme", t), theme);
    const page = await ctx.newPage();
    for (const s of SHOTS) {
      if (only ? !only.includes(s.name) : s.extra) continue;
      await page.setViewportSize({ width: s.width ?? 1360, height: s.height ?? 900 });
      s.before?.();
      await page.goto(base + s.path, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      if (s.after) await s.after(page);
      await page.screenshot({ path: join(out, `${s.name}-${theme}.png`) });
      await s.done?.(page);
      if (s.before) demoTurn(root);
      console.log(join(out, `${s.name}-${theme}.png`));
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  stop();
}
