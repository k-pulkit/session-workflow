// Shared by shots.mjs and links.mjs: a Chromium to drive and the built dashboard on a free port.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = fileURLToPath(new URL(".", import.meta.url));

/** $CHROME, else the newest Chromium that Playwright installed (Linux or macOS). */
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const base of [join(homedir(), ".cache/ms-playwright"), join(homedir(), "Library/Caches/ms-playwright")]) {
    for (const d of existsSync(base) ? readdirSync(base).filter((x) => /^chromium(_headless_shell)?-\d+$/.test(x)).sort().reverse() : []) {
      for (const p of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-linux/headless_shell", "chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-mac/headless_shell"]) {
        if (existsSync(join(base, d, p))) return join(base, d, p);
      }
    }
  }
  throw new Error("no Chromium found; set CHROME");
}

export const launch = () => chromium.launch({ executablePath: findChrome() });

/** Starts the built dashboard on `root`; `stop` ends it. */
export async function serve(root) {
  const port = 8790 + Math.floor(Math.random() * 900);
  const server = spawn(process.execPath, [join(here, "dist/cli.js"), "--root", root, "--port", String(port), "--no-open"], { stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${base}/api/config`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, stop: () => server.kill() };
}
