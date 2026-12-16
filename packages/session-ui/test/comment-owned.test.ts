import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canComment } from "../src/shared/rules.js";
import { makeRoot } from "./helpers.js";

const mtime = (p: string) => statSync(p).mtimeMs / 1000;

describe("comments on every doc", () => {
  it("canComment allows owned docs, not the journal, archives or lenses", () => {
    for (const ok of ["Plan.md", "Implementation.md", "Session.md", "design/load.md", "drafts/a.md", "notes.md"]) expect(canComment(ok), ok).toBe(true);
    for (const no of ["Journal.md", "PlanDone.md", "ImplementationDone.md", "lenses/a.md", "archive/x/Plan.md", "a.json"]) expect(canComment(no), no).toBe(false);
  });

  it("a comment on Plan.md and on design/ is written as [COMMENT: ...] and journaled", async () => {
    const { sess, req } = makeRoot({ "design/load.md": "# Load\n\nOne paragraph.\n" });
    for (const [p, line] of [["Plan.md", 5], ["design/load.md", 3]] as const) {
      const r = await req("/api/comment", { s: "demo", p, line, mtime: mtime(join(sess, p)), comment: "split this step" });
      expect(r.status, p).toBe(200);
      expect(((await r.json()) as { journaled: boolean }).journaled, p).toBe(true);
      expect(readFileSync(join(sess, p), "utf8"), p).toContain("[COMMENT: split this step]");
    }
    const j = readFileSync(join(sess, "Journal.md"), "utf8");
    expect(j).toContain("note: (user) commented on Plan.md in the dashboard.");
    expect(j).toContain("note: (user) commented on design/load.md in the dashboard.");
  });

  it("a draft comment is not journaled; the journal and archives are refused", async () => {
    const { sess, req } = makeRoot({ "drafts/a.md": "# A\n\ntext\n", "PlanDone.md": "# Done\n\nx\n" });
    const r = await req("/api/comment", { s: "demo", p: "drafts/a.md", line: 3, mtime: mtime(join(sess, "drafts/a.md")), comment: "hm" });
    expect(((await r.json()) as { journaled: boolean }).journaled).toBe(false);
    for (const p of ["Journal.md", "PlanDone.md"]) {
      expect((await req("/api/comment", { s: "demo", p, line: 1, mtime: mtime(join(sess, p)), comment: "x" })).status, p).toBe(400);
    }
    expect(readFileSync(join(sess, "Journal.md"), "utf8")).not.toContain("commented on");
  });

  it("the pending-review hand-off takes owned docs too", async () => {
    const { req } = makeRoot();
    const r = await req("/api/pending-review", { s: "demo", items: [{ p: "Plan.md", line: 5, quote: "parse things", comment: "split" }] });
    expect(r.status).toBe(200);
  });
});
