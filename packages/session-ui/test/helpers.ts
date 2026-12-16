import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createApp } from "../src/server/app.js";

/** A temp workspace with one synthetic session ("demo") and an outside file to try to escape to. */
export function makeRoot(files: Record<string, string> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sui-test-"))); // macOS: /var is a link to /private/var
  // Settings go to the temp folder, never the real ~/.session-workflow.
  process.env.SESSION_WORKFLOW_HOME = join(root, ".session-workflow");
  const sess = join(root, ".claude", "sessions", "demo");
  const base: Record<string, string> = {
    "Plan.md": "# Plan — demo\n\n## Phase 1 — Start\n\n- [x] Step 1 [quick]: set up\n- [ ] Step 2 [build+hole]: parse things — why hole: logic\n",
    "Implementation.md": "# Implementation (in progress) — demo\n\n_Empty_\n",
    "Journal.md": "# Journal\n\n- [2026-01-01 10:00] plan: approved\n- [2026-01-02 10:00] code: step 1 done\n",
    ...files,
  };
  // A test that passes the old Design.md / DesignDone.md proves the fallback: no new-name scaffold then.
  if (("Design.md" in files || "DesignDone.md" in files) && !("Implementation.md" in files)) delete base["Implementation.md"];
  for (const [rel, text] of Object.entries(base)) {
    const p = join(sess, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  writeFileSync(join(root, "secret.txt"), "outside");
  const help = join(root, "help.md");
  writeFileSync(help, "# Help\n");
  const app = createApp({ root, helpPath: help, skillPath: join(root, "no-skill.md") });
  const req = (path: string, body?: unknown) =>
    app.request(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { root, sess, app, req };
}
