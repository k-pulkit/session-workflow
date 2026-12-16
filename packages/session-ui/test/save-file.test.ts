import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canEdit } from "../src/shared/rules.js";
import { makeRoot } from "./helpers.js";

const mtime = (p: string) => statSync(p).mtimeMs / 1000;

async function save(req: ReturnType<typeof makeRoot>["req"], sess: string, p: string, text: string, m?: number) {
  return req("/api/save", { s: "demo", p, text, mtime: m ?? mtime(join(sess, p)) });
}

describe("canEdit", () => {
  it("allows session markdown, refuses the journal, archives, lenses and odd paths", () => {
    for (const ok of ["Plan.md", "Implementation.md", "Session.md", "design/load.md", "drafts/x.draft.md", "learnings/a.md"]) expect(canEdit(ok), ok).toBe(true);
    for (const no of ["Journal.md", "PlanDone.md", "ImplementationDone.md", "x/Journal.md", "lenses/a.md", "archive/2026/Plan.md", ".state/x.md", "../x.md", "drafts/.hidden.md", "notes/a.json", "a.html", ""]) expect(canEdit(no), no).toBe(false);
  });
});

describe("POST /api/save", () => {
  it("saves a draft without a journal line", async () => {
    const { sess, req } = makeRoot({ "drafts/a.draft.md": "old\n" });
    const r = await save(req, sess, "drafts/a.draft.md", "new text\n");
    expect(r.status).toBe(200);
    const b = (await r.json()) as { mtime: number; journaled: boolean };
    expect(b.journaled).toBe(false);
    expect(b.mtime).toBeCloseTo(mtime(join(sess, "drafts/a.draft.md")), 5);
    expect(readFileSync(join(sess, "drafts/a.draft.md"), "utf8")).toBe("new text\n");
    expect(readFileSync(join(sess, "Journal.md"), "utf8")).not.toContain("edited");
  });

  it("saves Plan.md and journals a user note", async () => {
    const { sess, req } = makeRoot();
    const r = await save(req, sess, "Plan.md", "# Plan — demo\n\nchanged\n");
    expect(r.status).toBe(200);
    expect(((await r.json()) as { journaled: boolean }).journaled).toBe(true);
    expect(readFileSync(join(sess, "Plan.md"), "utf8")).toContain("changed");
    expect(readFileSync(join(sess, "Journal.md"), "utf8")).toMatch(/\n- \[\d{4}-\d\d-\d\d \d\d:\d\d\] note: \(user\) edited Plan\.md in the dashboard\.\n$/);
  });

  it("refuses the journal, an archive, a lens, an escape and a symlink, writing nothing", async () => {
    const { root, sess, req } = makeRoot({ "PlanDone.md": "# done\n", "lenses/a.md": "lens\n", "drafts/b.md": "b\n" });
    symlinkSync(join(sess, "Plan.md"), join(sess, "drafts", "link.md"));
    for (const p of ["Journal.md", "PlanDone.md", "lenses/a.md", "../../../secret.txt", "drafts/link.md", "drafts/missing.md"]) {
      const r = await req("/api/save", { s: "demo", p, text: "x", mtime: 0 });
      expect(r.status, p).toBe(400);
    }
    expect(readFileSync(join(sess, "Journal.md"), "utf8")).not.toContain("edited");
    expect(readFileSync(join(sess, "Plan.md"), "utf8")).toContain("set up");
    expect(readFileSync(join(root, "secret.txt"), "utf8")).toBe("outside");
  });

  it("refuses a file that changed since it was opened and leaves it alone", async () => {
    const { sess, req } = makeRoot({ "drafts/c.md": "v1\n" });
    const opened = mtime(join(sess, "drafts/c.md"));
    writeFileSync(join(sess, "drafts/c.md"), "v2 from the agent\n");
    const t = new Date(Date.now() + 5000);
    (await import("node:fs")).utimesSync(join(sess, "drafts/c.md"), t, t);
    const r = await save(req, sess, "drafts/c.md", "mine\n", opened);
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("changed since you opened it");
    expect(readFileSync(join(sess, "drafts/c.md"), "utf8")).toBe("v2 from the agent\n");
  });

  it("refuses a missing or oversized text", async () => {
    const { sess, req } = makeRoot({ "drafts/d.md": "d\n" });
    mkdirSync(join(sess, "x"), { recursive: true });
    expect((await req("/api/save", { s: "demo", p: "drafts/d.md", mtime: mtime(join(sess, "drafts/d.md")) })).status).toBe(400);
    expect((await save(req, sess, "drafts/d.md", "a".repeat(2 * 1024 * 1024 + 1))).status).toBe(400);
  });
});

describe("review fixes: case and aliases", () => {
  it("a case variant of a protected or owned name is judged as the file it opens", async () => {
    const { sess, req } = makeRoot({ "ImplementationDone.md": "# done\n", "archive/x.md": "a\n", "drafts/design.md": "d\n" });
    const caseInsensitive = existsSync(join(sess, "journal.md"));
    for (const p of ["journal.md", "implementationdone.md", "ARCHIVE/x.md"]) {
      const r = await req("/api/save", { s: "demo", p, text: "HACK", mtime: caseInsensitive ? mtime(join(sess, p)) : 0 });
      expect(r.status, p).toBe(400);
      expect((await req("/api/comment", { s: "demo", p, line: 1, mtime: 0, comment: "x" })).status, p).toBe(400);
    }
    expect(readFileSync(join(sess, "Journal.md"), "utf8")).not.toContain("HACK");
    if (caseInsensitive) {
      const r = await save(req, sess, "plan.md", "# Plan\n");
      expect(((await r.json()) as { journaled: boolean }).journaled).toBe(true);
    }
    // drafts/design.md is a draft, not the owned Design.md.
    expect((await save(req, sess, "drafts/design.md", "e\n")).status).toBe(200);
  });

  it("saving through a symlinked folder into design/ still journals", async () => {
    const { sess, req } = makeRoot({ "design/a.md": "# A\n" });
    symlinkSync(join(sess, "design"), join(sess, "al"));
    const r = await save(req, sess, "al/a.md", "# A\n\nnew\n");
    expect(r.status).toBe(200);
    expect(((await r.json()) as { journaled: boolean }).journaled).toBe(true);
    expect(readFileSync(join(sess, "Journal.md"), "utf8")).toContain("(user) edited al/a.md");
  });
});
