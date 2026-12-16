import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeRoot } from "./helpers.js";

it("/api/find: session files, design topics by their short name, code in the workspace and in the step's repo; nothing outside", async () => {
  const { root, sess, req } = makeRoot();
  mkdirSync(join(sess, "design"), { recursive: true });
  writeFileSync(join(sess, "design", "load.md"), "# Load\n");
  writeFileSync(join(sess, "Implementation.md"), "# I\n\n## Phase 1 / Step 1 [build] — x\nRepo: api\n");
  mkdirSync(join(root, "api", "src"), { recursive: true });
  writeFileSync(join(root, "api", "src", "a.ts"), "1\n");
  writeFileSync(join(root, "top.py"), "1\n");
  writeFileSync(join(tmpdir(), "session-ui-outside.py"), "1\n");
  symlinkSync(join(tmpdir(), "session-ui-outside.py"), join(root, `link.py`));
  const ask = ["Plan.md", "load.md", "design/load.md", "src/a.ts", "api/src/a.ts", "top.py", "nope.py", "../../../top.py", "link.py", "/etc/hosts"];
  const r = await (await req(`/api/find?s=demo&${ask.map((p) => `p=${encodeURIComponent(p)}`).join("&")}`)).json();
  const real = (x: { abs?: string } | null) => (x?.abs ? { ...x, abs: realpathSync(x.abs) } : x);
  const repo = (...p: string[]) => ({ in: "repo", abs: realpathSync(join(root, ...p)) });
  expect(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, real(v as { abs?: string } | null)]))).toEqual({
    "Plan.md": { in: "session", path: "Plan.md" },
    "load.md": { in: "session", path: "design/load.md" },
    "design/load.md": { in: "session", path: "design/load.md" },
    "src/a.ts": repo("api", "src", "a.ts"),
    "api/src/a.ts": repo("api", "src", "a.ts"),
    "top.py": repo("top.py"),
    "nope.py": null, "../../../top.py": null, "link.py": null, "/etc/hosts": null,
  });
});
