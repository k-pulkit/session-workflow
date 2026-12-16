import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cutBatches, type Commit, type StepCommits } from "../src/shared/batches.js";
import { makeRoot } from "./helpers.js";

const commitWith = (hash: string, n: number): Commit => ({
  hash, subject: `commit ${hash}`, body: "", files: Array.from({ length: n }, (_, i) => ({ path: `f${i}.ts`, add: 1, del: 0 })),
});
const step = (s: string, commits: Commit[]): StepCommits => ({ phase: 1, step: s, title: `step ${s}`, commits });

describe("batch cutter", () => {
  it("gives one batch per commit, never cut by file count", () => {
    const b = cutBatches([step("1", [commitWith("a1b2c3d", 12), commitWith("b2c3d4e", 2)])]);
    expect(b.map((x) => [x.id, x.files.length])).toEqual([["a1b2c3d:1", 12], ["b2c3d4e:1", 2]]);
  });

  it("gives no batch for a step with no hash", () => {
    const b = cutBatches([step("1", []), step("2", [commitWith("c3d4e5f", 1)])]);
    expect(b).toHaveLength(1);
    expect(b[0].step).toBe("2");
  });
});

describe("/api/phase-commits", () => {
  it("finds the step's commit in git, gives it one batch, and lists a step with no hash", async () => {
    const { root, sess, req } = makeRoot();
    const g = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
    g("init", "-q");
    mkdirSync(join(root, "src"));
    for (let i = 0; i < 7; i++) writeFileSync(join(root, "src", `f${i}.ts`), `export const x = ${i};\n`);
    g("add", "src");
    g("commit", "-q", "-m", "add seven files");
    // An all-digit short hash in an outcome is read as a number, not a commit (by design), so about one run in
    // 27 failed here; amend until the short hash has a letter.
    for (let i = 0; /^\d+$/.test(g("rev-parse", "--short=7", "HEAD")) && i < 50; i++) g("commit", "-q", "--amend", "-m", `add seven files ${i}`);
    const hash = g("rev-parse", "HEAD");
    writeFileSync(join(sess, "Plan.md"), `# Plan — demo\n\n## Phase 1 — Start\n\n- [x] Step 1 [quick]: set up. Outcome 2026-01-02: commit ${hash.slice(0, 7)}.\n- [x] Step 2 [quick]: tidy. Outcome 2026-01-03: done.\n`);

    const res = await req("/api/phase-commits?s=demo&phase=1");
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.phase).toBe(1);
    expect(j.steps[0].commits.map((c: Commit) => c.hash)).toEqual([hash]);
    expect(j.steps[1].commits).toEqual([]);
    expect(j.batches.map((b: { files: unknown[] }) => b.files.length)).toEqual([7]);

    expect((await req("/api/phase-commits?s=demo&phase=x")).status).toBe(400);
  });
});

describe("staged batch", () => {
  it("shows the focus step's staged files first, and nothing else", async () => {
    const { root, sess, req } = makeRoot();
    const g = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
    g("init", "-q");
    writeFileSync(join(root, "a.ts"), "export const a = 1;\n");
    writeFileSync(join(root, "b.ts"), "export const b = 1;\n");
    g("add", "a.ts", "b.ts");
    g("commit", "-q", "-m", "first");
    writeFileSync(join(sess, "Plan.md"), "# Plan — demo\n\n## Phase 1 — Start\n\n- [~] Step 1 [build]: change a.\n");

    // Nothing staged: no staged batch.
    let j = await (await req("/api/phase-commits?s=demo&phase=1")).json();
    expect(j.batches).toEqual([]);

    writeFileSync(join(root, "a.ts"), "export const a = 2;\n");
    writeFileSync(join(root, "b.ts"), "export const b = 2;\n"); // changed but not staged
    g("add", "a.ts");
    j = await (await req("/api/phase-commits?s=demo&phase=1")).json();
    expect(j.batches.map((b: { id: string; hash: string; step: string; files: { path: string }[] }) => [b.id, b.hash, b.step, b.files.map((f) => f.path)])).toEqual([["staged", "staged", "1", ["a.ts"]]]);

  });
});
