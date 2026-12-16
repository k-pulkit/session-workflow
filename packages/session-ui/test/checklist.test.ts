import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pathMatches, stepStartOf, testsPassed } from "../src/shared/checklist.js";
import { makeRoot } from "./helpers.js";

describe("checklist rules (same as the agent-turn mod)", () => {
  it("pathMatches: equal, from another root, folders; a bare name stays at the top", () => {
    expect(pathMatches("src/a.ts", "src/a.ts")).toBe(true);
    expect(pathMatches("./src/a.ts", "src/a.ts")).toBe(true);
    expect(pathMatches("pkg/src/a.ts", "src/a.ts")).toBe(true);
    expect(pathMatches("src/", "src/deep/b.ts")).toBe(true);
    expect(pathMatches("web/package.json", "package.json")).toBe(false);
    expect(pathMatches("src/a.ts", "src/b.ts")).toBe(false);
  });
  it("stepStartOf: one minute after the newest code, spike or plan line", () => {
    const j = "- [2026-12-11 10:00] code: a\n- [2026-12-11 11:30] decision: b\n- [2026-12-11 11:00] plan: c\n";
    expect(stepStartOf(j)).toBe(new Date(2026, 11, 11, 11, 1).getTime());
    expect(stepStartOf("- [2026-12-11 10:00] note: x\n")).toBeUndefined();
  });
  it("testsPassed reads a wrap's tests text", () => {
    expect(testsPassed("session-ui 302 pass")).toBe(true);
    expect(testsPassed("Python 160, plugin 180 pass, 0 failed")).toBe(true);
    expect(testsPassed("4 fail (pair stubs), 3 pass")).toBe(false);
    expect(testsPassed(null)).toBe(false);
  });
});

describe("/api/checklist", () => {
  it("ticks the Code items changed in the working tree; null with no Code items", async () => {
    const { root, sess, req } = makeRoot();
    const g = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    g("init", "-q");
    writeFileSync(join(root, "a.py"), "x\n");
    writeFileSync(join(root, "b.py"), "y\n");
    g("add", "a.py", "b.py");
    g("commit", "-q", "-m", "a");
    writeFileSync(join(sess, "Plan.md"), "# Plan — demo\n\n## Phase 1 — X\n\n- [~] Step 1 [build]: x\n");
    expect(await (await req("/api/checklist?s=demo")).json()).toBeNull();
    writeFileSync(join(sess, "Implementation.md"), "# Implementation (in progress) — demo\n\n## Phase 1 / Step 1 [build] — x\nStatus: BUILD\n\n### Code\n- `a.py` `main()` (agent): x.\n- `b.py` `other()` (agent): y.\n");
    writeFileSync(join(root, "a.py"), "changed\n");
    // The step started after the commit above (a code line this minute), so only the working tree counts.
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    writeFileSync(join(sess, "Journal.md"), `# Journal — demo\n\n- [${stamp}] code: previous step closed.\n`);
    const j = await (await req("/api/checklist?s=demo")).json();
    expect(j.step).toBe("P1/S1");
    expect(j.items.map((i: { path?: string; done: boolean }) => [i.path, i.done])).toEqual([["a.py", true], ["b.py", false]]);
  }, 20_000);
  it("in a multi-repo workspace, reads the step's Repo: repo, not the session folder", async () => {
    const { root, sess, req } = makeRoot();
    const repo = join(root, "team", "svc");
    mkdirSync(repo, { recursive: true });
    const g = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    g("init", "-q");
    writeFileSync(join(repo, "a.py"), "x\n");
    g("add", "a.py");
    g("commit", "-q", "-m", "a");
    writeFileSync(join(sess, "Plan.md"), "# Plan — demo\n\n## Phase 1 — X\n\n- [~] Step 1 [build]: x\n");
    writeFileSync(join(sess, "Implementation.md"), "# Implementation (in progress) — demo\n\n## Phase 1 / Step 1 [build] — x\nRepo: `team/svc` (branch main)\nStatus: BUILD\n\n### Code\n- `a.py` `main()` (agent): x.\n- `team/svc/b.py` (agent): y.\n");
    writeFileSync(join(repo, "a.py"), "changed\n");
    writeFileSync(join(repo, "b.py"), "new\n");
    const j = await (await req("/api/checklist?s=demo")).json();
    expect(j.items.map((i: { path?: string; done: boolean }) => [i.path, i.done])).toEqual([["a.py", true], ["b.py", true]]);
    expect(j.repoRoot).toBe(repo);
  }, 20_000);
});
