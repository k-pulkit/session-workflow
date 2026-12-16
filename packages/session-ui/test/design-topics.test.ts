import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canComment, isOwned } from "../src/shared/rules.js";
import { slimFactsFrom, slimPlanPrompt } from "../src/shared/prompts.js";
import { parseStepText } from "../src/shared/plan.js";
import { headings } from "../src/shared/slug.js";
import { SearchIndex } from "../src/server/search.js";
import { Workspace } from "../src/server/paths.js";
import { makeRoot } from "./helpers.js";

describe("GET /api/design-topics", () => {
  it("lists design/*.md with title, headings and text, sorted by path", async () => {
    const { req } = makeRoot({
      "design/state.md": "# State\n\n## Slots & outcomes\ntext\n### Detail\n#### Deep\n",
      "design/api/routes.md": "no title\n## Routes\n",
      "design/notes.txt": "skip",
      "design/.hidden.md": "# skip",
    });
    const j = await (await req("/api/design-topics?s=demo")).json();
    expect(j.topics.map((t: { path: string }) => t.path)).toEqual(["design/api/routes.md", "design/state.md"]);
    const state = j.topics[1];
    expect(state.title).toBe("State");
    expect(state.headings.map((h: { slug: string }) => h.slug)).toEqual(["state", "slots--outcomes", "detail"]);
    expect(state.text).toContain("Slots & outcomes");
    expect(j.topics[0].title).toBe("routes");
  });

  it("returns no topics without a design/ folder, 400 for a bad session", async () => {
    const { req } = makeRoot();
    expect(await (await req("/api/design-topics?s=demo")).json()).toEqual({ topics: [] });
    expect((await req("/api/design-topics?s=../x")).status).toBe(400);
  });

  it("skips symlinked files and a symlinked design/ folder", async () => {
    const a = makeRoot({ "design/ok.md": "# Ok\n" });
    symlinkSync(join(a.root, "secret.txt"), join(a.sess, "design", "leak.md"));
    const j = await (await a.req("/api/design-topics?s=demo")).json();
    expect(j.topics.map((t: { path: string }) => t.path)).toEqual(["design/ok.md"]);

    const b = makeRoot();
    mkdirSync(join(b.root, "outside"));
    writeFileSync(join(b.root, "outside", "x.md"), "# Outside\n");
    symlinkSync(join(b.root, "outside"), join(b.sess, "design"));
    expect(await (await b.req("/api/design-topics?s=demo")).json()).toEqual({ topics: [] });
  });
});

describe("owned files: Session.md and design/", () => {
  it("isOwned counts them; canComment allows them (Phase 50, journaled)", () => {
    for (const p of ["Session.md", "design/state.md", "design/a/b.md", "./design/x.md", "Plan.md"]) expect(isOwned(p), p).toBe(true);
    for (const p of ["notes.md", "drafts/design.md", "learnings/Session-notes.md"]) expect(isOwned(p), p).toBe(false);
    expect(canComment("Session.md")).toBe(true);
    expect(canComment("design/state.md")).toBe(true);
  });

  it("the server refuses to trash them (comments are allowed since Phase 50, see comment-owned.test.ts)", async () => {
    const { req, sess } = makeRoot({ "Session.md": "# Session\n\nrules\n", "design/state.md": "# State\nx\n" });
    for (const p of ["Session.md", "design/state.md"]) {
      expect((await req("/api/trash", { s: "demo", p })).status, p).toBe(400);
    }
    expect(existsSync(join(sess, "Session.md"))).toBe(true);
    expect(existsSync(join(sess, "design/state.md"))).toBe(true);
  });
});

describe("search over design/ and Session.md", () => {
  it("design sections open their topic on the Design tab; Session.md sections open Overview", () => {
    const { root } = makeRoot({ "design/state.md": "# State\n## Outcome transactions\n", "Session.md": "# Session\n## Working rules\n" });
    const idx = new SearchIndex(new Workspace(root));
    const d = idx.search("outcome transactions").find((h) => h.kind === "design");
    expect(d).toMatchObject({ title: "Outcome transactions", sub: "design/state.md", target: { tab: "design", file: "design/state.md", hash: "outcome-transactions" } });
    const s = idx.search("working rules").find((h) => h.kind === "session");
    expect(s).toMatchObject({ sub: "Session.md", target: { tab: "overview", hash: "session-md" } });
    // Full-text line hits still come back as files.
    expect(idx.search("working rules").some((h) => h.kind === "file" && h.title === "Session.md")).toBe(true);
  });
});

describe("design: link and headings for the web", () => {
  it("parseStepText keeps the link apart from the title and covers", () => {
    const p = parseStepText("Step 2 [build]: slots. why build: atomic. design: [s](design/state.md#a). covers: R1.1");
    expect(p.designLink).toEqual({ label: "s", path: "design/state.md", anchor: "a" });
    expect(p.covers).toEqual(["R1.1"]);
    expect(p.title).toBe("slots");
  });

  it("headings gives each heading its line and a unique slug", () => {
    expect(headings("# A\n\n## B\n## B\n")).toEqual([
      { line: 1, depth: 1, text: "A", slug: "a" },
      { line: 3, depth: 2, text: "B", slug: "b" },
      { line: 4, depth: 2, text: "B", slug: "b-1" },
    ]);
  });
});

describe("slimPlanPrompt", () => {
  it("names what was found and asks for a reviewed draft that moves, not drops", () => {
    const issues = [
      { kind: "step-size", message: "Phase 4 / Step 1 is 163 words (limit 80)" },
      { kind: "step-size", message: "Phase 4 / Step 2 is 366 words (limit 80)" },
      { kind: "header-size", message: "header is 403 words" },
      { kind: "plan-section", message: 'section "Open questions" is not plan' },
      { kind: "journal-time", message: "x" },
    ];
    const f = slimFactsFrom(issues, { stepWords: 3000, otherWords: 1200 });
    expect(f).toEqual({ bigSteps: 2, bigHeader: true, sections: ["Open questions"], stepWords: 3000, otherWords: 1200 });
    const p = slimPlanPrompt("caster-next", f);
    expect(p).toContain('"slim the plan" mode on session caster-next');
    expect(p).toContain('2 steps over 80 words, a header over 150 words, sections that are not plan ("Open questions")');
    expect(p).toContain("3000 words in steps and 1200 words that are not plan");
    for (const s of ["drafts/Plan.slim.draft.md", "design/<topic>.md", "Session.md", "decision", "[DECIDE]", "stop"]) expect(p).toContain(s);
  });
});
