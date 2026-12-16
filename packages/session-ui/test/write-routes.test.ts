import { existsSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openMarkers } from "../src/server/writes.js";
import { today } from "../src/server/writes.js";
import { makeRoot } from "./helpers.js";

const DRAFT = [
  "Status: DRAFT — in review. Markers: [DECIDE] [YOU] (legend, not real)",
  "",
  "## Choices",
  "",
  "- [DECIDE] cache or not? Pick: cache.",
  "- [YOU] name the hole.",
  "  A:",
  "",
  "Plain para [DECIDE] with `[YOU]` in code.",
  "A: already answered",
  "",
].join("\n");

describe("POST /api/marker", () => {
  it("inserts an A: line under a list marker, indented", async () => {
    const { req, sess } = makeRoot({ "drafts/x.draft.md": DRAFT });
    const r = await req("/api/marker", { s: "demo", p: "drafts/x.draft.md", line: 5, orig: "- [DECIDE] cache or not? Pick: cache.", answer: "  ok \n please " });
    expect(r.status).toBe(200);
    const lines = readFileSync(join(sess, "drafts/x.draft.md"), "utf8").split("\n");
    expect(lines[5]).toBe("  A: ok please");
    expect(lines[6]).toBe("- [YOU] name the hole.");
  });

  it("fills an empty A: placeholder in place", async () => {
    const { req, sess } = makeRoot({ "drafts/x.draft.md": DRAFT });
    await req("/api/marker", { s: "demo", p: "drafts/x.draft.md", line: 6, orig: "- [YOU] name the hole.", answer: "parse()" });
    const lines = readFileSync(join(sess, "drafts/x.draft.md"), "utf8").split("\n");
    expect(lines[6]).toBe("  A: parse()");
    expect(lines).toHaveLength(DRAFT.split("\n").length);
  });

  it("refuses a stale line, an answered marker, non-drafts and owned files", async () => {
    const { req } = makeRoot({ "drafts/x.draft.md": DRAFT, "drafts/notes.md": DRAFT });
    const cases: [unknown, RegExp][] = [
      [{ s: "demo", p: "drafts/x.draft.md", line: 5, orig: "- [DECIDE] changed text", answer: "a" }, /changed since/],
      [{ s: "demo", p: "drafts/x.draft.md", line: 99, orig: "x", answer: "a" }, /changed since/],
      [{ s: "demo", p: "drafts/x.draft.md", line: 9, orig: "Plain para [DECIDE] with `[YOU]` in code.", answer: "a" }, /already has an answer/],
      [{ s: "demo", p: "drafts/notes.md", line: 5, orig: "- [DECIDE] cache or not? Pick: cache.", answer: "a" }, /drafts\/\*\.draft\.md/],
      [{ s: "demo", p: "Plan.md", line: 1, orig: "# Plan — demo", answer: "a" }, /drafts/],
      [{ s: "demo", p: "drafts/../../../secret.draft.md", line: 1, orig: "x", answer: "a" }, /outside session/],
    ];
    for (const [b, re] of cases) {
      const r = await req("/api/marker", b);
      expect(r.status, JSON.stringify(b)).toBe(400);
      expect((await r.json()).error).toMatch(re);
    }
  });

  it("requires a JSON content type", async () => {
    const { app } = makeRoot({ "drafts/x.draft.md": DRAFT });
    const r = await app.request("/api/marker", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ s: "demo" }) });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/JSON/);
  });

  it("lists markers with their answered state", async () => {
    const { req } = makeRoot({ "drafts/x.draft.md": DRAFT });
    const j = await (await req("/api/markers?s=demo&p=drafts/x.draft.md")).json();
    expect(j.markers.map((m: { line: number; answered: boolean }) => [m.line, m.answered])).toEqual([[5, false], [6, false], [9, true]]);
    expect(openMarkers(DRAFT)).toBe(2);
  });
});

describe("POST /api/trash", () => {
  it("moves a draft to archive/<date>/deleted/ and logs it", async () => {
    const { req, sess } = makeRoot({ "drafts/old.draft.md": "x" });
    const r = await (await req("/api/trash", { s: "demo", p: "drafts/old.draft.md" })).json();
    expect(r.moved_to).toBe(`archive/${today()}/deleted/drafts/old.draft.md`);
    expect(existsSync(join(sess, "drafts/old.draft.md"))).toBe(false);
    expect(readFileSync(join(sess, r.moved_to), "utf8")).toBe("x");
    expect(readFileSync(join(sess, `archive/${today()}/MANIFEST.md`), "utf8")).toContain("drafts/old.draft.md ->");
  });

  it("never overwrites an earlier soft delete", async () => {
    const { req, sess } = makeRoot({ "notes.md": "one" });
    await req("/api/trash", { s: "demo", p: "notes.md" });
    writeFileSync(join(sess, "notes.md"), "two");
    const r = await (await req("/api/trash", { s: "demo", p: "notes.md" })).json();
    expect(r.moved_to).toBe(`archive/${today()}/deleted/notes-1.md`);
  });

  it("refuses owned files, deep paths, escapes and symlinks", async () => {
    const { req, sess, root } = makeRoot({ "learnings/a.md": "x", "reference.md": "r", "drafts/sub/x.md": "x" });
    symlinkSync(join(root, "secret.txt"), join(sess, "out.md"));
    symlinkSync(join(sess, "reference.md"), join(sess, "alias.md"));
    for (const p of ["Plan.md", "Journal.md", "Design.md", "reference.md", "alias.md", "learnings/a.md", "drafts/sub/x.md", "../../../secret.txt", "/etc/hosts", "out.md", "missing.md"]) {
      const r = await req("/api/trash", { s: "demo", p });
      expect(r.status, p).toBe(400);
    }
    expect(existsSync(join(sess, "Plan.md"))).toBe(true);
    expect(existsSync(join(root, "secret.txt"))).toBe(true);
    expect(existsSync(join(sess, "reference.md"))).toBe(true);
  });
});

describe("POST /api/archive-drafts", () => {
  it("keeps the 10 newest and drafts with open markers", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 13; i++) files[`drafts/d${i}.md`] = i === 1 ? "## A\n- [DECIDE] x?\n" : "done";
    files["drafts/.pending-review.md"] = "p";
    const { req, sess } = makeRoot(files);
    for (let i = 0; i < 13; i++) utimesSync(join(sess, `drafts/d${i}.md`), 1e9 + i, 1e9 + i);
    const r = await (await req("/api/archive-drafts", { s: "demo" })).json();
    expect(r.moved.map((m: string) => m.split(" ->")[0]).sort()).toEqual(["drafts/d0.md", "drafts/d2.md"]);
    expect(r.skipped).toEqual(["drafts/d1.md (open markers)"]);
    expect(readdirSync(join(sess, `archive/${today()}/drafts`)).sort()).toEqual(["d0.md", "d2.md"]);
    expect(existsSync(join(sess, "drafts/.pending-review.md"))).toBe(true);
    expect(readFileSync(join(sess, `archive/${today()}/MANIFEST.md`), "utf8")).toContain("kept the 10 newest");
  });

  it("does nothing without a drafts folder", async () => {
    const { req } = makeRoot();
    expect(await (await req("/api/archive-drafts", { s: "demo" })).json()).toEqual({ moved: [], skipped: [] });
  });
});
