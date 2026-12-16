import { existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeRoot } from "./helpers.js";

describe("storage and prune", () => {
  it("each rule archives or removes its own files, and never touches a session record", async () => {
    const { root, sess, req } = makeRoot({ "Plan.md": "# Plan — demo\n\n## Phase 1 — A\n\n- [x] Step 1 [quick]: a\n" });
    const state = join(root, ".claude", "sessions", ".state");
    const put = (rel: string, text: string, ageDays = 0) => {
      const p = join(state, rel);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text);
      const t = (Date.now() - ageDays * 86_400_000) / 1000;
      utimesSync(p, t, t);
    };
    put("demo/turn.json", "{}");
    put("demo/read.json", '["a"]', 40); // all steps done, untouched for 40 days: archived
    put("gone/turn.json", "{}", 1); // no session folder, a day old: archived
    put(".dashboard.json", '{"url":"x","pid":999999999}'); // dead pid: archived
    put("archive/2000-01-01/old/turn.json", "{}"); // past state.archiveDays: removed
    put("demo/.turn-x.tmp", "", 1); // crash leftover: removed

    const before = readFileSync(join(sess, "Plan.md"), "utf8");
    const r = await (await req("/api/storage/clean", {})).json();
    expect(r.archived.sort()).toEqual([".dashboard.json", "demo/read.json", "gone/turn.json"]);
    expect(r.removed.sort()).toEqual(["archive/2000-01-01/old/turn.json", "demo/.turn-x.tmp"]);
    expect(existsSync(join(state, "demo", "turn.json"))).toBe(true);
    expect(readFileSync(join(sess, "Plan.md"), "utf8")).toBe(before);

    const list = await (await req("/api/storage")).json();
    const day = new Date().toISOString().slice(0, 10);
    expect(list.items.map((i: { path: string }) => i.path)).toContain(`archive/${day}/demo/read.json`);

    // Archive by hand, then restore; restore is refused when the place is taken again.
    expect((await req("/api/storage/archive", { paths: ["demo/turn.json"] })).status).toBe(200);
    expect((await req("/api/storage/restore", { paths: [`archive/${day}/demo/turn.json`] })).status).toBe(200);
    expect(existsSync(join(state, "demo", "turn.json"))).toBe(true);
    put(`archive/${day}/demo/turn.json`, "{}");
    expect((await req("/api/storage/restore", { paths: [`archive/${day}/demo/turn.json`] })).status).toBe(400);
    // A symlinked folder inside .state/ cannot lead out.
    const outside = join(root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.md"), "mine");
    symlinkSync(outside, join(state, "evil"));
    expect((await req("/api/storage/archive", { paths: ["evil/keep.md"] })).status).toBe(400);
    expect(readFileSync(join(outside, "keep.md"), "utf8")).toBe("mine");
    // Paths outside .state/ or into the archive are refused.
    expect((await req("/api/storage/archive", { paths: ["../demo/Plan.md"] })).status).toBe(400);
    expect((await req("/api/storage/archive", { paths: [`archive/${day}/demo/turn.json`] })).status).toBe(400);
  });
});
